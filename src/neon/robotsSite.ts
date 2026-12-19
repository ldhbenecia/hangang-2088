import * as THREE from 'three';
import { MATERIAL, NEON } from '../core/palette';
import { mixHex } from '../core/color';
import { createRng } from '../core/random';
import {
  buildingContaining,
  buildingFaces,
  buildingsInAabb,
  surfaceHeight,
  terrainHeight,
  type BuildingFace,
  type BuildingSpec,
  type Layout,
} from '../city/layout';
import { planStreetProps } from '../buildings/streetProps';
import { MAX_DECK_THICKNESS as DECK_THICKNESS } from '../city/highways';
import type { NeonUniforms } from './glsl';
import { Builder, SIDES } from './robotMesh';

// 셰이더가 정점마다 고르는 움직임
export const Move = {
  still: 0,
  climb: 1, // 외벽을 오르내린다(aMove.y = 높이 범위)
  slide: 2, // aAxis.zw 방향으로 왕복
  print: 3, // slide + aAxis.xy 방향 빠른 왕복(프린트 헤드)
  swing: 4, // aPivot 둘레로 좌우 회전(로봇 팔)
  fly: 5, // 이륙, 순항, 착륙 왕복(aAxis = 상승·하강 비율, 수평 이동, aExtra = 높이차, 순항 높이)
} as const;
type Move = (typeof Move)[keyof typeof Move];

const CLIMB_MIN_H = 90; // m, 이보다 낮은 건물에는 외벽 로봇을 두지 않는다
const CLIMB_FACE_W = 14; // m
const CLIMB_SPEED = 0.45; // m/s
const TOWERS: ReadonlySet<string> = new Set([
  'setbackTower',
  'cylinderTower',
  'bracedTower',
  'cantileverTower',
  'twinTower',
  'taperTower',
  'officeSlab',
  'mediaSlab',
]);

const SHELL = mixHex(MATERIAL.dongNumber, MATERIAL.laneWhite, 0.5);
const DARK = MATERIAL.archSteel;
const SITE = mixHex(MATERIAL.laneYellow, MATERIAL.dongNumber, 0.2);

export interface Frame {
  o: readonly [number, number, number];
  ax: readonly [number, number]; // 로컬 x의 수평 방향
  az: readonly [number, number]; // 로컬 z, ax × up = az
}

interface Piece {
  move: Move;
  range: number;
  speed: number; // 주기/초
  phase: number;
  range2?: number;
  freq2?: number;
  blink?: boolean;
  pivot?: readonly [number, number, number];
  color: number;
  glow?: number; // 색
  glowGain?: number;
  axis?: readonly [number, number, number, number]; // 없으면 frame의 ax, az
  flip?: boolean; // fly: 끝에서 돌아서서 앞을 보고 돌아온다
}

export class SiteGeometry {
  pos: number[] = [];
  nrm: number[] = [];
  col: number[] = [];
  glow: number[] = [];
  move: number[] = [];
  extra: number[] = [];
  axis: number[] = [];
  pivot: number[] = [];
  private c = new THREE.Color();

  emit(B: Builder, f: Frame, p: Piece): void {
    const [cr, cg, cb] = this.c.setHex(p.color).toArray() as [number, number, number];
    const g =
      p.glow === undefined
        ? [0, 0, 0]
        : this.c
            .setHex(p.glow)
            .multiplyScalar(p.glowGain ?? 1)
            .toArray();
    const piv = p.pivot ?? f.o;
    for (let i = 0; i < B.pos.length; i += 3) {
      const lx = B.pos[i] as number;
      const ly = B.pos[i + 1] as number;
      const lz = B.pos[i + 2] as number;
      const nx = B.nrm[i] as number;
      const ny = B.nrm[i + 1] as number;
      const nz = B.nrm[i + 2] as number;
      this.pos.push(
        f.o[0] + f.ax[0] * lx + f.az[0] * lz,
        f.o[1] + ly,
        f.o[2] + f.ax[1] * lx + f.az[1] * lz,
      );
      this.nrm.push(f.ax[0] * nx + f.az[0] * nz, ny, f.ax[1] * nx + f.az[1] * nz);
      this.col.push(cr, cg, cb);
      this.glow.push(g[0] as number, g[1] as number, g[2] as number);
      this.move.push(p.move, p.range, p.speed, p.phase);
      this.extra.push(p.range2 ?? 0, p.freq2 ?? 0, p.blink ? 1 : 0, p.flip ? 1 : 0);
      if (p.axis) this.axis.push(...p.axis);
      else this.axis.push(f.ax[0], f.ax[1], f.az[0], f.az[1]);
      this.pivot.push(piv[0], piv[1], piv[2]);
    }
  }

  get triangles(): number {
    return this.pos.length / 9;
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('aCol', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aGlow', new THREE.Float32BufferAttribute(this.glow, 3));
    g.setAttribute('aMove', new THREE.Float32BufferAttribute(this.move, 4));
    g.setAttribute('aExtra', new THREE.Float32BufferAttribute(this.extra, 4));
    g.setAttribute('aAxis', new THREE.Float32BufferAttribute(this.axis, 4));
    g.setAttribute('aPivot', new THREE.Float32BufferAttribute(this.pivot, 3));
    return g;
  }
}

const piece = (build: (B: Builder) => void): Builder => {
  const B = new Builder();
  build(B);
  return B;
};

export interface Climber {
  face: BuildingFace;
  u: number; // m, 면 가운데에서 tangent 방향
  y0: number;
  y1: number;
  phase: number;
}

// 커튼월 정비 로봇: 높은 타워 한 면에 하나둘, 그 tier 높이 안에서 오르내린다
export function planClimbers(L: Pick<Layout, 'buildings'>, seed = 0xc11b): Climber[] {
  const rng = createRng(seed);
  const out: Climber[] = [];
  for (const b of L.buildings) {
    if (b.h < CLIMB_MIN_H || !TOWERS.has(b.archetype) || b.tags.landmark) continue;
    if (!rng.chance(0.6)) continue;
    const faces = buildingFaces(b).filter(
      (f) => f.width >= CLIMB_FACE_W && f.y1 - f.y0 >= 40 && f.side !== b.tags.mediaFace,
    );
    if (faces.length === 0) continue;
    const face = rng.pick(faces);
    const n = rng.chance(0.35) ? 2 : 1;
    for (let i = 0; i < n; i++) {
      const lo = face.y0 + rng.range(3, 8);
      out.push({
        face,
        u: (n === 1 ? rng.range(-0.25, 0.25) : (i - 0.5) * 0.5) * face.width,
        y0: lo,
        y1: lo + rng.range(0.4, 0.9) * (face.y1 - 4 - lo),
        phase: rng.next(),
      });
    }
  }
  return out;
}

function climber(G: SiteGeometry, c: Climber): void {
  const { face } = c;
  const nx = face.normal.x;
  const nz = face.normal.z;
  const f: Frame = {
    o: [face.center.x + face.tangent.x * c.u, c.y0, face.center.z + face.tangent.z * c.u],
    ax: [nz, -nx],
    az: [nx, nz],
  };
  const range = c.y1 - c.y0;
  const speed = CLIMB_SPEED / (2 * range + 30); // 위아래 끝에서 잠깐 멈춘다
  const climb = { move: Move.climb, range, speed, phase: c.phase } as const;
  G.emit(
    piece((B) => {
      for (const sx of [-1, 1])
        B.box(sx * 1.0 - 0.05, sx * 1.0 + 0.05, 0, range + 2, 0.03, 0.03, 0, ['pz']);
    }),
    f,
    { move: Move.still, range: 0, speed: 0, phase: 0, color: DARK },
  );
  G.emit(
    piece((B) => {
      B.box(-1.15, 1.15, 0, 1.8, 0.25, 0.95, 0);
      for (const sx of [-1, 1])
        B.box(sx * 0.95 - 0.08, sx * 0.95 + 0.08, 0.15, 1.65, 0.04, 0.25, 0, SIDES);
    }),
    f,
    { ...climb, color: SHELL },
  );
  G.emit(
    piece((B) => B.box(-1.05, 1.05, 1.2, 1.4, 0.952, 0.952, 0, ['pz'])),
    f,
    { ...climb, color: SHELL, glow: NEON.neonCyan.hex, glowGain: 1.6 },
  );
  G.emit(
    piece((B) => B.box(-0.9, 0.9, -0.01, -0.01, 0.35, 0.85, 0, ['ny'])),
    f,
    { ...climb, color: SHELL, glow: MATERIAL.streetLightCore, glowGain: 1.4 }, // 아래를 비추는 작업등
  );
  G.emit(
    piece((B) => B.box(-0.18, 0.18, 1.8, 2.0, 0.5, 0.8, 0)),
    f,
    { ...climb, color: SHELL, glow: MATERIAL.streetLightCore, glowGain: 2, blink: true },
  );
}

// industrial.ts skeletonFrame과 같은 난수로 맨 위 슬래브 높이를 낸다
export function skeletonSlabY(spec: BuildingSpec): number | null {
  const t = spec.tiers[0];
  if (!t) return null;
  const rng = createRng(spec.seed ^ 0x51e1);
  const fh = spec.floorH;
  const floors = Math.max(4, Math.floor((t.y1 - t.y0) / fh) - 1);
  rng.range(0.12, 0.25);
  const slabs = floors - rng.int(1, 3);
  return t.y0 + slabs * fh;
}

// 짓다 만 골조 위: 코어 옆 절반을 덮는 3D 프린팅 갠트리와 반대쪽 로봇 팔 둘
function site(G: SiteGeometry, spec: BuildingSpec, phase: number): void {
  const t = spec.tiers[0];
  const y = skeletonSlabY(spec);
  if (!t || y === null) return;
  const c = Math.cos(spec.rotY);
  const s = Math.sin(spec.rotY);
  const f: Frame = { o: [t.x, y, t.z], ax: [c, -s], az: [s, c] };
  const at = (lx: number, lz: number): [number, number, number] => [
    t.x + c * lx + s * lz,
    y,
    t.z - s * lx + c * lz,
  ];
  const x0 = 0.18 * t.w;
  const x1 = 0.42 * t.w;
  const z1 = 0.42 * t.d;
  const H = 6;
  const steel = { move: Move.still, range: 0, speed: 0, phase: 0, color: SITE } as const;
  G.emit(
    piece((B) => {
      for (const x of [x0, x1]) {
        for (const z of [-z1, z1]) B.box(x - 0.2, x + 0.2, 0, H, z - 0.2, z + 0.2, 0, SIDES);
        B.box(x - 0.25, x + 0.25, H, H + 0.5, -z1, z1, 0);
      }
    }),
    f,
    steel,
  );
  const sweep = z1 * 0.85;
  const slow = { range: sweep, speed: 0.012, phase } as const;
  G.emit(
    piece((B) => B.box(x0, x1, H + 0.5, H + 1.1, -0.4, 0.4, 0)),
    f,
    { move: Move.slide, ...slow, color: SITE },
  );
  const mid = (x0 + x1) / 2;
  const head = { move: Move.print, ...slow, range2: (x1 - x0) * 0.38, freq2: 9 } as const;
  G.emit(
    piece((B) => B.box(mid - 0.4, mid + 0.4, H - 1.2, H + 0.5, -0.4, 0.4, 0)),
    f,
    { ...head, color: DARK },
  );
  G.emit(
    piece((B) =>
      B.box(mid - 0.15, mid + 0.15, H - 1.5, H - 1.2, -0.15, 0.15, 0, [
        'px',
        'nx',
        'pz',
        'nz',
        'ny',
      ]),
    ),
    f,
    { ...head, color: DARK, glow: NEON.neonOrange.hex, glowGain: 1.6 },
  );
  for (const [k, sz] of [
    [0, -1],
    [1, 1],
  ] as const) {
    const lx = -0.3 * t.w;
    const lz = sz * 0.3 * t.d;
    const pivot = at(lx, lz);
    const arm = {
      move: Move.swing,
      range: 1.1,
      speed: 0.06,
      phase: phase + k * 0.37,
      pivot,
    } as const;
    const g: Frame = { ...f, o: pivot };
    G.emit(
      piece((B) => B.prism(6, 0.7, 0.55, 0, 0.8, 0, 0)),
      g,
      steel,
    );
    G.emit(
      piece((B) => {
        B.box(-0.25, 0.25, 0.8, 3.2, -0.25, 0.25, 0, SIDES);
        B.box(-0.2, 3.8, 3.0, 3.4, -0.2, 0.2, 0);
        B.box(3.6, 3.9, 2.3, 3.0, -0.15, 0.15, 0, SIDES);
      }),
      g,
      { ...arm, color: SITE },
    );
    G.emit(
      piece((B) => B.box(3.55, 3.95, 2.1, 2.3, -0.2, 0.2, 0, ['px', 'nx', 'pz', 'nz', 'ny'])),
      g,
      { ...arm, color: DARK, glow: NEON.neonAmber.hex, glowGain: 1.2, blink: true },
    );
  }
}

const GIANT_MIN_H = 60; // m, 이보다 높은 골조에만 대형 조립 로봇
const GIANT_BOOM = 15; // m

// 높은 골조의 대형 조립 로봇: 코어보다 높은 기둥과 그 둘레를 천천히 도는 붐, 늘어뜨린 집게
function giant(G: SiteGeometry, spec: BuildingSpec, phase: number): void {
  const t = spec.tiers[0];
  const y = skeletonSlabY(spec);
  if (!t || y === null || spec.h < GIANT_MIN_H) return;
  const c = Math.cos(spec.rotY);
  const s = Math.sin(spec.rotY);
  const lx = -0.3 * t.w;
  const o: [number, number, number] = [t.x + c * lx, y, t.z - s * lx];
  const f: Frame = { o, ax: [c, -s], az: [s, c] };
  const H = t.y1 - y + 3; // 코어 꼭대기보다 3 m 위, 타워 크레인 평형추보다 아래
  const still = { move: Move.still, range: 0, speed: 0, phase: 0 } as const;
  G.emit(
    piece((B) => {
      B.prism(6, 1.8, 1.4, 0, 1.2, 0, 0);
      B.prism(4, 0.9, 0.75, 1.2, H, 0, 0);
    }),
    f,
    { ...still, color: SITE },
  );
  G.emit(
    piece((B) => {
      for (let k = 1; k * 8 < H; k++) B.prism(4, 0.93, 0.93, k * 8, k * 8 + 0.35, 0);
    }),
    f,
    { ...still, color: SITE, glow: NEON.neonAmber.hex, glowGain: 0.9 },
  );
  const swing = { move: Move.swing, range: 1.1, speed: 0.018, phase, pivot: o } as const;
  G.emit(
    piece((B) => {
      B.box(-1.4, 1.4, H, H + 2.2, -1.4, 1.4, 0);
      B.box(-GIANT_BOOM, -1.2, H + 0.7, H + 1.7, -0.55, 0.55, 0);
      B.box(1.2, 4, H + 0.3, H + 2, -1, 1, 0);
    }),
    f,
    { ...swing, color: SITE },
  );
  const tipX = -GIANT_BOOM + 1;
  const drop = 7;
  G.emit(
    piece((B) => {
      B.box(tipX - 0.08, tipX + 0.08, H + 0.7 - drop, H + 0.7, -0.08, 0.08, 0, SIDES);
      B.box(tipX - 1, tipX + 1, H - drop - 0.8, H - drop + 0.7, -1, 1, 0);
      for (const sz of [-1, 1])
        B.box(
          tipX - 0.2,
          tipX + 0.2,
          H - drop - 2.4,
          H - drop - 0.8,
          sz * 0.8 - 0.15,
          sz * 0.8 + 0.15,
          0,
          SIDES,
        );
    }),
    f,
    { ...swing, color: DARK },
  );
  G.emit(
    piece((B) => {
      B.box(-1.42, 1.42, H + 1.4, H + 1.7, -1.42, 1.42, 0, SIDES);
      B.box(-GIANT_BOOM, -1.4, H + 1.71, H + 1.71, -0.25, 0.25, 0, ['py']);
      B.box(-GIANT_BOOM, -1.4, H + 0.69, H + 0.69, -0.25, 0.25, 0, ['ny']);
    }),
    f,
    { ...swing, color: SITE, glow: NEON.neonCyan.hex, glowGain: 1.4 },
  );
  G.emit(
    piece((B) =>
      B.box(tipX - 0.9, tipX + 0.9, H - drop - 0.81, H - drop - 0.81, -0.9, 0.9, 0, ['ny']),
    ),
    f,
    { ...swing, color: DARK, glow: MATERIAL.streetLightCore, glowGain: 1.6 }, // 집게 아래 작업등
  );
  G.emit(
    piece((B) => {
      B.box(-0.25, 0.25, H + 2.2, H + 2.7, -0.25, 0.25, 0);
      B.box(-GIANT_BOOM - 0.3, -GIANT_BOOM + 0.3, H + 1.7, H + 2.2, -0.3, 0.3, 0);
    }),
    f,
    { ...swing, color: DARK, glow: MATERIAL.taillight, glowGain: 2.2, blink: true }, // 항공 장애등
  );
}

interface Deck {
  mid: readonly [number, number];
  u: readonly [number, number];
  v: readonly [number, number]; // infra bridgeFrame과 같은 틀: v = (-u.z, u.x)
  spanHalf: number;
}

function deckFrame(b: Layout['bridges'][number]): Deck {
  const dx = b.b.x - b.a.x;
  const dz = b.b.z - b.a.z;
  const span = Math.hypot(dx, dz) || 1;
  return {
    mid: [(b.a.x + b.b.x) / 2, (b.a.z + b.b.z) / 2],
    u: [dx / span, dz / span],
    v: [-dz / span, dx / span],
    spanHalf: span / 2,
  };
}

const deckPoint = (f: Deck, s: number, l: number, y: number): [number, number, number] => [
  f.mid[0] + f.u[0] * s + f.v[0] * l,
  y,
  f.mid[1] + f.u[1] * s + f.v[1] * l,
];

const CRAWL_KINDS: ReadonlySet<string> = new Set([
  'arch',
  'tiedArch',
  'deckArch',
  'truss',
  'girder',
]);

// 교량 정비 로봇: 상판 가장자리를 붙잡고 바깥에 매달려 다리를 따라 오간다
function crawler(G: SiteGeometry, L: Layout, rng: ReturnType<typeof createRng>): void {
  for (const b of L.bridges) {
    if (!CRAWL_KINDS.has(b.kind)) continue;
    const f = deckFrame(b);
    for (const side of [-1, 1] as const) {
      if (!rng.chance(0.75)) continue;
      const s0 = rng.range(-0.3, 0.3) * f.spanHalf;
      const o = deckPoint(f, s0, side * (b.width / 2), b.deckY);
      const out: [number, number] = [f.v[0] * side, f.v[1] * side];
      const frame: Frame = { o, ax: out, az: [-out[1], out[0]] };
      const range = Math.min(30, f.spanHalf * 0.25);
      const ax = frame.az;
      const move = {
        move: Move.slide,
        range,
        speed: 1.2 / (4 * range),
        phase: rng.next(),
        axis: [0, 0, ax[0], ax[1]] as const,
      } as const;
      const top = -DECK_THICKNESS - 0.25;
      G.emit(
        piece((B) => {
          B.box(0.7, 2.9, top - 2.2, top, -1.8, 1.8, 0);
          B.box(-0.2, 0.75, top - 0.5, top, -1.2, 1.2, 0);
          B.box(0.8, 2.8, top - 2.6, top - 2.2, -1.6, 1.6, 0, ['px', 'nx', 'pz', 'nz', 'ny']);
        }),
        frame,
        { ...move, color: SHELL },
      );
      G.emit(
        piece((B) => B.box(2.91, 2.91, top - 1.3, top - 0.9, -1.7, 1.7, 0, ['px'])),
        frame,
        { ...move, color: SHELL, glow: NEON.neonCyan.hex, glowGain: 1.6 },
      );
      G.emit(
        piece((B) => B.box(0.9, 2.7, top - 2.61, top - 2.61, -1.4, 1.4, 0, ['ny'])),
        frame,
        { ...move, color: DARK, glow: MATERIAL.streetLightCore, glowGain: 1.3 },
      );
      G.emit(
        piece((B) => B.box(2.4, 2.8, top, top + 0.3, -0.2, 0.2, 0)),
        frame,
        { ...move, color: DARK, glow: NEON.neonAmber.hex, glowGain: 2, blink: true },
      );
    }
  }
}

// 서강대교 아치(가운데 경간 하나): 아치 꼭대기 아래 행어 케이블을 오르내리는 점검 로봇
function hangerBots(G: SiteGeometry, L: Layout, rng: ReturnType<typeof createRng>): void {
  for (const b of L.bridges) {
    if (b.kind !== 'tiedArch' || b.structureH < 30) continue;
    const f = deckFrame(b);
    for (const side of [-1, 1] as const) {
      const l = side * (b.width / 2 + 1);
      const o = deckPoint(f, 0, l + side * 0.45, b.deckY + 0.5);
      const out: [number, number] = [f.v[0] * side, f.v[1] * side];
      const frame: Frame = { o, ax: [out[1], -out[0]], az: out };
      const range = b.structureH - 6;
      const climb = {
        move: Move.climb,
        range,
        speed: CLIMB_SPEED / (2 * range + 30),
        phase: rng.next(),
      } as const;
      G.emit(
        piece((B) => B.box(-0.06, 0.06, 0, b.structureH - 2.1, -0.51, -0.39, 0, SIDES)),
        frame,
        { move: Move.still, range: 0, speed: 0, phase: 0, color: DARK },
      );
      G.emit(
        piece((B) => {
          B.box(-0.7, 0.7, 0, 1.5, -0.25, 0.55, 0);
          B.box(-0.75, 0.75, 0.2, 0.5, -0.45, -0.25, 0, SIDES);
        }),
        frame,
        { ...climb, color: SHELL },
      );
      G.emit(
        piece((B) => B.box(-0.6, 0.6, 0.95, 1.15, 0.551, 0.551, 0, ['pz'])),
        frame,
        { ...climb, color: SHELL, glow: NEON.neonCyan.hex, glowGain: 2 },
      );
      G.emit(
        piece((B) => B.box(-0.15, 0.15, 1.5, 1.75, 0, 0.3, 0)),
        frame,
        { ...climb, color: DARK, glow: MATERIAL.taillight, glowGain: 2.2, blink: true },
      );
    }
  }
}

export interface Flight {
  home: readonly [number, number, number]; // 이착륙장 위(헬리패드 상판)
  to: readonly [number, number, number];
  cruise: number; // m, home 위 순항 높이
  taxi: boolean;
  phase: number;
}

const DWELL = 0.06; // 셰이더 fly의 양 끝 머무는 비율과 같다
const DELIVERY_MS = [10, 3] as const; // 수평, 수직 m/s
const TAXI_MS = [32, 6] as const;
const TAXI_MAX = 450; // m, 이보다 높이 올라야 하는 노선은 두지 않는다

// home에서 출발한 지 u(0..1)만큼 간 비행체 원점. 셰이더 fly와 같은 계산
export function flightAt(f: Flight, u: number): [number, number, number] {
  const ss = (a: number, b: number, x: number): number => {
    const t = Math.min(Math.max((x - a) / Math.max(b - a, 1e-6), 0), 1);
    return t * t * (3 - 2 * t);
  };
  const [a, b] = flightFracs(f);
  const drop = f.to[1] - f.home[1];
  const h = ss(a, 1 - b, u);
  return [
    f.home[0] + (f.to[0] - f.home[0]) * h,
    f.home[1] + f.cruise * ss(0, a, u) + (drop - f.cruise) * ss(1 - b, 1, u),
    f.home[2] + (f.to[2] - f.home[2]) * h,
  ];
}

function flightFracs(f: Flight): [number, number, number] {
  const [hv, vv] = f.taxi ? TAXI_MS : DELIVERY_MS;
  const up = f.cruise / vv;
  const down = (f.cruise - (f.to[1] - f.home[1])) / vv;
  const T = up + Math.hypot(f.to[0] - f.home[0], f.to[2] - f.home[2]) / hv + down;
  return [up / T, down / T, T];
}

// 선분을 따라 건물, 지형, 탑 랜드마크 가운데 가장 높은 꼭대기
function ceiling(L: Layout, a: readonly number[], b: readonly number[], pad: number): number {
  const [ax = 0, , az = 0] = a;
  const [bx = 0, , bz = 0] = b;
  const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 30));
  let top = -Infinity;
  for (let i = 0; i <= n; i++) {
    const x = ax + ((bx - ax) * i) / n;
    const z = az + ((bz - az) * i) / n;
    top = Math.max(top, terrainHeight(x, z));
    for (const id of buildingsInAabb(L, x - pad, z - pad, x + pad, z + pad)) {
      const s = L.buildings[id] as BuildingSpec;
      top = Math.max(top, s.baseY + s.h + s.spireH);
    }
    for (const m of L.landmarks)
      if (m.buildingId === null && Math.hypot(m.x - x, m.z - z) < pad + m.w / 2 + 20)
        top = Math.max(top, terrainHeight(m.x, m.z) + m.h);
  }
  return top;
}

const pad = (s: BuildingSpec): [number, number, number] | null => {
  const t = s.tiers[s.tiers.length - 1];
  return t ? [t.x, t.y1 + 0.6, t.z] : null; // towerProps helipad 상판
};

// 옥상 헬리패드(원통 타워)에서 근처 거리로 오가는 배송 드론
export function planDeliveries(L: Layout, seed = 0xde11): Flight[] {
  const rng = createRng(seed);
  const props = planStreetProps(L).filter((p) => p.kind !== 'subway');
  const out: Flight[] = [];
  for (const s of L.buildings) {
    if (s.archetype !== 'cylinderTower') continue;
    const home = pad(s);
    if (!home || home[1] - s.baseY > 60) continue; // 높은 패드는 드론 택시 몫
    const near = props.filter((p) => {
      const d = Math.hypot(p.x - home[0], p.z - home[2]);
      return d > 40 && d < 180;
    });
    for (let tries = 0; tries < 6 && near.length > 0; tries++) {
      const p = rng.pick(near);
      const c = Math.cos(p.yaw);
      const sn = Math.sin(p.yaw);
      const x = p.x - sn * 1.5; // 소품에서 차도 쪽으로 1.5 m
      const z = p.z - c * 1.5;
      const to: [number, number, number] = [x, surfaceHeight(x, z) + 12, z];
      const top = ceiling(L, home, to, 10);
      const cruise = Math.max(top + 15, home[1] + 15, to[1] + 15) - home[1];
      let clear = true;
      for (let y = to[1]; y < home[1] + cruise && clear; y += 2)
        if (buildingContaining(L, x, y, z) !== null) clear = false;
      if (!clear) continue;
      out.push({ home, to, cruise, taxi: false, phase: rng.next() });
      break;
    }
  }
  return out;
}

const TAXI_ROUTES: readonly (readonly [number, number, number, number])[] = [
  [-674, 585, -420, -180], // 여의도 - 용산, 한강 위
  [-874, 445, 1930, 280], // 여의도 - 강남 - 잠실
];

// 드론 택시: 노선 양 끝 가까운 고층 헬리패드 사이를 오간다
export function planTaxis(L: Layout, seed = 0x7a61): Flight[] {
  const rng = createRng(seed);
  const pads = L.buildings
    .filter((s) => s.archetype === 'cylinderTower' && s.h > 60)
    .map(pad)
    .filter((p): p is [number, number, number] => p !== null);
  const nearest = (x: number, z: number): [number, number, number] | null => {
    let best: [number, number, number] | null = null;
    let bd = 80;
    for (const p of pads) {
      const d = Math.hypot(p[0] - x, p[2] - z);
      if (d < bd) [best, bd] = [p, d];
    }
    return best;
  };
  const out: Flight[] = [];
  for (const [ax, az, bx, bz] of TAXI_ROUTES) {
    const home = nearest(ax, az);
    const to = nearest(bx, bz);
    if (!home || !to || home === to) continue;
    const top = ceiling(L, home, to, 30) + 35;
    if (top > TAXI_MAX) continue;
    const cruise = Math.max(top, home[1] + 20, to[1] + 20) - home[1];
    out.push({ home, to, cruise, taxi: true, phase: rng.next() });
  }
  return out;
}

const CARGO = mixHex(MATERIAL.laneYellow, MATERIAL.retainingWall, 0.45);

function flight(G: SiteGeometry, f: Flight): void {
  const dx = f.to[0] - f.home[0];
  const dz = f.to[2] - f.home[2];
  const len = Math.max(Math.hypot(dx, dz), 1e-6);
  const F: readonly [number, number] = [dx / len, dz / len];
  const frame: Frame = { o: f.home, ax: [F[1], -F[0]], az: F };
  const [a, b, T] = flightFracs(f);
  const fly = {
    move: Move.fly,
    range: 0,
    speed: (1 - 2 * DWELL) / (2 * T),
    phase: f.phase,
    range2: f.to[1] - f.home[1],
    freq2: f.cruise,
    pivot: f.home,
    axis: [a, b, dx, dz] as const,
    flip: f.taxi,
  } as const;
  if (!f.taxi) {
    G.emit(
      piece((B) => {
        B.box(-0.75, 0.75, 0.3, 0.36, -0.05, 0.05, 0);
        B.box(-0.05, 0.05, 0.3, 0.36, -0.75, 0.75, 0);
        for (const x of [-0.75, 0.75])
          for (const z of [-0.75, 0.75]) B.box(x - 0.3, x + 0.3, 0.38, 0.42, z - 0.3, z + 0.3, 0);
      }),
      frame,
      { ...fly, color: DARK },
    );
    G.emit(
      piece((B) => B.box(-0.28, 0.28, 0.16, 0.42, -0.28, 0.28, 0)),
      frame,
      { ...fly, color: SHELL },
    );
    G.emit(
      piece((B) => B.box(-0.2, 0.2, 0, 0.16, -0.2, 0.2, 0)),
      frame,
      { ...fly, color: CARGO },
    );
    G.emit(
      piece((B) => B.box(-0.29, 0.29, 0.24, 0.3, -0.29, 0.29, 0, SIDES)),
      frame,
      { ...fly, color: SHELL, glow: NEON.neonCyan.hex, glowGain: 2, blink: true },
    );
    G.emit(
      piece((B) => {
        for (const x of [-0.75, 0.75])
          for (const z of [-0.75, 0.75])
            B.box(x - 0.07, x + 0.07, 0.42, 0.5, z - 0.07, z + 0.07, 0);
      }),
      frame,
      { ...fly, color: DARK, glow: MATERIAL.streetLightCore, glowGain: 1.6 }, // 프로펠러 축 항법등
    );
    return;
  }
  G.emit(
    piece((B) => {
      B.box(-1, 1, 0.6, 2, -2, 1.6, 0);
      B.box(-0.3, 0.3, 1.2, 1.6, -3.6, -2, 0);
      B.box(-0.1, 0.1, 1.6, 2.4, -3.6, -3.1, 0);
    }),
    frame,
    { ...fly, color: SHELL },
  );
  G.emit(
    piece((B) => {
      for (const z of [0.75, -1.45]) {
        B.box(-3, 3, 1.95, 2.1, z - 0.12, z + 0.12, 0);
        for (const x of [-3, 3]) B.box(x - 1, x + 1, 2.1, 2.18, z - 1, z + 1, 0);
      }
      for (const x of [-0.95, 0.95]) {
        B.box(x - 0.08, x + 0.08, 0, 0.12, -1.8, 1.8, 0);
        for (const z of [-1.2, 1]) B.box(x - 0.05, x + 0.05, 0.12, 0.6, z - 0.05, z + 0.05, 0);
      }
    }),
    frame,
    { ...fly, color: DARK },
  );
  G.emit(
    piece((B) => B.box(-0.85, 0.85, 1.05, 1.85, 1.6, 2.15, 0)),
    frame,
    { ...fly, color: DARK, glow: NEON.neonCyan.hex, glowGain: 0.35 },
  );
  G.emit(
    piece((B) => {
      B.box(-1.01, 1.01, 1.25, 1.35, -2, 1.6, 0, SIDES);
      B.box(-0.9, 0.9, 0.58, 0.6, -1.6, 1.2, 0, ['ny']);
    }),
    frame,
    { ...fly, color: SHELL, glow: NEON.neonTeal.hex, glowGain: 0.9 },
  );
  for (const [x, hex] of [
    [-4, MATERIAL.taillight],
    [4, NEON.neonTeal.hex],
  ] as const)
    G.emit(
      piece((B) => B.box(x - 0.12, x + 0.12, 2, 2.25, 0.63, 0.87, 0)),
      frame,
      { ...fly, color: DARK, glow: hex, glowGain: 2, blink: x > 0 },
    );
}

export function siteGeometry(L: Layout): SiteGeometry {
  const G = new SiteGeometry();
  for (const c of planClimbers(L)) climber(G, c);
  const rng = createRng(0x5173);
  for (const b of L.buildings) {
    if (b.archetype !== 'skeleton') continue;
    site(G, b, rng.next());
    giant(G, b, rng.next());
  }
  crawler(G, L, rng);
  hangerBots(G, L, rng);
  for (const f of [...planDeliveries(L), ...planTaxis(L)]) flight(G, f);
  return G;
}

const VERT_PARS = /* glsl */ `
uniform float uTime;
uniform float uGain;
uniform float uPower;
attribute vec3 aCol;
attribute vec3 aGlow;
attribute vec4 aMove;
attribute vec4 aExtra;
attribute vec4 aAxis;
attribute vec3 aPivot;
varying vec3 vCol;
varying vec3 vGlow;
`;

const VERT_MOVE = /* glsl */ `
vec3 sP = position;
vec3 sN = normal;
float sT = uTime * aMove.z + aMove.w;
float sWave = sin(sT * 6.2832);
if (aMove.x > 0.5 && aMove.x < 1.5) {
  float f = fract(sT);
  sP.y += (smoothstep(0.03, 0.47, f) - smoothstep(0.53, 0.97, f)) * aMove.y;
} else if (aMove.x > 1.5 && aMove.x < 3.5) {
  sP.xz += aAxis.zw * sWave * aMove.y;
  if (aMove.x > 2.5) sP.xz += aAxis.xy * sin(sT * 6.2832 * aExtra.y) * aExtra.x;
} else if (aMove.x > 4.5) {
  float f = fract(sT);
  float u = clamp(((1.0 - abs(2.0 * f - 1.0)) - 0.06) / 0.88, 0.0, 1.0); // 양 끝에서 머문다
  if (aExtra.w > 0.5) {
    float a = 3.14159 * (smoothstep(0.47, 0.53, f) + smoothstep(0.97, 1.0, f));
    float c = cos(a);
    float s = sin(a);
    vec2 v = sP.xz - aPivot.xz;
    sP.xz = aPivot.xz + vec2(c * v.x + s * v.y, -s * v.x + c * v.y);
    sN.xz = vec2(c * sN.x + s * sN.z, -s * sN.x + c * sN.z);
  }
  float up = smoothstep(0.0, aAxis.x, u);
  float down = smoothstep(1.0 - aAxis.y, 1.0, u);
  sP.y += aExtra.y * up + (aExtra.x - aExtra.y) * down;
  sP.xz += aAxis.zw * smoothstep(aAxis.x, 1.0 - aAxis.y, u);
} else if (aMove.x > 3.5) {
  float a = sWave * aMove.y;
  float c = cos(a);
  float s = sin(a);
  vec2 v = sP.xz - aPivot.xz;
  sP.xz = aPivot.xz + vec2(c * v.x + s * v.y, -s * v.x + c * v.y);
  sN.xz = vec2(c * sN.x + s * sN.z, -s * sN.x + c * sN.z);
}
vCol = aCol;
float blink = aExtra.z > 0.5 ? step(0.45, fract(uTime * 0.7 + aMove.w * 3.0)) : 1.0;
vGlow = aGlow * blink * uGain * uPower;
vec3 objectNormal = sN;
#ifdef USE_TANGENT
  vec3 objectTangent = vec3(tangent.xyz);
#endif
`;

export interface SiteRobots {
  mesh: THREE.Mesh;
  dispose(): void;
}

// 외벽 정비 로봇과 공사장 로봇을 도시 전체 한 메시로 그린다(드로콜 하나)
export function buildSiteRobots(shared: NeonUniforms, L: Layout): SiteRobots {
  const geo = siteGeometry(L).geometry();
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0.3 });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uTime: shared.uTime,
      uGain: shared.uGain,
      uPower: shared.uPower,
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_PARS}`)
      .replace('#include <beginnormal_vertex>', VERT_MOVE)
      .replace('#include <begin_vertex>', 'vec3 transformed = sP;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCol;\nvarying vec3 vGlow;')
      .replace('#include <color_fragment>', 'diffuseColor.rgb = vCol;')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vGlow;',
      );
  };
  mat.customProgramCacheKey = () => 'neon-site-robot';
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'neon-site-robots';
  mesh.frustumCulled = false;
  return {
    mesh,
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}
