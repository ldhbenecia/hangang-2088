import type { Side } from '../city/types';
import { ALL_SIDES, type Bld } from './bld';
import type { GeoBuilder, V3 } from './builder';
import { PROP } from './colors';
import { frontFrame, waterTank } from './lowRise';
import { roofKit } from './roofProps';
import { plain } from './shapes';
import { wallKit } from './wallProps';

// 낡은 상가의 옥상과 골목 쪽 벽. 상가 전면처럼 첫 프레임 뒤에 붙는다
export function sanggaProps(
  g: GeoBuilder,
  b: Bld,
  isOpen: (side: Side) => boolean,
  hasSigns: (side: Side) => boolean,
): void {
  const { spec, rng } = b;
  const t = spec.tiers[0];
  if (!t) return;
  const y = t.y1;
  const metal = plain(PROP.sanggaMetal, 0.5);
  const roof = roofKit(g, b, t);
  if (roof && rng.chance(0.8))
    waterTank(
      g,
      roof.x,
      roof.y,
      roof.z,
      rng.range(0.7, 1),
      rng.range(1.2, 1.8),
      rng.pick(PROP.tanks),
    ); // 옥탑 위 물탱크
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
    for (const k of [0.35, 1]) {
      g.beam([pa[0], y + h * k, pa[2]], [pb[0], y + h * k, pb[2]], 0.18, 0.18, n3, metal);
    }
    g.beam([pa[0], y + h * 0.35, pa[2]], [pb[0], y + h, pb[2]], 0.12, 0.12, n3, metal);
    g.beam([pb[0], y + h * 0.35, pb[2]], [pa[0], y + h, pa[2]], 0.12, 0.12, n3, metal);
  }
  const back = ALL_SIDES.filter((side) => side !== spec.front && isOpen(side));
  const bare = back.filter((side) => !hasSigns(side));
  const main = bare[spec.seed % Math.max(1, bare.length)];
  back.forEach((side, i) => wallKit(g, b, t, side, i, side === main));
}
