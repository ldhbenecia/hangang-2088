// 같은 점 수의 두 링을 잇는 곡면. 삼각형 감김은 정점 법선 쪽에 맞춤
import type { GeoBuilder, Style, V3 } from '../builder';

export function strip(
  g: GeoBuilder,
  lo: readonly V3[],
  hi: readonly V3[],
  nl: readonly V3[],
  nh: readonly V3[],
  s: Style,
): void {
  const n = lo.length;
  let ul = 0;
  let uh = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const dl = dist(lo[i] as V3, lo[j] as V3);
    const dh = dist(hi[i] as V3, hi[j] as V3);
    const a = g.vertex(lo[i] as V3, nl[i] as V3, ul, s);
    const b = g.vertex(lo[j] as V3, nl[j] as V3, ul + dl, s);
    const c = g.vertex(hi[j] as V3, nh[j] as V3, uh + dh, s);
    const d = g.vertex(hi[i] as V3, nh[i] as V3, uh, s);
    const up = add(add(nl[i] as V3, nl[j] as V3), add(nh[i] as V3, nh[j] as V3));
    tri(g, [a, b, c], [lo[i] as V3, lo[j] as V3, hi[j] as V3], up);
    tri(g, [a, c, d], [lo[i] as V3, hi[j] as V3, hi[i] as V3], up);
    ul += dl;
    uh += dh;
  }
}

export function tri(g: GeoBuilder, id: [number, number, number], p: readonly V3[], up: V3): void {
  const n = cross(sub(p[1] as V3, p[0] as V3), sub(p[2] as V3, p[0] as V3));
  if (dot(n, up) >= 0) g.tri(id[0], id[1], id[2]);
  else g.tri(id[0], id[2], id[1]);
}

export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
export const neg = (a: V3): V3 => [-a[0], -a[1], -a[2]];
export const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const dist = (a: V3, b: V3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const unit = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
