import type { PROPS } from '../../materials/props';
import type { Edge } from './street';
import type { MeshWriter, Style, V3 } from './writer';

// 벽 좌표: u는 벽을 따라, y는 높이, out은 벽에서 바깥으로(m)
export const at = (e: Edge, u: number, y: number, out: number): V3 => {
  const t = u / e.len;
  return [e.a.x + (e.b.x - e.a.x) * t + e.n.x * out, y, e.a.z + (e.b.z - e.a.z) * t + e.n.z * out];
};

export function panel(
  w: MeshWriter,
  e: Edge,
  u0: number,
  u1: number,
  y0: number,
  y1: number,
  s: Style,
  out = 0,
  from = 0,
): void {
  if (u1 - u0 < 1e-3 || y1 - y0 < 1e-3) return;
  w.quad(at(e, u0, y0, out), at(e, u1, y0, out), at(e, u1, y1, out), at(e, u0, y1, out), s, [
    u0 - from,
    u1 - from,
    u1 - from,
    u0 - from,
  ]);
}

// 벽에서 나온 판: 앞, 위, 아래, 양옆
export function slab(
  w: MeshWriter,
  e: Edge,
  u0: number,
  u1: number,
  y0: number,
  y1: number,
  out: number,
  s: Style,
  under = s,
): void {
  panel(w, e, u0, u1, y0, y1, s, out);
  w.quad(at(e, u0, y1, out), at(e, u1, y1, out), at(e, u1, y1, 0), at(e, u0, y1, 0), s);
  w.quad(at(e, u0, y0, 0), at(e, u1, y0, 0), at(e, u1, y0, out), at(e, u0, y0, out), under);
  w.quad(at(e, u0, y0, 0), at(e, u0, y0, out), at(e, u0, y1, out), at(e, u0, y1, 0), s, [
    0,
    out,
    out,
    0,
  ]);
  w.quad(at(e, u1, y0, out), at(e, u1, y0, 0), at(e, u1, y1, 0), at(e, u1, y1, out), s, [
    0,
    out,
    out,
    0,
  ]);
}

// 벽에 붙은 기둥: 앞과 양옆만
export function strip(
  w: MeshWriter,
  e: Edge,
  u: number,
  width: number,
  y0: number,
  y1: number,
  out: number,
  s: Style,
  off = 0,
): void {
  const [a, b] = [u - width / 2, u + width / 2];
  panel(w, e, a, b, y0, y1, s, off + out);
  w.quad(
    at(e, a, y0, off),
    at(e, a, y0, off + out),
    at(e, a, y1, off + out),
    at(e, a, y1, off),
    s,
    [0, out, out, 0],
  );
  w.quad(
    at(e, b, y0, off + out),
    at(e, b, y0, off),
    at(e, b, y1, off),
    at(e, b, y1, off + out),
    s,
    [0, out, out, 0],
  );
}

// 벽 설비를 (u, y)에 건다
export function hang(
  w: MeshWriter,
  e: Edge,
  kind: keyof typeof PROPS,
  u: number,
  y: number,
  size: number,
  shade = 1,
  out = 0,
): void {
  const [x, , z] = at(e, u, y, out);
  w.prop(kind, x, y, z, e.n.x, e.n.z, size, shade);
}
