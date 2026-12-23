import type { Tier } from '../city/types';
import { ALL_SIDES, type Bld } from './bld';
import type { GeoBuilder, V3 } from './builder';
import { PROP } from './colors';
import { frontFrame, waterTank } from './lowRise';
import { OPPOSITE, scaleHex } from './params';
import { plain, toWorldP } from './shapes';

// 낡은 상가의 옥상과 벽 소품. 상가 전면처럼 첫 프레임 뒤에 붙는다
export function sanggaProps(g: GeoBuilder, b: Bld): void {
  const { spec, rng } = b;
  const t = spec.tiers[0];
  if (!t) return;
  const y = t.y1;
  const metal = plain(PROP.sanggaMetal, 0.5);
  if (rng.chance(0.65)) {
    const p = toWorldP(t.x, t.z, spec.rotY, rng.range(-0.25, 0.25) * t.w, -0.2 * t.d);
    g.box(p.x, y, p.z, 3.4, 2.8, 4.2, spec.rotY, plain(scaleHex(b.wall, 1.1)));
  }
  if (rng.chance(0.8)) {
    const p = toWorldP(t.x, t.z, spec.rotY, rng.range(-0.3, 0.3) * t.w, rng.range(-0.3, 0.1) * t.d);
    waterTank(g, p.x, y, p.z, rng.range(0.8, 1.2), rng.range(1.4, 2.2), rng.pick(PROP.tanks));
  }
  const n = rng.int(2, 5);
  for (let i = 0; i < n; i++) {
    const p = toWorldP(t.x, t.z, spec.rotY, rng.range(-0.4, 0.4) * t.w, rng.range(-0.4, 0.4) * t.d);
    g.box(p.x, y, p.z, 1.0, 0.8, 0.5, spec.rotY + (rng.chance(0.5) ? Math.PI / 2 : 0), metal);
  }
  const f = frontFrame(spec, t, spec.front);
  if (rng.chance(0.45)) {
    const w = f.width * rng.range(0.5, 0.8);
    const h = rng.range(3.5, 6);
    const inset = 1.2;
    const cx = f.mid.x - f.out.x * inset;
    const cz = f.mid.z - f.out.z * inset;
    const n3: V3 = [f.out.x, 0, f.out.z];
    const pa: V3 = [cx - f.along.x * w * 0.5, y, cz - f.along.z * w * 0.5];
    const pb: V3 = [cx + f.along.x * w * 0.5, y, cz + f.along.z * w * 0.5];
    for (const p of [pa, pb]) g.beam(p, [p[0], y + h, p[2]], 0.25, 0.25, n3, metal);
    for (const k of [0.35, 0.68, 1]) {
      g.beam([pa[0], y + h * k, pa[2]], [pb[0], y + h * k, pb[2]], 0.18, 0.18, n3, metal);
    }
    g.beam([pa[0], y + h * 0.35, pa[2]], [pb[0], y + h, pb[2]], 0.12, 0.12, n3, metal);
    g.beam([pb[0], y + h * 0.35, pb[2]], [pa[0], y + h, pa[2]], 0.12, 0.12, n3, metal);
  }
  const ac = plain(PROP.acUnit, 0.6);
  for (const side of ALL_SIDES) {
    if (side === spec.front) continue;
    const ff = frontFrame(spec, t, side);
    const floors = Math.max(1, spec.floors - 1);
    const count = Math.floor(floors * ff.width * 0.022 * rng.range(0.5, 1.5));
    for (let i = 0; i < count; i++) {
      const fl = rng.int(1, floors - 1);
      const yy = b.windowY + fl * spec.floorH + 0.3;
      if (yy + 0.6 > t.y1) continue;
      const a = rng.range(-0.42, 0.42) * ff.width;
      const x = ff.mid.x + ff.along.x * a + ff.out.x * 0.2;
      const z = ff.mid.z + ff.along.z * a + ff.out.z * 0.2;
      const yaw = Math.atan2(ff.out.x, ff.out.z);
      g.box(x, yy, z, 0.8, 0.6, 0.3, yaw, ac);
    }
    if (rng.chance(0.5)) {
      const a = (rng.chance(0.5) ? 0.46 : -0.46) * ff.width;
      const x = ff.mid.x + ff.along.x * a + ff.out.x * 0.15;
      const z = ff.mid.z + ff.along.z * a + ff.out.z * 0.15;
      g.beam(
        [x, t.y0, z],
        [x, t.y1, z],
        0.15,
        0.15,
        [ff.out.x, 0, ff.out.z],
        plain(PROP.greyMetal, 0.5),
      );
    }
  }
  if (spec.h < 35 && rng.chance(0.15)) fireEscape(g, b, t);
}

function fireEscape(g: GeoBuilder, b: Bld, t: Tier): void {
  const { spec } = b;
  const f = frontFrame(spec, t, OPPOSITE[spec.front]);
  const steel = plain(PROP.fireEscape, 0.5);
  const n3: V3 = [f.out.x, 0, f.out.z];
  const w = 3;
  const dep = 1.3;
  for (let k = 1; k < spec.floors; k++) {
    const y = b.windowY + (k - 1) * spec.floorH;
    if (y > t.y1 - 1) break;
    const cx = f.mid.x + f.out.x * (dep / 2);
    const cz = f.mid.z + f.out.z * (dep / 2);
    const yaw = Math.atan2(f.out.x, f.out.z);
    g.box(cx, y - 0.1, cz, w, 0.1, dep, yaw, steel, true);
    const dir = k % 2 ? 1 : -1;
    const ex = cx + f.out.x * 0.3;
    const ez = cz + f.out.z * 0.3;
    g.beam(
      [ex - f.along.x * dir * w * 0.45, y, ez - f.along.z * dir * w * 0.45],
      [ex + f.along.x * dir * w * 0.45, y + spec.floorH, ez + f.along.z * dir * w * 0.45],
      0.7,
      0.12,
      n3,
      steel,
    );
    g.beam(
      [cx + f.out.x * dep * 0.5, y + 1, cz + f.out.z * dep * 0.5],
      [
        cx + f.out.x * dep * 0.5 + f.along.x * w * 0.5,
        y + 1,
        cz + f.out.z * dep * 0.5 + f.along.z * w * 0.5,
      ],
      0.06,
      0.06,
      n3,
      steel,
    );
  }
}
