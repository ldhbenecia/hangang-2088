import { NEON } from '../../core/palette';
import { UNIT_CYL12, UNIT_CYL8, type GeoBuilder, type Style, type V3 } from '../builder';
import { FACADE } from '../params';
import { circleOutline, glow, plain, style, wash } from '../shapes';

type Ring = readonly [r: number, y: number]; // m, 높이는 h의 비율

function lathe(
  g: GeoBuilder,
  x: number,
  z: number,
  segs: number,
  lo: { r: number; y: number },
  hi: { r: number; y: number },
  s: Style,
): void {
  const a = circleOutline(x, z, 1, segs).pts;
  const dy = hi.y - lo.y;
  const dr = hi.r - lo.r;
  const l = Math.hypot(dy, dr) || 1;
  const step = (2 * Math.PI * Math.max(lo.r, hi.r)) / segs;
  const at = (i: number, e: { r: number; y: number }): number => {
    const p = a[i % segs] as { x: number; z: number };
    const nx = p.x - x;
    const nz = p.z - z;
    const n: V3 = [(nx * dy) / l, -dr / l, (nz * dy) / l];
    return g.vertex([x + nx * e.r, e.y, z + nz * e.r], n, i * step, s);
  };
  for (let i = 0; i < segs; i++) {
    const a0 = at(i, lo);
    const b0 = at(i + 1, lo);
    const b1 = at(i + 1, hi);
    const a1 = at(i, hi);
    g.tri(a0, b0, b1);
    g.tri(a0, b1, a1);
  }
}

// N서울타워: 콘크리트 기둥, 넓은 원반이 겹친 전망대, 붉고 흰 철탑. 로고는 넣지 않는다
export function namsanMast(
  g: GeoBuilder,
  x: number,
  y0: number,
  z: number,
  h: number,
  lv: 0 | 1 | 2,
): void {
  const segs = lv === 0 ? 32 : lv === 1 ? 16 : 8;
  const cyl = lv === 2 ? UNIT_CYL8 : UNIT_CYL12;
  const concrete = plain(0x77787a, 0.8);
  const rim = wash(0x9a9c9c, y0 + h * 0.5, 0.5, h * 0.12);
  const shaft = wash(0x77787a, y0 + h * 0.06, 2.2, h * 0.16); // 낮에는 콘크리트 그대로, 밤에만 아래에서 비춘다
  const glass = (y: number, floor: number): Style =>
    style(FACADE.curtain, 0x3a4248, {
      cellW: 1.6,
      cellH: floor,
      winW: 1.35,
      winH: floor - 0.9,
      windowY: y0 + h * y,
      seed: 0.31,
      lit: 1.6,
    });
  const turn = (rings: readonly Ring[], s: Style): void => {
    for (let k = 1; k < rings.length; k++) {
      const [r0, a] = rings[k - 1] as Ring;
      const [r1, b] = rings[k] as Ring;
      lathe(g, x, z, segs, { r: r0, y: y0 + h * a }, { r: r1, y: y0 + h * b }, s);
    }
  };
  const base = -4 / h; // 비탈에 묻히는 깊이
  turn(
    [
      [19, base],
      [19, 0.004],
      [0, 0.004],
    ],
    plain(0x6a675f, 0.9),
  );
  turn(
    [
      [12.5, 0.004],
      [12.5, 0.038],
    ],
    glass(0.004, 3),
  );
  turn(
    [
      [12.5, 0.038],
      [13.3, 0.038],
      [13.3, 0.046],
      [0, 0.046],
    ],
    plain(0x85888a, 0.7),
  );
  turn(
    [
      [4.6, 0.046],
      [3.7, 0.36],
      [3.5, 0.5],
    ],
    shaft,
  );
  turn(
    [
      [3.5, 0.5],
      [9.2, 0.528],
      [9.8, 0.536],
    ],
    wash(0x77787a, y0 + h * 0.5, 1, h * 0.05),
  );
  turn(
    [
      [9.8, 0.536],
      [9.8, 0.566],
    ],
    glass(0.536, 2.7),
  );
  turn(
    [
      [9.8, 0.566],
      [10.9, 0.568],
      [10.9, 0.576],
      [9.3, 0.578],
    ],
    rim,
  );
  turn(
    [
      [9.3, 0.578],
      [9.3, 0.61],
    ],
    glass(0.578, 2.9),
  );
  turn(
    [
      [9.3, 0.61],
      [10.2, 0.612],
      [10.2, 0.62],
      [6.2, 0.626],
    ],
    rim,
  );
  turn(
    [
      [6.2, 0.626],
      [6.2, 0.656],
    ],
    glass(0.626, 2.7),
  );
  turn(
    [
      [6.2, 0.656],
      [6.8, 0.658],
      [6.8, 0.664],
      [2.2, 0.672],
      [1.9, 0.73],
      [0, 0.73],
    ],
    concrete,
  );
  const mast = 8; // 붉고 흰 칸
  for (let k = 0; k < mast; k++) {
    const a = 0.73 + (0.27 * k) / mast;
    const r = 1.25 - 0.1 * k;
    g.place(
      cyl,
      x,
      y0 + h * a,
      z,
      r,
      (h * 0.27) / mast,
      r,
      0,
      plain(k % 2 ? 0x9c9c98 : 0x8e2418, 0.6),
    );
    if (lv < 2 && k % 2 === 1) g.place(cyl, x, y0 + h * a, z, r + 1, 0.3, r + 1, 0, concrete);
  }
  // 오버뷰에서도 산 위 타워가 읽히도록 야간 표식은 모든 LOD에 그림. 블룸 문턱 아래
  const teal = glow(0x5fb8b0, 0.9);
  const ribs = lv === 2 ? 3 : 6;
  for (let k = 0; k < ribs; k++) {
    const a = (k / ribs) * Math.PI * 2;
    const at = (r: number, y: number): V3 => [x + Math.cos(a) * r, y0 + h * y, z + Math.sin(a) * r];
    const w = lv === 2 ? 0.9 : 0.35;
    g.beam(at(4.6, 0.05), at(3.75, 0.36), w, w, [1, 0, 0], teal);
    g.beam(at(3.75, 0.36), at(3.55, 0.5), w, w, [1, 0, 0], teal);
  }
  turn(
    [
      [10.95, 0.57],
      [10.95, 0.574],
    ],
    glow(NEON.neonCyan.hex, 1.2),
  );
  g.place(cyl, x, y0 + h * 0.86, z, 1.9, 0.6, 1.9, 0, glow(NEON.neonRed.hex, 1.0));
  g.box(x, y0 + h, z, 1.4, 1.4, 1.4, 0, glow(NEON.neonRed.hex, 1.4));
}
