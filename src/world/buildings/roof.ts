import { FACADE } from '../../buildings/facadeTypes';
import { ROOF } from '../../buildings/roofUses';
import { scaleHex } from '../../core/color';
import { NEON } from '../../core/palette';
import type { Rng } from '../../core/random';
import { WALL } from '../../materials/layers';
import type { Look, Use } from './looks';
import {
  inShape,
  insetRing,
  offsetRing,
  toWorld,
  triangulate,
  type Box,
  type P2,
  type Ring,
  type Shape,
} from './outline';
import type { BuildLevel } from './types';
import { glow, makeStyle, plain, type MeshWriter, type Style, type V3 } from './writer';

export function flatCap(
  w: MeshWriter,
  outer: readonly P2[],
  holes: readonly Ring[],
  y: number,
  s: Style,
  down = false,
  box?: Box,
): void {
  const pts = [...outer, ...holes.flat()];
  const c = box ? Math.cos(box.rotY) : 1;
  const n = box ? Math.sin(box.rotY) : 0;
  const ids = pts.map((p) => {
    const dx = p.x - (box?.x ?? 0);
    const dz = p.z - (box?.z ?? 0);
    return w.vertex(p.x, y, p.z, 0, down ? -1 : 1, 0, c * dx - n * dz, n * dx + c * dz, s);
  });
  const t = triangulate(outer, holes);
  for (let i = 0; i < t.length; i += 3) {
    const [a, b, d] = [0, 1, 2].map((k) => ids[t[i + k] as number] as number) as [
      number,
      number,
      number,
    ];
    if (down) w.tri(a, d, b);
    else w.tri(a, b, d);
  }
}

export function ringWalls(
  w: MeshWriter,
  r: readonly P2[],
  y0: number,
  y1: number,
  s: Style,
  inward = false,
): void {
  for (let i = 0; i < r.length; i++) {
    let a = r[i] as P2;
    let b = r[(i + 1) % r.length] as P2;
    if (inward) [a, b] = [b, a];
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    w.quad([a.x, y0, a.z], [b.x, y0, b.z], [b.x, y1, b.z], [a.x, y1, a.z], s, [0, len, len, 0]);
  }
}

// 두 고리 사이의 띠. lo가 바깥 아래, hi가 안쪽 위
function skirt(
  w: MeshWriter,
  lo: readonly P2[],
  y0: number,
  hi: readonly P2[],
  y1: number,
  s: Style,
): void {
  for (let i = 0; i < lo.length; i++) {
    const j = (i + 1) % lo.length;
    const [a, b, c, d] = [lo[i], lo[j], hi[j], hi[i]] as [P2, P2, P2, P2];
    w.quad([a.x, y0, a.z], [b.x, y0, b.z], [c.x, y1, c.z], [d.x, y1, d.z], s);
  }
}

const GIWA = 0x30353a;
const TILES = [0x6a3428, 0x34506a, 0x4a4e50, 0x5a3a30];
const WOOD = 0x5a3024;

// 박공, 우진각, 기와지붕. 네모가 아닌 윤곽은 둘레만 기울이고 가운데를 덮는다
export function pitchedRoof(
  w: MeshWriter,
  shape: Shape,
  box: Box,
  y: number,
  rise: number,
  kind: 'gabled' | 'hipped' | 'giwa',
  look: Look,
  rng: Rng,
): void {
  const giwa = kind === 'giwa';
  const over = giwa ? 1 : 0.35;
  const s = plain(giwa ? GIWA : rng.pick(TILES), y, 0.8);
  const under = plain(giwa ? WOOD : look.trim, y, 0.8);
  if (box.fill > 0.86 && shape.holes.length === 0) {
    const [hw, hd] = [box.w / 2 + over, box.d / 2 + over];
    const at = (u: number, h: number, v: number): V3 => {
      const p = toWorld(box, u, v);
      return [p.x, y + h, p.z];
    };
    const ridge = kind === 'hipped' ? Math.max(0, hw - hd) : giwa ? hw * 0.82 : hw;
    const drop = giwa ? -0.1 : -0.12;
    const mid = giwa ? { v: hd * 0.5, h: rise * 0.38 } : { v: hd * 0.5, h: rise * 0.5 }; // 기와는 처마 쪽이 완만하다
    const u1 = (hw + ridge) / 2;
    for (const k of [1, -1]) {
      const q = (u: number, h: number, v: number): V3 => at(u * k, h, v * k);
      w.quad(q(-hw, drop, hd), q(hw, drop, hd), q(u1, mid.h, mid.v), q(-u1, mid.h, mid.v), s);
      w.quad(q(-u1, mid.h, mid.v), q(u1, mid.h, mid.v), q(ridge, rise, 0), q(-ridge, rise, 0), s);
      const end = kind === 'gabled' ? plain(look.wall, y) : s;
      w.quad(q(hw, drop, hd), q(hw, drop, -hd), q(u1, mid.h, -mid.v), q(u1, mid.h, mid.v), end);
      const [e0, e1, e2] = [q(u1, mid.h, mid.v), q(u1, mid.h, -mid.v), q(ridge, rise, 0)];
      w.quad(e0, e1, e2, e2, giwa ? plain(look.wall, y) : end);
    }
    w.quad(at(-hw, drop, -hd), at(hw, drop, -hd), at(hw, drop, hd), at(-hw, drop, hd), under);
    if (giwa) {
      const c = toWorld(box, 0, 0);
      w.box(c.x, y + rise - 0.1, c.z, ridge * 2 + 0.3, 0.4, 0.45, box.rotY, plain(0x24282c, y));
    }
    return;
  }
  const eave = offsetRing(shape.outer, over);
  const inner = insetRing(shape.outer, Math.min(2.2, box.d * 0.22)) ?? insetRing(shape.outer, 0.6);
  if (!inner || shape.holes.length > 0) {
    flatCap(w, shape.outer, shape.holes, y, s);
    return;
  }
  flatCap(w, eave, [], y - 0.1, under, true);
  skirt(w, eave, y - 0.1, inner, y + rise, s);
  flatCap(w, inner, [], y + rise, s);
}

export interface FlatRoof {
  shape: Shape;
  box: Box;
  y: number; // 옥상 바닥
  parapet: number;
  look: Look;
  use: Use;
  height: number; // m, 땅에서 잰 건물 높이
  seed: number;
  room?: number; // m, 옥상 위로 쓸 수 있는 높이
}

const COPING = 0.22; // m

export function flatRoof(w: MeshWriter, r: FlatRoof, level: BuildLevel, rng: Rng): void {
  const { shape, box, y, parapet, look } = r;
  const boxy = box.fill > 0.92 && shape.holes.length === 0 && Math.min(box.w, box.d) > 7;
  const uses = [ROOF.plant, ROOF.solar, ROOF.garden, ROOF.bare] as const;
  const a = rng.pick(uses);
  const b = rng.pick(uses);
  const split = (rng.next() - 0.5) * 0.3 * box.w;
  const floor =
    boxy && r.use !== 'shed'
      ? makeStyle(FACADE.roof, look.roof, {
          cellW: box.w,
          cellH: box.d,
          winW: a + 8 * b,
          winH: split,
          seed: r.seed,
          param: 0,
        })
      : plain(look.roof, 0, 0.92);
  const inner = parapet > 0 && level === 'near' ? insetRing(shape.outer, COPING) : null;
  if (!inner) {
    flatCap(w, shape.outer, shape.holes, y + parapet, floor, false, box);
    return;
  }
  const top = y + parapet;
  const wall = plain(scaleHex(look.wall, 0.9), y);
  flatCap(w, inner, shape.holes, y, floor, false, box);
  ringWalls(w, inner, y, top, wall, true);
  const cope = plain(scaleHex(look.wall, 1.2), y);
  for (let i = 0; i < inner.length; i++) {
    const j = (i + 1) % inner.length;
    const [p, q, m, n] = [shape.outer[i], shape.outer[j], inner[j], inner[i]] as [P2, P2, P2, P2];
    w.quad([p.x, top, p.z], [q.x, top, q.z], [m.x, top, m.z], [n.x, top, n.z], cope);
  }
  for (const h of shape.holes) ringWalls(w, h, y, y + 0.02, wall);
  roofProps(w, r, level, rng);
}

// 상자 네 귀가 모두 옥상 안에 드는 자리
export function spot(
  r: Pick<FlatRoof, 'shape' | 'box'>,
  w: number,
  d: number,
  rng: Rng,
): P2 | null {
  for (let i = 0; i < 6; i++) {
    const u = (rng.next() - 0.5) * Math.max(0, r.box.w - w - 1.2);
    const v = (rng.next() - 0.5) * Math.max(0, r.box.d - d - 1.2);
    const ok = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].every(([p, q]) => {
      const c = toWorld(
        r.box,
        u + (p as number) * (w / 2 + 0.4),
        v + (q as number) * (d / 2 + 0.4),
      );
      return inShape(r.shape, c.x, c.z);
    });
    if (ok) return toWorld(r.box, u, v);
  }
  return null;
}

const TANKS = [0x2c6f7a, 0x2a5a8c, 0x8a8f8c, 0xb0a070];

function roofProps(w: MeshWriter, r: FlatRoof, level: BuildLevel, rng: Rng): void {
  const { shape, box, y, look } = r;
  if (r.use === 'shed' || shape.area < 40) return;
  const room = r.room ?? Infinity;
  const big = shape.area > 500;
  const hw = big ? Math.min(12, box.w * 0.3) : 3.2;
  const hd = big ? Math.min(8, box.d * 0.35) : 2.8;
  const house = spot(r, hw, hd, rng); // 계단실이나 기계실
  if (house) {
    const h = Math.max(1, Math.min(big ? 4 : 2.5, room));
    const wall = { ...plain(scaleHex(look.wall, 0.85), y), layer: look.layer };
    w.box(house.x, y, house.z, hw, h, hd, box.rotY, wall);
    w.box(house.x, y + h, house.z, hw + 0.3, 0.15, hd + 0.3, box.rotY, plain(look.roof, y));
    if (r.height < 26 && rng.chance(0.55) && h + 1.65 < room)
      w.drum(house.x, y + h + 0.15, house.z, 0.8, 1.5, {
        ...plain(scaleHex(rng.pick(TANKS), 0.75), y, 0.6),
        layer: WALL.paintedRust,
      });
  }
  const n = Math.min(big ? 6 : 3, Math.floor(shape.area / 60));
  for (let i = 0; i < n; i++) {
    const p = spot(r, big ? 2.4 : 1, big ? 1.6 : 0.5, rng);
    if (!p || (house && Math.hypot(p.x - house.x, p.z - house.z) < hw * 0.7 + 1)) continue;
    // 60년 묵은 설비. 깨끗한 회색이면 낮에 흰 상자로 튄다
    const shade = 0.45 + 0.3 * rng.next();
    const rusty = rng.chance(0.4);
    if (!big && level === 'near') {
      const [nx, nz] = [Math.sin(box.rotY), Math.cos(box.rotY)];
      w.prop(rusty ? 'airconRusted' : 'aircon', p.x, y + 0.42, p.z, nx, nz, 1.1, shade); // 받침으로 선다
      continue;
    }
    const unit = {
      ...plain(scaleHex(0x8a8e8e, shade), y, 0.7),
      layer: rusty ? WALL.rust : WALL.metalPanel,
    };
    if (big) w.box(p.x, y, p.z, 2.4, 1.8, 1.6, box.rotY, unit);
    else w.box(p.x, y, p.z, 0.95, 0.9, 0.4, box.rotY, unit); // 실외기
  }
  if (r.height > 25 && rng.chance(0.5)) {
    const p = spot(r, 1, 1, rng);
    if (p)
      w.box(p.x, y, p.z, 0.18, Math.min(room, rng.range(4, 9)), 0.18, 0, plain(0x4a4e50, y, 0.5));
  }
}

export const ACCENTS = [
  NEON.neonCyan.hex,
  NEON.neonAmber.hex,
  NEON.neonMagenta.hex,
  NEON.neonWhite.hex,
];

// 2088년의 높은 건물: 들인 꼭대기 층과 빛나는 테두리. 옥상 바닥의 높이를 돌려준다
export function crown(
  w: MeshWriter,
  shape: Shape,
  y: number,
  height: number,
  wall: Style,
  rng: Rng,
): { shape: Shape; y: number } {
  const lit = glow(rng.pick(ACCENTS), 1.6);
  const kind = rng.next();
  const step = kind < 0.6 ? insetRing(shape.outer, Math.min(3, 1 + height * 0.02)) : null;
  if (kind < 0.8 && shape.holes.length === 0) {
    const rim = offsetRing(shape.outer, 0.12);
    ringWalls(w, rim, y - 0.7, y - 0.4, lit);
  }
  if (!step || shape.holes.length > 0) return { shape, y };
  const h = Math.min(12, height * 0.09);
  flatCap(w, shape.outer, [step], y, plain(0x3a3e40, y));
  ringWalls(w, step, y, y + h, wall);
  return { shape: { outer: step, holes: [], area: shape.area * 0.8 }, y: y + h };
}
