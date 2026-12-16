import type { GeoBuilder, Style, V3 } from './builder';

// 법선이 inside 반대쪽을 향하는 볼록 다각형. u는 x + z(seoul.ts의 face는 모서리 방향 u라 다르다). lazy 부지만 쓰므로 shapes.ts(초기 묶음)에 두지 않는다
export function convexFace(g: GeoBuilder, pts: readonly V3[], s: Style, inside: V3): void {
  const [a, b, c] = pts as [V3, V3, V3];
  const u: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const v: V3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  let n: V3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const len = Math.hypot(...n);
  if (len < 1e-9) return;
  n = [n[0] / len, n[1] / len, n[2] / len];
  const flip =
    (inside[0] - a[0]) * n[0] + (inside[1] - a[1]) * n[1] + (inside[2] - a[2]) * n[2] > 0;
  const list = flip ? [...pts].reverse() : pts;
  if (flip) n = [-n[0], -n[1], -n[2]];
  const base = g.vertexCount;
  for (const p of list) g.vertex(p, n, p[0] + p[2], s);
  for (let i = 1; i < list.length - 1; i++) g.tri(base, base + i, base + i + 1);
}
