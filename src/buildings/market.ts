import { NEON } from '../core/palette';
import type { GeoBuilder } from './builder';
import { scaleHex } from './params';
import { face, frame } from './seoul';
import { band, glow, plain, rectOutline } from './shapes';
import type { Bld } from './bld';

const RIDGES = 3; // 긴 변을 따라 나란한 박공 셋: 넓은 시장 지붕

// 수산시장: 짧은 변을 셋으로 나눈 박공 지붕과 처마 밑 밤샘 불빛 줄
export function marketRoof(g: GeoBuilder, b: Bld, lv: 0 | 1 | 2): void {
  const { spec } = b;
  const t = spec.tiers[0];
  if (!t) return;
  const longX = t.w >= t.d;
  const along = (longX ? t.w : t.d) / 2;
  const span = longX ? t.d : t.w;
  const strip = span / RIDGES;
  const rise = strip * 0.22;
  const roof = plain(scaleHex(b.roof, 1.25), 0.6);
  const P = frame(t.x, t.z, spec.rotY);
  // (a, c): 긴 축 좌표, 짧은 축 좌표 → 로컬 (x, z)
  const L = (a: number, y: number, c: number) => (longX ? P(a, y, c) : P(c, y, a));
  for (let i = 0; i < RIDGES; i++) {
    const c0 = -span / 2 + strip * i;
    const c1 = c0 + strip;
    const cm = (c0 + c1) / 2;
    const y = t.y1;
    const inside = L(0, y - 1, cm); // 면이 이 점 반대쪽(바깥)을 보게 face가 뒤집는다
    for (const c of [c0, c1]) {
      face(
        g,
        [L(-along, y, c), L(along, y, c), L(along, y + rise, cm), L(-along, y + rise, cm)],
        roof,
        inside,
      );
    }
    for (const a of [-along, along]) {
      face(g, [L(a, y, c0), L(a, y, c1), L(a, y + rise, cm)], roof, L(0, y, cm));
    }
  }
  if (lv === 2) return;
  const o = rectOutline(t.x, t.z, t.w, t.d, spec.rotY);
  band(g, o, t.y1 - 0.9, 0.35, 0.25, glow(NEON.windowWarm.hex, 1.6));
  band(g, o, t.y0 + 4.2, 0.25, 0.4, glow(NEON.neonTeal.hex, 1.3));
}
