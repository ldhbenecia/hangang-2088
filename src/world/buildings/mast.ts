import { glow, plain, type MeshWriter, type Style, type V3 } from './writer';
import { toWorld, type Box } from './outline';
import type { BuildLevel } from './types';

const RED = 0x8e2418;
const WHITE = 0x9c9c98;

// 네모 단면의 가는 부재. 옆면 넷만 그린다
function bar(w: MeshWriter, a: V3, b: V3, t: number, s: Style): void {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const;
  const len = Math.hypot(...d);
  const flat = Math.hypot(d[0], d[2]);
  const p: V3 = flat < 1e-3 ? [t, 0, 0] : [(-d[2] / flat) * t, 0, (d[0] / flat) * t];
  const q: V3 = [
    (d[1] * p[2] - d[2] * p[1]) / len,
    (d[2] * p[0] - d[0] * p[2]) / len,
    (d[0] * p[1] - d[1] * p[0]) / len,
  ];
  const at = (e: V3, i: number, j: number): V3 => [
    e[0] + p[0] * i + q[0] * j,
    e[1] + p[1] * i + q[1] * j,
    e[2] + p[2] * i + q[2] * j,
  ];
  const c = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ] as const;
  for (let k = 0; k < 4; k++) {
    const [i0, j0] = c[k] as readonly [number, number];
    const [i1, j1] = c[(k + 1) % 4] as readonly [number, number];
    w.quad(at(a, i0, j0), at(a, i1, j1), at(b, i1, j1), at(b, i0, j0), s, [0, t, t, 0]);
  }
}

// 위로 갈수록 좁아지는 격자 철탑. 마디마다 붉은색과 흰색이 바뀐다
export function mast(w: MeshWriter, box: Box, y0: number, h: number, level: BuildLevel): void {
  const n = Math.max(4, Math.round(h / 7));
  const corner = (k: number, i: number): V3 => {
    const s = 0.5 * (1 - 0.93 * (k / n));
    const [u, v] = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ][i % 4] as [number, number];
    const p = toWorld(box, u * box.w * s, v * box.d * s);
    return [p.x, y0 + (h * k) / n, p.z];
  };
  const leg = Math.max(0.16, h / 260);
  for (let k = 0; k < n; k++) {
    const s = plain(k % 2 ? WHITE : RED, y0, 0.6);
    for (let i = 0; i < 4; i++) {
      bar(w, corner(k, i), corner(k + 1, i), leg, s);
      bar(w, corner(k + 1, i), corner(k + 1, i + 1), leg * 0.6, s);
      if (level === 'far') continue;
      bar(w, corner(k, i), corner(k + 1, i + 1), leg * 0.5, s);
      bar(w, corner(k, i + 1), corner(k + 1, i), leg * 0.5, s);
    }
  }
  const tip = toWorld(box, 0, 0);
  w.box(tip.x, y0 + h, tip.z, 0.9, 0.9, 0.9, 0, glow(0xff3b3b, 1.4));
}
