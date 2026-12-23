import { NEON } from '../core/palette';
import { type GeoBuilder } from './builder';
import { seeded01 } from './params';
import { band, glow, rectOutline } from './shapes';
import type { Bld } from './bld';

export const SUBSTATION_H = 10; // m, 이보다 낮은 서버 블록은 변전 설비로 그린다

// 창 없는 벽의 가는 상태등 띠: 청록이 대부분, 가끔 주황(경고). 먼 LOD는 맨 위 한 줄만
export function serverBands(g: GeoBuilder, b: Bld, lv: 0 | 1 | 2): void {
  const { spec } = b;
  const t = spec.tiers[0];
  if (!t || spec.h < SUBSTATION_H) return;
  const o = rectOutline(t.x, t.z, t.w, t.d, spec.rotY);
  const warn = seeded01(spec.seed + 61) < 0.2;
  const top = glow(warn ? NEON.neonOrange.hex : NEON.neonTeal.hex, 1.4);
  band(g, o, t.y1 - 2.2, 0.25, 0.06, top);
  if (lv === 2) return;
  const low = glow(NEON.neonTeal.hex, 1.2);
  for (let y = t.y0 + 6; y < t.y1 - 6; y += 12) band(g, o, y, 0.18, 0.06, low);
}
