import { ARM, HAND, HIP, HIP_X, LEG, SHOULDER, SHOULDER_X, Chain } from './peopleFormat';
import type { BodyKit, BodyMesh } from './peopleFormat';

export const Part = {
  top: 0,
  trim: 1, // 윗옷과 어울리는 둘째 천
  pants: 2,
  skin: 3,
  hair: 4,
  shoe: 5,
  gear: 6, // 끈, 가방, 고무
  metal: 7,
  glow: 8, // 발광 솔기와 이음선
  clear: 9, // 반투명 비닐
  visor: 10,
  brow: 11,
  lip: 12,
  umbrella: 13,
  device: 14,
  eye: 15,
  pale: 16, // 속옷 깃, 앞치마 같은 밝은 천
  shaft: 17,
  dotLegs: 18, // 18~20은 멀리서 카메라를 보는 판
  dotTop: 19,
  dotHead: 20,
  hairGlow: 21, // 물들인 머리 끝
} as const;

export const Bone = { ...Chain, hem: 6 } as const; // hem: 다리를 따라 흔들리는 옷자락, u가 따라가는 몫
export const UMB_RIM = 1.86; // m
export const UMB_R = 0.5;
export const UMB_TOP = 2.08;

export type P3 = readonly [number, number, number];
export type Ring = readonly [y: number, rx: number, rz: number, z?: number];
export interface At {
  bone: number;
  u: number;
}
export const TORSO: At = { bone: Bone.torso, u: 0 };
export const HEAD: At = { bone: Bone.head, u: 1 };
export const upperArm: At = { bone: Bone.arm, u: 1 };
export const foreArm: At = { bone: Bone.arm, u: 2 };
export const thigh: At = { bone: Bone.leg, u: 1 };
export const shin: At = { bone: Bone.leg, u: 2 };
export const foot: At = { bone: Bone.leg, u: 3 };

export const ring = (y: number, rx: number, rz: number, z = 0): Ring => [y, rx, rz, z];

const cross = (a: P3, b: P3): P3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const minus = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const unit = (a: P3): P3 => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

export class Sewing {
  pos: number[] = [];
  nrm: number[] = [];
  part: number[] = [];
  bone: number[] = [];
  u: number[] = [];

  constructor(
    readonly lod: number,
    readonly eye: P3 = [0.032, 1.6, 0.09], // 왼눈
  ) {}

  vert(p: P3, n: P3, part: number, at: At): void {
    this.pos.push(...p);
    this.nrm.push(...n);
    this.part.push(part);
    this.bone.push(at.bone);
    this.u.push(at.u);
  }

  quad(a: P3, b: P3, c: P3, d: P3, part: number, at: At): void {
    const n = unit(cross(minus(c, a), minus(d, b)));
    for (const p of [a, b, c, a, c, d]) this.vert(p, n, part, at);
  }

  box(c: P3, size: P3, part: number, at: At): void {
    const [x, y, z] = [size[0] / 2, size[1] / 2, size[2] / 2];
    const q = (i: number, j: number, k: number): P3 => [c[0] + i * x, c[1] + j * y, c[2] + k * z];
    this.quad(q(1, -1, 1), q(1, -1, -1), q(1, 1, -1), q(1, 1, 1), part, at);
    this.quad(q(-1, -1, -1), q(-1, -1, 1), q(-1, 1, 1), q(-1, 1, -1), part, at);
    this.quad(q(-1, 1, 1), q(1, 1, 1), q(1, 1, -1), q(-1, 1, -1), part, at);
    this.quad(q(-1, -1, 1), q(1, -1, 1), q(1, 1, 1), q(-1, 1, 1), part, at);
    this.quad(q(1, -1, -1), q(-1, -1, -1), q(-1, 1, -1), q(1, 1, -1), part, at);
    if (this.lod < 2) this.quad(q(-1, -1, -1), q(1, -1, -1), q(1, -1, 1), q(-1, -1, 1), part, at);
  }

  // 두 점을 잇는 각기둥
  rod(a: P3, b: P3, r: number, part: number, at: At, r1 = r): void {
    const n = this.lod === 0 ? 6 : this.lod === 1 ? 4 : 3;
    const d = unit(minus(b, a));
    const s = unit(cross(d, Math.abs(d[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0]));
    const t = cross(d, s);
    const dirAt = (i: number): P3 => {
      const w = (i / n) * Math.PI * 2;
      return [0, 1, 2].map(
        (k) => (s[k] ?? 0) * Math.cos(w) + (t[k] ?? 0) * Math.sin(w),
      ) as unknown as P3;
    };
    const on = (o: P3, v: P3, k: number): P3 => [o[0] + v[0] * k, o[1] + v[1] * k, o[2] + v[2] * k];
    for (let i = 0; i < n; i++) {
      const [u, v] = [dirAt(i), dirAt(i + 1)];
      const q = [
        [on(a, u, r), u],
        [on(a, v, r), v],
        [on(b, v, r1), v],
        [on(b, u, r1), u],
      ] as const;
      for (const k of [0, 1, 2, 0, 2, 3]) {
        const [p, m] = q[k] as readonly [P3, P3];
        this.vert(p, m, part, at);
      }
    }
  }

  // 타원 단면을 쌓은 껍데기. 각도 0이 앞(+z). at을 함수로 주면 정점마다 뼈가 다르다
  loft(
    rings: readonly Ring[],
    part: number | ((k: number, a: number) => number),
    at: At | ((p: P3) => At),
    opt: { n?: number; x?: number; a0?: number; a1?: number } = {},
  ): void {
    const { x = 0, a0 = 0, a1 = Math.PI * 2 } = opt;
    const full = opt.n ?? 12;
    const span = (a1 - a0) / (Math.PI * 2);
    const n = Math.max(
      this.lod === 0 ? full : this.lod === 1 ? Math.ceil(full * 0.67) : Math.ceil(full * 0.42),
      span > 0.9 ? 4 : 2,
    );
    const row = (k: number): Ring => rings[Math.min(Math.max(k, 0), rings.length - 1)] as Ring;
    const point = (i: number, k: number): { p: P3; m: P3 } => {
      const [y, rx, rz, z = 0] = row(k);
      const a = a0 + ((a1 - a0) * i) / n;
      const [lo, hi] = [row(k - 1), row(k + 1)];
      const slope = (hi[1] + hi[2] - lo[1] - lo[2]) / 2 / (hi[0] - lo[0] || 1e-3);
      const f = unit([Math.sin(a) * (rz || 1e-3), 0, Math.cos(a) * (rx || 1e-3)]);
      const flip = hi[0] < lo[0] ? -1 : 1;
      return {
        p: [x + Math.sin(a) * rx, y, z + Math.cos(a) * rz],
        m: unit([f[0], Math.min(Math.max(-slope, -4), 4) * flip, f[2]]),
      };
    };
    for (let k = 0; k + 1 < rings.length; k++)
      for (let i = 0; i < n; i++) {
        const q = [point(i, k), point(i + 1, k), point(i + 1, k + 1), point(i, k + 1)] as const;
        const paint = typeof part === 'number' ? part : part(k, a0 + ((a1 - a0) * (i + 0.5)) / n);
        const ids =
          row(k + 1)[1] === 0 ? [0, 1, 2] : row(k)[1] === 0 ? [0, 2, 3] : [0, 1, 2, 0, 2, 3];
        for (const c of ids) {
          const { p, m } = q[c] as { p: P3; m: P3 };
          this.vert(p, m, paint, typeof at === 'function' ? at(p) : at);
        }
      }
  }

  // 양쪽 팔다리에 같은 것을 단다
  both(f: (sx: 1 | -1) => void): void {
    f(-1);
    f(1);
  }
}

export interface Spot {
  chain: number;
  u: number;
  x: number;
  y: number;
  z: number;
}
export type Cut = (s: Spot) => number; // 부위 번호, 음수면 뺀다
export type Puff = (s: Spot) => number; // m, 몸에서 띄우는 두께

interface Corner {
  s: Spot;
  p: P3;
  n: P3;
}
const isFace = (chain: number): boolean => chain === Chain.eye || chain === Chain.lip;
const lerp3 = (a: P3, b: P3, t: number): P3 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
function between(a: Corner, b: Corner, t: number): Corner {
  const mix = (k: 'u' | 'x' | 'y' | 'z'): number => a.s[k] + (b.s[k] - a.s[k]) * t;
  const face = isFace(a.s.chain) || isFace(b.s.chain);
  const chain = face ? (t < 0.5 ? a : b).s.chain : Math.max(a.s.chain, b.s.chain);
  return {
    s: { chain, u: mix('u'), x: mix('x'), y: mix('y'), z: mix('z') },
    p: lerp3(a.p, b.p, t),
    n: unit(lerp3(a.n, b.n, t)),
  };
}
const LIMB_FROM = 0.5; // u가 이보다 작으면 몸통 옷이다
const settle = (s: Spot): Spot =>
  (s.chain === Chain.leg || s.chain === Chain.arm) && s.u < LIMB_FROM ? { ...s, chain: 0 } : s;

// 옷감이 갈리는 선에서 삼각형을 잘라 경계가 톱니로 보이지 않게 한다
function snip(B: Sewing, a: Corner, b: Corner, c: Corner, cut: Cut, depth: number): void {
  const part = (q: Corner): number => cut(settle(q.s));
  const [pa, pb, pc] = [part(a), part(b), part(c)];
  const emit = (k: number, ...tri: Corner[]): void => {
    if (k < 0) return;
    for (const { s, p, n } of tri)
      B.vert(p, n, k, { bone: isFace(s.chain) ? Bone.head : s.chain, u: s.u });
  };
  if (pa === pb && pb === pc) return emit(pa, a, b, c);
  if (depth === 0) return emit(part(between(between(a, b, 0.5), c, 1 / 3)), a, b, c);
  const cross = (p: Corner, q: Corner): Corner => {
    const from = part(p);
    let [lo, hi] = [0, 1];
    for (let i = 0; i < 9; i++) {
      const t = (lo + hi) / 2;
      if (part(between(p, q, t)) === from) lo = t;
      else hi = t;
    }
    return between(p, q, (lo + hi) / 2);
  };
  // 홀로 다른 꼭짓점을 앞에 둔다
  const [o, p, q] = pb === pc ? [a, b, c] : pa === pc ? [b, c, a] : [c, a, b];
  const [m, n] = [cross(o, p), cross(o, q)];
  emit(part(o), o, m, n);
  if (part(p) === part(q)) {
    emit(part(p), m, p, q);
    emit(part(p), m, q, n);
    return;
  }
  snip(B, m, p, q, cut, depth - 1);
  snip(B, m, q, n, cut, depth - 1);
}

export function drape(B: Sewing, m: BodyMesh, cut: Cut, puff: Puff): void {
  const n = m.chain.length;
  const at = (i: number): Spot => ({
    chain: m.chain[i] ?? 0,
    u: m.u[i] ?? 0,
    x: m.pos[i * 3] ?? 0,
    y: m.pos[i * 3 + 1] ?? 0,
    z: m.pos[i * 3 + 2] ?? 0,
  });
  const normals = (pos: readonly P3[]): P3[] => {
    const sum = pos.map((): [number, number, number] => [0, 0, 0]);
    for (let f = 0; f < m.index.length; f += 3) {
      const ids = [m.index[f] ?? 0, m.index[f + 1] ?? 0, m.index[f + 2] ?? 0];
      const [a, b, c] = ids.map((i) => pos[i]) as [P3, P3, P3];
      const k = cross(minus(b, a), minus(c, a));
      for (const i of ids)
        for (const j of [0, 1, 2] as const) (sum[i] as number[])[j] = (sum[i]?.[j] ?? 0) + k[j];
    }
    return sum.map(unit);
  };
  const spots = Array.from({ length: n }, (_, i) => at(i));
  const base = spots.map((s): P3 => [s.x, s.y, s.z]);
  const out = normals(base);
  const pos = base.map((p, i): P3 => {
    const k = puff(settle(spots[i] as Spot));
    const m = out[i] as P3;
    return [p[0] + m[0] * k, Math.max(p[1] + m[1] * k, 0), p[2] + m[2] * k];
  });
  const nrm = normals(pos);
  const corners = spots.map((q, i): Corner => ({ s: q, p: pos[i] as P3, n: nrm[i] as P3 }));
  for (let f = 0; f < m.index.length; f += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => corners[m.index[f + k] ?? 0]) as [
      Corner,
      Corner,
      Corner,
    ];
    snip(B, a, b, c, cut, B.lod < 2 ? 2 : 0);
  }
}

// 에셋 없이 쓰는 몸: 중간 거리와 low 품질
export function plainKit(): BodyKit {
  const mesh = (): BodyMesh => ({ pos: [], chain: [], u: [], index: [] });
  const tube = (
    m: BodyMesh,
    n: number,
    x: number,
    rings: readonly (readonly [...Ring, number])[],
    chain: number,
  ): void => {
    const start = m.chain.length;
    rings.forEach(([y, rx, rz, z = 0, u]) => {
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + (n === 4 ? Math.PI / 4 : 0);
        m.pos.push(x + Math.sin(a) * rx, y, z + Math.cos(a) * rz);
        m.chain.push(chain);
        m.u.push(u);
      }
    });
    for (let k = 0; k + 1 < rings.length; k++)
      for (let i = 0; i < n; i++) {
        const [a, b] = [start + k * n + i, start + k * n + ((i + 1) % n)];
        m.index.push(a, b, b + n, a, b + n, a + n);
      }
    const last = start + (rings.length - 1) * n;
    for (let i = 1; i + 1 < n; i++) m.index.push(last, last + i, last + i + 1);
  };
  const [suit, head, hands] = [mesh(), mesh(), mesh()];
  tube(
    suit,
    6,
    0,
    [
      [0.8, 0.13, 0.1, 0, 0],
      [0.95, 0.158, 0.112, 0, 0],
      [1.1, 0.132, 0.095, 0, 0],
      [1.3, 0.168, 0.118, 0, 0],
      [1.42, 0.13, 0.08, -0.01, 0],
      [1.48, 0.055, 0.055, -0.01, 0],
    ],
    Chain.torso,
  );
  for (const sx of [-1, 1]) {
    tube(
      suit,
      4,
      sx * HIP_X,
      [
        [0.02, 0.045, 0.055, 0, 2],
        [HIP - LEG, 0.062, 0.068, 0, 1.5],
        [HIP, 0.09, 0.1, 0, 0.8],
      ],
      Chain.leg,
    );
    tube(
      suit,
      4,
      sx * SHOULDER_X,
      [
        [SHOULDER - ARM - HAND, 0.032, 0.036, 0, 2],
        [SHOULDER - ARM, 0.044, 0.046, 0, 1.5],
        [SHOULDER + 0.01, 0.058, 0.062, 0, 0.8],
      ],
      Chain.arm,
    );
    tube(
      hands,
      3,
      sx * SHOULDER_X,
      [
        [SHOULDER - ARM - HAND - 0.15, 0.012, 0.03, 0.01, 2],
        [SHOULDER - ARM - HAND + 0.01, 0.026, 0.036, 0, 2],
      ],
      Chain.arm,
    );
  }
  tube(
    head,
    6,
    0,
    [
      [1.44, 0.05, 0.052, -0.01, 0.2],
      [1.51, 0.055, 0.07, 0.01, 1],
      [1.6, 0.076, 0.094, 0.005, 1],
      [1.67, 0.072, 0.088, 0, 1],
      [1.71, 0.036, 0.045, -0.005, 1],
    ],
    Chain.head,
  );
  return { suit, head, hands };
}
