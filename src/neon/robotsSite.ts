import * as THREE from 'three';
import { riverSites } from '../infra/riverworks';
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
  riverFrame,
  riverWidthAt,
  waterSignedDistance,
  type Layout,
} from '../city/layout';
import { pointSegmentDistance } from '../city/math';
import { DRONE_MAX_H, DRONE_MAX_W, swarmAnchor } from './droneSwarm';
import { planStreetProps } from '../buildings/streetProps';
import { MAX_DECK_THICKNESS as DECK_THICKNESS } from '../city/highways';
import type { NeonUniforms } from './glsl';
import { Builder, SIDES } from './robotBuilder';
import { BigKind, type Robot } from './robots';

// 셰이더가 정점마다 고르는 움직임
export const Move = {
  still: 0,
  climb: 1, // 외벽을 오르내린다(aMove.y = 높이 범위)
  slide: 2, // aAxis.zw 방향으로 왕복
  print: 3, // slide + aAxis.xy 방향 빠른 왕복(프린트 헤드)
  swing: 4, // aPivot 둘레로 좌우 회전(로봇 팔)
  fly: 5, // 이륙, 순항, 착륙 왕복(aAxis = 상승·하강 비율, 수평 이동, aExtra = 높이차, 순항 높이)
  route: 6, // fly와 같되 수평은 uRoute 경유점을 따른다(aAxis.zw = 경로 시작 칸, 점 수, aMove.y = 길이)
  sweep: 7, // aAxis.zw만큼 곧게 가고 처음으로 돌아온다(aExtra.x = 양 끝에서 사라지는 비율)
} as const;
type Move = (typeof Move)[keyof typeof Move];

const DOT = 10; // aMove.x에 더하면 셰이더가 점을 화면 쪽으로 세운다
const DOT_PX = 2.2; // 1080p에서 불빛 반지름, px

const CLIMB_MIN_H = 90; // m, 이보다 낮은 건물에는 외벽 로봇을 두지 않는다
const CLIMB_FACE_W = 16; // m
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
  dot?: boolean; // 멀리서 드론을 대신하는 점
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
  routes: number[] = []; // 경유점 (x, z, 누적 길이, 0)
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
      this.move.push(p.move + (p.dot ? DOT : 0), p.range, p.speed, p.phase);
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

const FLAT = { ax: [1, 0], az: [0, 1] } as const;

// 멀리서 드론을 대신하는 어두운 몸과 불빛. 법선 자리에 (화면 가로, 세로, 몸 크기 m)를 담는다
function dot(
  G: SiteGeometry,
  o: readonly [number, number, number],
  span: number,
  glow: number,
  p: Pick<Piece, 'move' | 'range' | 'speed' | 'phase'> & Partial<Piece>,
): void {
  const plate = (n: number, w: number, h: number): Builder => {
    const B = new Builder();
    const at = (i: number): [number, number, number] => {
      const a = (i / n) * Math.PI * 2;
      return [Math.cos(a) * w, Math.sin(a) * h, span];
    };
    for (let i = 1; i < n - 1; i++) {
      B.pos.push(0, 0, 0, 0, 0, 0, 0, 0, 0);
      B.nrm.push(...at(0), ...at(i), ...at(i + 1));
    }
    return B;
  };
  const f: Frame = { o, ...FLAT };
  G.emit(plate(4, 1.9, 0.75), f, { ...p, color: DARK, dot: true });
  G.emit(plate(6, 1, 1), f, { ...p, color: DARK, glow, glowGain: 1.9, blink: true, dot: true });
}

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
    if (!rng.chance(0.85)) continue;
    const faces = buildingFaces(b).filter(
      (f) => f.width >= CLIMB_FACE_W && f.y1 - f.y0 >= 40 && f.side !== b.tags.mediaFace,
    );
    if (faces.length === 0) continue;
    const face = rng.pick(faces);
    const n = rng.chance(0.35) ? 2 : 1;
    for (let i = 0; i < n; i++) {
      const lo = face.y0 + rng.range(5, 10);
      out.push({
        face,
        u: (n === 1 ? rng.range(-0.25, 0.25) : (i - 0.5) * 0.5) * face.width,
        y0: lo,
        y1: lo + rng.range(0.4, 0.9) * (face.y1 - 6 - lo),
        phase: rng.next(),
      });
    }
  }
  return out;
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
  via?: readonly (readonly [number, number])[]; // 경유점(x, z). 없으면 곧게 간다
}

const DWELL = 0.06; // 셰이더 fly의 양 끝 머무는 비율과 같다
const SWEEP_FADE = 25; // m, 끝이 이어지지 않는 항로의 양 끝에서 점이 사라지는 거리
const DELIVERY_MS = [10, 3] as const; // 수평, 수직 m/s
const TAXI_MS = [32, 6] as const;
const TAXI_MAX = 450; // m, 이보다 높이 올라야 하는 노선은 두지 않는다

// 수평 경로: home, 경유점, to
export function flightPath(f: Flight): [number, number][] {
  return [
    [f.home[0], f.home[2]],
    ...(f.via ?? []).map(([x, z]) => [x, z] as [number, number]),
    [f.to[0], f.to[2]],
  ];
}

function pathLength(pts: readonly (readonly [number, number])[]): number {
  let d = 0;
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i - 1] as readonly [number, number];
    const q = pts[i] as readonly [number, number];
    d += Math.hypot(q[0] - p[0], q[1] - p[1]);
  }
  return d;
}

function pathAt(pts: readonly (readonly [number, number])[], d: number): [number, number] {
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i - 1] as readonly [number, number];
    const q = pts[i] as readonly [number, number];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (d <= l || i === pts.length - 1) {
      const t = Math.min(Math.max(d / Math.max(l, 1e-6), 0), 1);
      return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
    }
    d -= l;
  }
  const last = pts[pts.length - 1] ?? [0, 0];
  return [last[0], last[1]];
}

// home에서 출발한 지 u(0..1)만큼 간 비행체 원점. 셰이더 fly·route와 같은 계산
export function flightAt(f: Flight, u: number): [number, number, number] {
  const ss = (a: number, b: number, x: number): number => {
    const t = Math.min(Math.max((x - a) / Math.max(b - a, 1e-6), 0), 1);
    return t * t * (3 - 2 * t);
  };
  const [a, b] = flightFracs(f);
  const drop = f.to[1] - f.home[1];
  const pts = flightPath(f);
  const [x, z] = pathAt(pts, ss(a, 1 - b, u) * pathLength(pts));
  return [x, f.home[1] + f.cruise * ss(0, a, u) + (drop - f.cruise) * ss(1 - b, 1, u), z];
}

function flightFracs(f: Flight): [number, number, number] {
  const [hv, vv] = f.taxi ? TAXI_MS : DELIVERY_MS;
  const up = f.cruise / vv;
  const down = (f.cruise - (f.to[1] - f.home[1])) / vv;
  const T = up + pathLength(flightPath(f)) / hv + down;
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
const VERTIPORT_X: readonly [number, number] = [120, 420]; // m, 반포와 동호 사이 강에서 고른다
const VERTIPORT_R = 13; // m, 떠 있는 승강장 반지름
const VERTIPORT_Y = 1.2; // m, 수면 위 상판
const SWARM_CLEAR = 260; // m, 드론 군집 대형과 수평으로 이만큼 떨어진 곳에 내린다
const RIVER_STEP = 260; // m, 강 위 경유점 간격
const RIVER_ROUTES: readonly (readonly [number, number])[] = [
  [-420, -180], // 용산 - 수상 버티포트, 용산 국제업무지구 600 m 첨탑을 곧게 넘지 않고 강으로 돈다
  [1930, 280], // 수상 버티포트 - 잠실
];

// 한강 위 떠 있는 승강장 자리: 다리와 드론 군집에서 가장 먼 강 가운데
export function vertiport(L: Layout): [number, number, number] {
  const anchor = swarmAnchor(L);
  let best: [number, number, number] = [0, 0, 0];
  let score = -Infinity;
  for (let x = VERTIPORT_X[0]; x <= VERTIPORT_X[1]; x += 10) {
    const f = riverFrame(x);
    for (const k of [-0.15, 0, 0.15]) {
      const px = f.p.x + f.south.x * k * riverWidthAt(x);
      const pz = f.p.z + f.south.z * k * riverWidthAt(x);
      if (waterSignedDistance(px, pz) > -VERTIPORT_R - 25) continue;
      if (Math.hypot(px - anchor.x, pz - anchor.z) < SWARM_CLEAR) continue;
      let gap = Infinity;
      for (const b of L.bridges)
        gap = Math.min(gap, pointSegmentDistance({ x: px, z: pz }, b.landA, b.landB) - b.width / 2);
      if (gap > score) [score, best] = [gap, [px, L.river.waterY + VERTIPORT_Y, pz]];
    }
  }
  return best;
}

// 강 가운데 선을 따라 a에서 b로: 둘 다 강에서 가장 가까운 점으로 내려온다
function riverVia(a: readonly number[], b: readonly number[]): [number, number][] {
  const near = (x: number, z: number): number => {
    let bx = x;
    let bd = Infinity;
    for (let t = x - 900; t <= x + 900; t += 10) {
      const p = riverFrame(t).p;
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < bd) [bd, bx] = [d, t];
    }
    return bx;
  };
  const x0 = near(a[0] ?? 0, a[2] ?? 0);
  const x1 = near(b[0] ?? 0, b[2] ?? 0);
  const n = Math.max(1, Math.round(Math.abs(x1 - x0) / RIVER_STEP));
  const out: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const p = riverFrame(x0 + ((x1 - x0) * i) / n).p;
    if (Math.hypot(p.x - (b[0] ?? 0), p.z - (b[2] ?? 0)) < 40) continue; // 끝점과 거의 같은 경유점
    out.push([p.x, p.z]);
  }
  return out;
}

// 드론 택시: 노선 양 끝 가까운 고층 헬리패드 사이를 오간다. 곧게 넘기 어려운 노선은 강을 따라 수상 버티포트로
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
  const anchor = swarmAnchor(L);
  const swarmTop = anchor.y + DRONE_MAX_H / 2 + 40;
  const plan = (
    home: readonly [number, number, number],
    to: readonly [number, number, number],
    via: [number, number][],
  ): Flight | null => {
    const pts = [home, ...via.map(([x, z]) => [x, 0, z]), to];
    let top = -Infinity;
    let swarm = false;
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i - 1] as readonly number[];
      const q = pts[i] as readonly number[];
      top = Math.max(top, ceiling(L, p, q, 30));
      const d = pointSegmentDistance(
        { x: anchor.x, z: anchor.z },
        { x: p[0] ?? 0, z: p[2] ?? 0 },
        { x: q[0] ?? 0, z: q[2] ?? 0 },
      );
      if (d < DRONE_MAX_W / 2 + 40) swarm = true;
    }
    const y = Math.max(top + 35, home[1] + 20, to[1] + 20, swarm ? swarmTop : -Infinity);
    if (y > TAXI_MAX) return null;
    return { home, to, cruise: y - home[1], taxi: true, phase: rng.next(), via };
  };
  const out: Flight[] = [];
  for (const [ax, az, bx, bz] of TAXI_ROUTES) {
    const home = nearest(ax, az);
    const to = nearest(bx, bz);
    if (!home || !to || home === to) continue;
    const f = plan(home, to, []);
    if (f) out.push(f);
  }
  const { pads: ports } = portPlan(L);
  for (const [i, [x, z]] of RIVER_ROUTES.entries()) {
    const port = ports[i] ?? vertiport(L); // 노선마다 다른 착륙장에 내린다
    const home = nearest(x, z);
    if (!home) continue;
    const f = plan(home, port, riverVia(home, port));
    if (f) out.push(f);
  }
  return out;
}

// 승강장의 방향과 연결 다리: 로컬 z가 가까운 둔치 쪽, x는 강을 따라간다
export interface Port {
  f: Frame;
  bank: number; // m, 다리가 둔치에 닿는 z
  pads: readonly (readonly [number, number, number])[]; // 착륙장 상판 가운데(월드): 가운데, 강 양옆
}

const PADS = [
  [0, 0, VERTIPORT_R],
  [-23, 3, 9],
  [23, 3, 9],
] as const; // 로컬 x, z, 반지름

export function portPlan(L: Layout): Port {
  const [x, y, z] = vertiport(L);
  const water = y - VERTIPORT_Y;
  const sites = riverSites(L);
  const taken = (px: number, pz: number): boolean =>
    sites.some(({ edge, along }) => {
      const [dx, dz] = [px - edge[0], pz - edge[2]];
      return Math.hypot(dx, dz) < 40 && Math.abs(dx * along[0] + dz * along[2]) < 18;
    });
  let bank = Infinity;
  let az: readonly [number, number] = [0, 1];
  for (let k = 0; k < 72; k++) {
    const a = (k / 72) * Math.PI * 2;
    const [dx, dz] = [Math.sin(a), Math.cos(a)];
    for (let d = 30; d < bank; d += 1) {
      const [px, pz] = [x + dx * d, z + dz * d];
      if (surfaceHeight(px, pz) <= L.river.parkY - 0.05) continue;
      if (!taken(px, pz)) {
        bank = d;
        az = [dx, dz];
      }
      break;
    }
  }
  const ax = [az[1], -az[0]] as const;
  return {
    f: { o: [x, water, z], ax, az },
    bank: bank + 3,
    pads: PADS.map(([lx, lz]) => [x + ax[0] * lx + az[0] * lz, y, z + ax[1] * lx + az[1] * lz]),
  };
}

const DECK = mixHex(MATERIAL.concrete, MATERIAL.laneWhite, 0.25);

function vertiportGeometry(G: SiteGeometry, L: Layout): void {
  const { f, bank, pads } = portPlan(L);
  const Y = VERTIPORT_Y;
  const add = (color: number, build: (B: Builder) => void, light?: Partial<Piece>): void =>
    G.emit(piece(build), f, {
      move: Move.still,
      range: 0,
      speed: 0,
      phase: 0,
      color,
      ...light,
    });
  const lamp = (glow: number, glowGain: number): Partial<Piece> => ({ glow, glowGain });
  const round = (n: number, R: number, cb: (x: number, z: number, i: number) => void): void => {
    for (let i = 0; i < n; i++) {
      const a = ((i + 0.5) / n) * Math.PI * 2;
      cb(Math.sin(a) * R, Math.cos(a) * R, i);
    }
  };
  const HALL = [13.5, 23] as const; // 대합실 z
  const DOCK = 26; // m, 다리가 시작하는 z

  add(DARK, (B) => {
    for (const [x, z, R] of PADS) B.prism(20, R - 0.9, R + 0.3, -0.7, Y - 0.35, 0, -1, 1, 1, x, z);
    B.box(-8.6, 8.6, -0.7, Y - 0.05, 8, DOCK, 0);
    for (const x of [-14, 14]) B.box(x - 3, x + 3, 0.3, Y - 0.04, 0.5, 5.5, 0);
  });
  add(DECK, (B) => {
    for (const [x, z, R] of PADS) B.prism(20, R + 0.3, R, Y - 0.35, Y, 0, 0, 1, 1, x, z);
    B.box(-8.3, 8.3, Y - 0.04, Y - 0.01, 8, DOCK - 0.3, 0, ['py']);
  });
  // 착륙 표시: 흰 고리와 V
  add(MATERIAL.laneWhite, (B) => {
    for (const [x, z, R] of PADS) {
      B.ring(24, R * 0.66, R * 0.71, Y + 0.02, 0, x, z);
      const k = R * 0.32;
      const w = R * 0.07;
      for (const m of [-1, 1]) {
        const top = [x + m * k, z - k] as const;
        const q = [
          [top[0] - w, Y + 0.02, top[1]],
          [x - w, Y + 0.02, z + k],
          [x + w, Y + 0.02, z + k],
          [top[0] + w, Y + 0.02, top[1]],
        ] as const;
        B.quad(q[0], q[1], q[2], q[3], 0);
      }
    }
  });
  // 유도등: 안쪽 고리는 늘 켜져 있고 바깥 등은 깜빡인다
  add(
    DARK,
    (B) => {
      for (const [x, z, R] of PADS) {
        B.ring(24, R * 0.73, R * 0.755, Y + 0.025, 0, x, z);
        B.prism(20, R + 0.32, R + 0.32, Y - 0.3, Y - 0.18, 0, -1, 1, 1, x, z);
      }
    },
    lamp(NEON.neonTeal.hex, 1.1),
  );
  add(
    DARK,
    (B) => {
      for (const [x, z, R] of PADS)
        round(R > 10 ? 16 : 10, R - 0.5, (dx, dz) =>
          B.box(x + dx - 0.13, x + dx + 0.13, Y, Y + 0.16, z + dz - 0.13, z + dz + 0.13, 0),
        );
    },
    { ...lamp(NEON.neonAmber.hex, 1.8), blink: true },
  );

  // 바깥 난간. 대합실과 옆 착륙장으로 이어지는 쪽은 비운다
  add(MATERIAL.laneWhite, (B) => {
    for (const [x, z, R] of PADS) {
      const n = R > 10 ? 28 : 20;
      const at = (i: number): [number, number] => {
        const a = (i / n) * Math.PI * 2;
        return [x + Math.sin(a) * (R + 0.1), z + Math.cos(a) * (R + 0.1)];
      };
      const open = ([px, pz]: readonly [number, number]): boolean =>
        (Math.abs(px) < 8.6 && pz > 7) ||
        (Math.abs(Math.abs(px) - 13.5) < 3.4 && pz > -0.5 && pz < 6.5);
      for (let i = 0; i < n; i++) {
        const [p, q] = [at(i), at(i + 1)];
        if (open(p)) continue;
        B.bar([p[0], Y, p[1]], [p[0], Y + 1.05, p[1]], 0.07, 0);
        if (open(q)) continue;
        for (const h of [0.55, 1.05]) B.bar([p[0], Y + h, p[1]], [q[0], Y + h, q[1]], 0.06, 0);
      }
    }
  });

  // 대합실: 사방 유리와 안쪽 불빛, 강으로 내민 지붕
  const [z0, z1] = HALL;
  const H = Y + 3.5;
  add(DARK, (B) => {
    B.box(-6.5, 6.5, Y, H, z0, z1, 0);
    for (const [x, z] of [
      [-7.4, 11.6],
      [7.4, 11.6],
    ] as const)
      B.bar([x, Y, z], [x, H, z], 0.18, 0);
  });
  add(
    DARK,
    (B) => {
      for (let i = 0; i < 6; i++) {
        const x = -6.4 + i * 2.15;
        if (i === 2 || i === 3) continue; // 문
        B.box(x + 0.08, x + 2.0, Y + 0.45, H - 0.45, z0 - 0.02, z0 - 0.02, 0, ['nz']);
        B.box(x + 0.08, x + 2.0, Y + 0.45, H - 0.45, z1 + 0.02, z1 + 0.02, 0, ['pz']);
      }
      for (let i = 0; i < 4; i++) {
        const z = z0 + 0.15 + i * 2.35;
        B.box(-6.52, 6.52, Y + 0.45, H - 0.45, z + 0.08, z + 2.1, 0, ['px', 'nx']);
      }
    },
    lamp(MATERIAL.streetLightCore, 0.5),
  );
  add(
    DARK,
    (B) => {
      B.box(-2.0, 2.0, Y + 0.05, H - 0.7, z0 - 0.03, z0 - 0.03, 0, ['nz']);
      B.box(-2.0, 2.0, Y + 0.05, H - 0.7, z1 + 0.03, z1 + 0.03, 0, ['pz']);
    },
    lamp(MATERIAL.headlight, 0.75),
  );
  // 유리에 비치는 의자와 기다리는 사람 그림자
  add(MATERIAL.facadeDark, (B) => {
    for (const [x, h] of [
      [-5.6, 1.7],
      [-3.4, 1.62],
      [3.1, 1.72],
      [5.2, 1.6],
    ] as const)
      for (const z of [z0 - 0.05, z1 + 0.05]) {
        const face = z < z0 ? 'nz' : 'pz';
        B.box(x - 0.22, x + 0.22, Y + 0.45, Y + h - 0.28, z, z, 0, [face]);
        B.box(x - 0.11, x + 0.11, Y + h - 0.25, Y + h, z, z, 0, [face]);
      }
    for (const x of [-2.05, 0, 2.05])
      for (const z of [z0 - 0.05, z1 + 0.05])
        B.box(x - 0.05, x + 0.05, Y, H - 0.4, z, z, 0, ['nz', 'pz']);
  });
  add(SHELL, (B) =>
    B.shell(
      [
        { y: H, x: 8.1, z0: z0 - 2.6, z1: z1 + 1.8, c: 1.2 },
        { y: H + 0.28, x: 8.3, z0: z0 - 2.9, z1: z1 + 2, c: 1.4 },
        { y: H + 0.62, x: 6.2, z0: z0 - 0.6, z1: z1 - 0.2, c: 1.4 },
      ],
      0,
      { floor: true },
    ),
  );
  add(
    DARK,
    (B) => {
      B.box(-7, 7, H - 0.03, H - 0.03, z0 - 1.7, z0 - 1.5, 0, ['ny']);
      B.box(-7, 7, H - 0.03, H - 0.03, z1 + 0.9, z1 + 1.1, 0, ['ny']);
    },
    lamp(MATERIAL.streetLightCore, 1.6),
  );

  // 둔치로 이어지는 연결 다리: 물 위 뜬 받침에 얹혀 둔치 높이로 오른다
  const end = L.river.parkY - L.river.waterY + 0.06;
  const top = (z: number): number => Y + ((end - Y) * (z - DOCK)) / (bank - DOCK);
  const span = bank - DOCK;
  const n = Math.max(2, Math.round(span / 4));
  const zAt = (i: number): number => DOCK + (span * i) / n;
  add(DECK, (B) => {
    const [a, b] = [DOCK - 0.4, bank];
    B.quad(
      [-1.6, top(a), b - span - 0.4],
      [-1.6, top(b), b],
      [1.6, top(b), b],
      [1.6, top(a), a],
      0,
    );
  });
  add(DARK, (B) => {
    for (const x of [-1.6, 1.6])
      B.bar([x, top(DOCK) - 0.16, DOCK - 0.4], [x, top(bank) - 0.16, bank], 0.32, 0);
    for (let i = 2; i < n - 2; i += 4) B.prism(8, 1.7, 1.9, -0.5, 0.45, 0, 0, 1, 1, 0, zAt(i));
  });
  add(MATERIAL.laneWhite, (B) => {
    for (const x of [-1.55, 1.55]) {
      for (let i = 0; i <= n; i++)
        B.bar([x, top(zAt(i)), zAt(i)], [x, top(zAt(i)) + 1.05, zAt(i)], 0.07, 0);
      for (const h of [0.55, 1.05])
        B.bar([x, top(DOCK) + h, DOCK], [x, top(bank) + h, bank], 0.06, 0);
    }
  });
  add(
    DARK,
    (B) => {
      for (const x of [-1.46, 1.46])
        B.bar([x, top(DOCK) + 0.06, DOCK], [x, top(bank) + 0.06, bank], 0.07, 0);
      const y = top(bank);
      for (const x of [-2, 2]) B.box(x - 0.14, x + 0.14, y, y + 3, bank - 0.14, bank + 0.14, 0);
      B.box(-2.14, 2.14, y + 3, y + 3.25, bank - 0.14, bank + 0.14, 0, [...SIDES, 'py', 'ny']); // 둔치 쪽 문
    },
    lamp(NEON.neonTeal.hex, 1),
  );

  // 신호 기둥과 충전기
  add(SHELL, (B) => {
    B.bar([7.6, Y, 24.6], [7.6, Y + 8, 24.6], 0.2, 0);
    B.box(15.4, 16.2, Y, Y + 1.7, 7.4, 8.4, 0);
  });
  add(DARK, (B) => B.box(7.4, 7.8, Y + 8, Y + 8.4, 24.4, 24.8, 0), {
    ...lamp(MATERIAL.taillight, 2.2),
    blink: true,
  });
  add(
    DARK,
    (B) => B.box(15.38, 15.38, Y + 0.9, Y + 1.4, 7.6, 8.2, 0, ['nx']),
    lamp(NEON.neonCyan.hex, 1.4),
  );

  taxiBody(G, { ...f, o: pads[2] ?? f.o }, { move: Move.still, range: 0, speed: 0, phase: 0.3 });
}

const CARGO = mixHex(MATERIAL.laneYellow, MATERIAL.retainingWall, 0.45);

function flight(G: SiteGeometry, f: Flight): void {
  const pts = flightPath(f);
  const routed = pts.length > 2;
  const [p1x, p1z] = pts[1] as [number, number];
  const dx = (routed ? p1x : f.to[0]) - f.home[0];
  const dz = (routed ? p1z : f.to[2]) - f.home[2];
  const len = Math.max(Math.hypot(dx, dz), 1e-6);
  const F: readonly [number, number] = [dx / len, dz / len];
  const frame: Frame = { o: f.home, ax: [F[1], -F[0]], az: F };
  const [a, b, T] = flightFracs(f);
  const start = G.routes.length / 4;
  if (routed) {
    let cum = 0;
    pts.forEach(([x, z], i) => {
      const prev = pts[i - 1];
      if (prev) cum += Math.hypot(x - prev[0], z - prev[1]);
      G.routes.push(x, z, cum, 0);
    });
  }
  const fly = {
    move: routed ? Move.route : Move.fly,
    range: routed ? pathLength(pts) : 0,
    speed: (1 - 2 * DWELL) / (2 * T),
    phase: f.phase,
    range2: f.to[1] - f.home[1],
    freq2: f.cruise,
    pivot: f.home,
    axis: routed ? ([a, b, start, pts.length] as const) : ([a, b, dx, dz] as const),
    flip: f.taxi,
  } as const;
  const [ox, oy, oz] = f.home;
  const mid: readonly [number, number, number] = [ox, oy + (f.taxi ? 1.4 : 0.3), oz];
  dot(G, mid, f.taxi ? 8 : 1.5, f.taxi ? NEON.neonTeal.hex : NEON.neonCyan.hex, fly);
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
  taxiBody(G, frame, fly);
}

function taxiBody(G: SiteGeometry, frame: Frame, fly: Omit<Piece, 'color'>): void {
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

// 곧은 항로를 나는 화물 드론의 점. 몸은 robotMesh가 가까운 것만 그린다
export function cargoLights(drones: readonly Robot[]): SiteGeometry {
  const G = new SiteGeometry();
  for (const r of drones) {
    if (r.kind !== BigKind.cargoDrone) continue;
    const [dx, dz] = [r.b[0] - r.a[0], r.b[2] - r.a[2]];
    const len = Math.max(Math.hypot(dx, dz), 1);
    dot(G, r.a, 9, r.accent, {
      move: Move.sweep,
      range: 0,
      speed: r.speed / len,
      phase: r.phase,
      range2: r.side === 0 ? 0 : SWEEP_FADE / len,
      axis: [0, 0, dx, dz],
    });
  }
  return G;
}

export function siteGeometry(L: Layout): SiteGeometry {
  const G = new SiteGeometry();
  const rng = createRng(0x5173);
  for (const b of L.buildings) {
    if (b.archetype !== 'skeleton') continue;
    site(G, b, rng.next());
    giant(G, b, rng.next());
  }
  crawler(G, L, rng);
  hangerBots(G, L, rng);
  for (const f of [...planDeliveries(L), ...planTaxis(L)]) flight(G, f);
  vertiportGeometry(G, L);
  return G;
}

const vertPars = (routes: number): string => /* glsl */ `
uniform float uTime;
uniform float uGain;
uniform float uPower;
uniform float uNight;
uniform float uViewH;
uniform vec4 uRoute[${routes}];
vec2 routeAt(float d, int i0, int n) {
  for (int k = 1; k < ${routes}; k++) {
    if (k >= n) break;
    vec4 p = uRoute[i0 + k - 1];
    vec4 q = uRoute[i0 + k];
    if (d <= q.z || k == n - 1) return mix(p.xy, q.xy, clamp((d - p.z) / max(q.z - p.z, 1e-3), 0.0, 1.0));
  }
  return uRoute[i0].xy;
}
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
float sKind = mod(aMove.x, 10.0);
bool sDot = aMove.x > 9.5;
float sShow = 1.0;
if (sKind > 6.5) {
  float f = fract(sT);
  sP.xz += aAxis.zw * f;
  if (aExtra.x > 0.0) sShow = smoothstep(0.0, aExtra.x, f) * smoothstep(0.0, aExtra.x, 1.0 - f);
} else if (sKind > 0.5 && sKind < 1.5) {
  float f = fract(sT);
  sP.y += (smoothstep(0.03, 0.47, f) - smoothstep(0.53, 0.97, f)) * aMove.y;
} else if (sKind > 1.5 && sKind < 3.5) {
  sP.xz += aAxis.zw * sWave * aMove.y;
  if (sKind > 2.5) sP.xz += aAxis.xy * sin(sT * 6.2832 * aExtra.y) * aExtra.x;
} else if (sKind > 5.5) {
  float f = fract(sT);
  float u = clamp(((1.0 - abs(2.0 * f - 1.0)) - 0.06) / 0.88, 0.0, 1.0);
  int i0 = int(aAxis.z + 0.5);
  int n = int(aAxis.w + 0.5);
  float d = smoothstep(aAxis.x, 1.0 - aAxis.y, u) * aMove.y;
  vec2 pos = routeAt(d, i0, n);
  vec2 dir = routeAt(min(d + 20.0, aMove.y), i0, n) - routeAt(max(d - 20.0, 0.0), i0, n);
  dir = length(dir) > 1e-3 ? normalize(dir) : vec2(0.0, 1.0);
  vec2 f0 = normalize(uRoute[i0 + 1].xy - uRoute[i0].xy);
  float ang = atan(f0.x * dir.y - f0.y * dir.x, dot(f0, dir));
  ang += 3.14159 * (smoothstep(0.47, 0.53, f) + smoothstep(0.97, 1.0, f)); // 끝에서 돌아서서 앞을 본다
  float c = cos(ang);
  float s = sin(ang);
  vec2 v = sP.xz - aPivot.xz;
  sP.xz = pos + vec2(c * v.x - s * v.y, s * v.x + c * v.y);
  sN.xz = vec2(c * sN.x - s * sN.z, s * sN.x + c * sN.z);
  sP.y += aExtra.y * smoothstep(0.0, aAxis.x, u) + (aExtra.x - aExtra.y) * smoothstep(1.0 - aAxis.y, 1.0, u);
} else if (sKind > 4.5) {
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
} else if (sKind > 3.5) {
  float a = sWave * aMove.y;
  float c = cos(a);
  float s = sin(a);
  vec2 v = sP.xz - aPivot.xz;
  sP.xz = aPivot.xz + vec2(c * v.x + s * v.y, -s * v.x + c * v.y);
  sN.xz = vec2(c * sN.x + s * sN.z, -s * sN.x + c * sN.z);
}
if (sDot) {
  bool lamp = aGlow.r + aGlow.g + aGlow.b > 0.0;
  vec3 toCam = cameraPosition - sP;
  float dist = max(length(toCam), 0.01);
  toCam /= dist;
  float px = max(${DOT_PX.toFixed(1)} * uViewH / 1080.0, 1.2) * mix(1.0, 0.7, smoothstep(700.0, 2800.0, dist));
  px *= 2.0 * dist / (projectionMatrix[1][1] * uViewH); // px → m
  px *= sShow * smoothstep(25.0, 80.0, dist / normal.z); // 몸이 작아지는 만큼 자라난다
  sP += toCam * normal.z * (lamp ? 0.8 : 0.6); // 몸에 묻히지 않게 앞으로
  sP += px * (vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]) * normal.x
    + vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]) * normal.y);
  sN = toCam;
}
vCol = aCol;
float blink = aExtra.z > 0.5 ? step(0.45, fract(uTime * 0.7 + aMove.w * 3.0)) : 1.0;
if (sDot) blink = mix(blink, 0.8 + 0.2 * blink, uNight); // 낮에는 깜빡이고 밤에는 이어진 줄로 읽힌다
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

// 두 메시가 프로그램 하나를 나눠 쓰도록 길이를 맞춘다
const ROUTE_MAX = 32;
function routeSlots(data: readonly number[]): THREE.Vector4[] {
  if (data.length > ROUTE_MAX * 4) throw new Error('드론 택시 경유점이 너무 많다');
  return Array.from(
    { length: ROUTE_MAX },
    (_, i) => new THREE.Vector4(data[i * 4], data[i * 4 + 1], data[i * 4 + 2], 0),
  );
}

function siteMaterial(shared: NeonUniforms, routes: THREE.Vector4[]): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0.3 });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uTime: shared.uTime,
      uGain: shared.uGain,
      uPower: shared.uPower,
      uNight: shared.uNight,
      uViewH: shared.uViewH,
      uRoute: { value: routes },
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${vertPars(ROUTE_MAX)}`)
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
  return mat;
}

// 항로를 따라 줄지은 화물 드론의 불빛. 사이트 로봇과 프로그램을 같이 쓴다
export function buildCargoLights(shared: NeonUniforms, drones: readonly Robot[]): SiteRobots {
  const geo = cargoLights(drones).geometry();
  const mat = siteMaterial(shared, routeSlots([]));
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'neon-drone-lights';
  mesh.frustumCulled = false;
  return {
    mesh,
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}

// 외벽 정비 로봇과 공사장 로봇을 도시 전체 한 메시로 그린다(드로콜 하나)
export function buildSiteRobots(shared: NeonUniforms, L: Layout): SiteRobots {
  const G = siteGeometry(L);
  const geo = G.geometry();
  const routes = routeSlots(G.routes);
  const mat = siteMaterial(shared, routes);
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
