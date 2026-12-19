import * as THREE from 'three';
import { MATERIAL, NEON } from '../core/palette';
import { mixHex } from '../core/color';
import { createRng } from '../core/random';
import { buildingFaces, type BuildingFace, type BuildingSpec, type Layout } from '../city/layout';
import type { NeonUniforms } from './glsl';
import { Builder, SIDES } from './robotMesh';

// 셰이더가 정점마다 고르는 움직임
export const Move = {
  still: 0,
  climb: 1, // 외벽을 오르내린다(aMove.y = 높이 범위)
  slide: 2, // aAxis.zw 방향으로 왕복
  print: 3, // slide + aAxis.xy 방향 빠른 왕복(프린트 헤드)
  swing: 4, // aPivot 둘레로 좌우 회전(로봇 팔)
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
      this.extra.push(p.range2 ?? 0, p.freq2 ?? 0, p.blink ? 1 : 0, 0);
      this.axis.push(f.ax[0], f.ax[1], f.az[0], f.az[1]);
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
        B.box(sx * 0.6 - 0.04, sx * 0.6 + 0.04, 0, range + 1.2, 0.03, 0.03, 0, ['pz']);
    }),
    f,
    { move: Move.still, range: 0, speed: 0, phase: 0, color: DARK },
  );
  G.emit(
    piece((B) => {
      B.box(-0.7, 0.7, 0, 1.1, 0.25, 0.75, 0);
      for (const sx of [-1, 1])
        B.box(sx * 0.55 - 0.06, sx * 0.55 + 0.06, 0.15, 0.95, 0.04, 0.25, 0, SIDES);
    }),
    f,
    { ...climb, color: SHELL },
  );
  G.emit(
    piece((B) => B.box(-0.6, 0.6, 0.72, 0.84, 0.752, 0.752, 0, ['pz'])),
    f,
    { ...climb, color: SHELL, glow: NEON.neonCyan.hex, glowGain: 0.7 },
  );
  G.emit(
    piece((B) => B.box(-0.12, 0.12, 1.1, 1.22, 0.45, 0.7, 0)),
    f,
    { ...climb, color: SHELL, glow: MATERIAL.streetLightCore, glowGain: 1.1, blink: true },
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

export function siteGeometry(L: Pick<Layout, 'buildings'>): SiteGeometry {
  const G = new SiteGeometry();
  for (const c of planClimbers(L)) climber(G, c);
  const rng = createRng(0x5173);
  for (const b of L.buildings) if (b.archetype === 'skeleton') site(G, b, rng.next());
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
export function buildSiteRobots(shared: NeonUniforms, L: Pick<Layout, 'buildings'>): SiteRobots {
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
