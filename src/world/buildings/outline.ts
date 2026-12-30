import { Earcut } from 'three/src/extras/Earcut.js';

export interface P2 {
  x: number;
  z: number;
}

export type Ring = P2[];

// 음수면 GeoBuilder와 같은 감는 방향이라 변 a→b의 바깥 법선이 (-tz, tx)다
export function signedArea(r: readonly P2[]): number {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i] as P2;
    const b = r[(i + 1) % r.length] as P2;
    s += a.x * b.z - b.x * a.z;
  }
  return s / 2;
}

const MIN_EDGE = 0.15; // m
const COLLINEAR = 0.04; // m, 이웃 두 점을 이은 선에서 벗어난 거리

// 닫는 점, 겹친 점, 일직선 위의 점, 되돌아오는 가시를 없앤다
export function cleanRing(src: ArrayLike<number>): Ring {
  const r: Ring = [];
  for (let i = 0; i + 1 < src.length; i += 2) {
    const p = { x: src[i] as number, z: src[i + 1] as number };
    const q = r[r.length - 1];
    if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) continue;
    if (!q || Math.hypot(p.x - q.x, p.z - q.z) >= MIN_EDGE) r.push(p);
  }
  const first = r[0];
  const last = r[r.length - 1];
  if (first && last && r.length > 1 && Math.hypot(first.x - last.x, first.z - last.z) < MIN_EDGE)
    r.pop();
  for (let i = 0; i < r.length && r.length > 3;) {
    const a = r[(i - 1 + r.length) % r.length] as P2;
    const p = r[i] as P2;
    const b = r[(i + 1) % r.length] as P2;
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const off =
      len < 1e-6 ? 0 : Math.abs((b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x)) / len;
    if (off < COLLINEAR) {
      r.splice(i, 1);
      i = Math.max(0, i - 1);
    } else i++;
  }
  return r;
}

export interface Shape {
  outer: Ring; // signedArea < 0
  holes: Ring[]; // signedArea > 0
  area: number;
}

const MIN_AREA = 2; // m²

export function toShape(rings: readonly ArrayLike<number>[]): Shape | null {
  const wind = (r: Ring, sign: number): Ring =>
    Math.sign(signedArea(r)) === sign ? r : [...r].reverse();
  const outer = cleanRing(rings[0] ?? []);
  if (outer.length < 3 || Math.abs(signedArea(outer)) < MIN_AREA) return null;
  const holes = rings
    .slice(1)
    .map(cleanRing)
    .filter((h) => h.length >= 3 && Math.abs(signedArea(h)) >= MIN_AREA)
    .map((h) => wind(h, 1));
  const area = Math.abs(signedArea(outer)) - holes.reduce((s, h) => s + signedArea(h), 0);
  return area < MIN_AREA ? null : { outer: wind(outer, -1), holes, area };
}

// 삼각형 꼭짓점은 [outer, ...holes]를 이어 붙인 번호. 모두 위를 본다
export function triangulate(outer: readonly P2[], holes: readonly Ring[]): number[] {
  const flat: number[] = [];
  const starts: number[] = [];
  for (const p of outer) flat.push(p.x, p.z);
  for (const h of holes) {
    starts.push(flat.length / 2);
    for (const p of h) flat.push(p.x, p.z);
  }
  const t = Earcut.triangulate(flat, starts, 2);
  for (let i = 0; i < t.length; i += 3) {
    const [a, b, c] = [t[i] as number, t[i + 1] as number, t[i + 2] as number];
    const x = (k: number): number => flat[k * 2] as number;
    const z = (k: number): number => flat[k * 2 + 1] as number;
    if ((x(b) - x(a)) * (z(c) - z(a)) - (x(c) - x(a)) * (z(b) - z(a)) > 0) {
      t[i + 1] = c;
      t[i + 2] = b;
    }
  }
  return t;
}

export function inRing(r: readonly P2[], x: number, z: number): boolean {
  let hit = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i] as P2;
    const b = r[j] as P2;
    if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) hit = !hit;
  }
  return hit;
}

export const inShape = (s: Shape, x: number, z: number): boolean =>
  inRing(s.outer, x, z) && !s.holes.some((h) => inRing(h, x, z));

export const edgeNormal = (a: P2, b: P2): P2 => {
  const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  return { x: -(b.z - a.z) / len, z: (b.x - a.x) / len };
};

const MITER_MAX = 3;

// d > 0이면 밖으로. 꼭짓점 수를 지킨다
export function offsetRing(r: readonly P2[], d: number): Ring {
  const n = r.length;
  return r.map((p, i) => {
    const n1 = edgeNormal(r[(i - 1 + n) % n] as P2, p);
    const n2 = edgeNormal(p, r[(i + 1) % n] as P2);
    const k = Math.min(1 / Math.max(1 + n1.x * n2.x + n1.z * n2.z, 1e-3), MITER_MAX / 2);
    return { x: p.x + (n1.x + n2.x) * k * d, z: p.z + (n1.z + n2.z) * k * d };
  });
}

// 안으로 들인 고리. 변이 뒤집히거나 너무 작아지면 null
export function insetRing(r: readonly P2[], d: number): Ring | null {
  const out = offsetRing(r, -d);
  const n = r.length;
  for (let i = 0; i < n; i++) {
    const a = r[i] as P2;
    const b = r[(i + 1) % n] as P2;
    const c = out[i] as P2;
    const e = out[(i + 1) % n] as P2;
    if ((b.x - a.x) * (e.x - c.x) + (b.z - a.z) * (e.z - c.z) <= 0) return null;
    if (!inRing(r, c.x, c.z)) return null;
  }
  const area = signedArea(out);
  return area < 0 && area < signedArea(r) * 0.15 ? out : null;
}

export interface Box {
  x: number;
  z: number;
  w: number; // 긴 쪽
  d: number;
  rotY: number; // toWorld와 같은 회전
  fill: number; // 윤곽 넓이 / 상자 넓이
}

export function toWorld(b: Pick<Box, 'x' | 'z' | 'rotY'>, u: number, v: number): P2 {
  const c = Math.cos(b.rotY);
  const s = Math.sin(b.rotY);
  return { x: b.x + c * u + s * v, z: b.z - s * u + c * v };
}

// 변 방향마다 두른 상자 가운데 가장 작은 것
export function orientedBox(r: readonly P2[]): Box {
  let best: Box | null = null;
  let bestArea = Infinity;
  const area = Math.abs(signedArea(r));
  for (let i = 0; i < r.length; i++) {
    const a = r[i] as P2;
    const b = r[(i + 1) % r.length] as P2;
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    if (len < 1e-6) continue;
    const ux = (b.x - a.x) / len;
    const uz = (b.z - a.z) / len;
    let [u0, u1, v0, v1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const p of r) {
      const u = p.x * ux + p.z * uz;
      const v = -p.x * uz + p.z * ux;
      u0 = Math.min(u0, u);
      u1 = Math.max(u1, u);
      v0 = Math.min(v0, v);
      v1 = Math.max(v1, v);
    }
    const w = u1 - u0;
    const d = v1 - v0;
    if (w * d >= bestArea - 1e-6) continue;
    bestArea = w * d;
    const u = (u0 + u1) / 2;
    const v = (v0 + v1) / 2;
    const turn = w >= d ? 0 : Math.PI / 2;
    best = {
      x: u * ux - v * uz,
      z: u * uz + v * ux,
      w: Math.max(w, d),
      d: Math.min(w, d),
      rotY: Math.atan2(-uz, ux) + turn,
      fill: area / Math.max(w * d, 1e-6),
    };
  }
  return best ?? { x: 0, z: 0, w: 0, d: 0, rotY: 0, fill: 0 };
}
