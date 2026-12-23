import { ALL_SIDES, type Bld } from './bld';
import type { GeoBuilder } from './builder';
import { PROP } from './colors';
import { frontFrame, waterTank } from './lowRise';
import { FACADE, faceRole, finOffsets, scaleHex } from './params';
import { plain, style, toWorldP } from './shapes';

export const MAX_HALF_INT = 2048; // 동 번호는 half float 속성이라 2048 미만 정수만 정확

// 아파트의 난간, 동 번호, 옥탑. 첫 프레임 뒤에 lateDetail이 붙인다
export function apartment(g: GeoBuilder, b: Bld): void {
  const { spec, rng } = b;
  const t = spec.tiers[0];
  if (!t) return;
  const slab = plain(scaleHex(b.wall, 1.2), 0.8);
  const rail = plain(scaleHex(b.wall, 1.05), 0.8);
  for (const side of ALL_SIDES) {
    const role = faceRole(spec, side);
    const f = frontFrame(spec, t, side);
    const yaw = Math.atan2(f.out.x, f.out.z);
    if (role === 'south' || role === 'north') {
      const dep = role === 'south' ? 1.4 : 1.6;
      const railH = 1.1;
      const cx = f.mid.x + f.out.x * (dep / 2);
      const cz = f.mid.z + f.out.z * (dep / 2);
      for (let k = 1; k < spec.floors; k++) {
        const y = b.windowY + (k - 1) * spec.floorH;
        if (y > t.y1 - 1) break;
        g.box(cx, y - 0.15, cz, f.width, 0.15, dep, yaw, slab, true);
        const ex = f.mid.x + f.out.x * dep;
        const ez = f.mid.z + f.out.z * dep;
        const ax = ex - f.along.x * f.width * 0.5;
        const az = ez - f.along.z * f.width * 0.5;
        const bx = ex + f.along.x * f.width * 0.5;
        const bz = ez + f.along.z * f.width * 0.5;
        g.wall(ax, az, bx, bz, y, y + (role === 'south' ? railH * 0.85 : railH), 0, rail);
      }
      if (spec.groundFloorH > 4 && role === 'south') {
        for (const off of finOffsets(f.width, 6)) {
          const p = {
            x: f.mid.x + f.along.x * off - f.out.x * 0.6,
            z: f.mid.z + f.along.z * off - f.out.z * 0.6,
          };
          g.box(p.x, t.y0, p.z, 0.7, spec.groundFloorH, 0.7, yaw, slab);
        }
      }
    } else if (spec.tags.dong !== undefined && spec.tags.dong < MAX_HALF_INT) {
      const digits = String(spec.tags.dong).length;
      const gh = Math.min(6, (t.y1 - t.y0) * 0.12);
      const total = gh * 0.62 * digits;
      if (total > f.width - 2) continue;
      const y0 = t.y1 - gh - 3;
      const ax = f.mid.x - f.along.x * total * 0.5 + f.out.x * 0.05;
      const az = f.mid.z - f.along.z * total * 0.5 + f.out.z * 0.05;
      const bx = f.mid.x + f.along.x * total * 0.5 + f.out.x * 0.05;
      const bz = f.mid.z + f.along.z * total * 0.5 + f.out.z * 0.05;
      const s = style(FACADE.dong, b.wall, {
        windowY: y0,
        cellW: spec.tags.dong,
        cellH: digits,
        winW: gh,
      });
      g.wall(ax, az, bx, bz, y0, y0 + gh, 0, s);
    }
  }
  const longX = t.w >= t.d;
  const len = longX ? t.w : t.d;
  const houses = Math.max(1, Math.round(len / 30));
  for (let i = 0; i < houses; i++) {
    const off = (i - (houses - 1) / 2) * (len / houses);
    const p = toWorldP(t.x, t.z, spec.rotY, longX ? off : 0, longX ? 0 : off);
    g.box(
      p.x,
      t.y1,
      p.z,
      longX ? 6 : 8,
      rng.range(3, 4.5),
      longX ? 8 : 6,
      spec.rotY,
      plain(scaleHex(b.wall, 1.1)),
    );
  }
  const p = toWorldP(t.x, t.z, spec.rotY, longX ? len * 0.3 : 0, longX ? 0 : len * 0.3);
  waterTank(g, p.x, t.y1, p.z, 1.6, 2.4, PROP.tankGrey);
}
