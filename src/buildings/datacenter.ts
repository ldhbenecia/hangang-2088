import { NEON } from '../core/palette';
import { UNIT_CYL8, UNIT_CYL12, type GeoBuilder } from './builder';
import { PROP } from './colors';
import { scaleHex, seeded01 } from './params';
import { band, glow, plain, rectOutline, toWorldP } from './shapes';
import type { Bld } from './bld';

const SUBSTATION_H = 10; // m, 이보다 낮은 서버 블록은 변전 설비로 그린다
const FAN_PITCH = 7; // m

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

// 옥상: 서버 블록은 냉각 팬 격자와 가끔 냉각탑, 벽을 따라 배관. 변전 설비는 변압기 줄
export function serverRoof(g: GeoBuilder, b: Bld): void {
  const { spec, rng } = b;
  const t = spec.tiers[0];
  if (!t) return;
  const P = (u: number, v: number): { x: number; z: number } => toWorldP(t.x, t.z, spec.rotY, u, v);
  if (spec.h < SUBSTATION_H) {
    const box = plain(PROP.transformer, 0.6);
    const n = Math.max(2, Math.floor(t.w / 6));
    for (let i = 0; i < n; i++) {
      const p = P(-t.w / 2 + (t.w * (i + 0.5)) / n, 0);
      g.box(p.x, t.y1, p.z, 2.6, 2.4, 3.4, spec.rotY, box);
      g.place(UNIT_CYL8, p.x, t.y1 + 2.4, p.z, 0.25, 1.4, 0.25, 0, plain(PROP.greyMetal, 0.5));
    }
    return;
  }
  const fan = plain(PROP.serverFan, 0.5);
  const nu = Math.min(6, Math.floor((t.w - 4) / FAN_PITCH));
  const nv = Math.min(4, Math.floor((t.d - 4) / FAN_PITCH));
  for (let i = 0; i < nu; i++) {
    for (let j = 0; j < nv; j++) {
      const p = P((i - (nu - 1) / 2) * FAN_PITCH, (j - (nv - 1) / 2) * FAN_PITCH);
      g.place(UNIT_CYL12, p.x, t.y1, p.z, 2.4, 1.2, 2.4, 0, fan);
    }
  }
  if (rng.chance(0.35)) {
    const tower = plain(scaleHex(PROP.serverRoof, 0.9), 0.8);
    for (const s of [-1, 1]) {
      const p = P(s * t.w * 0.3, t.d * 0.3);
      g.place(UNIT_CYL12, p.x, t.y1, p.z, 3.2, rng.range(6, 9), 3.2, 0, tower);
    }
  }
  const duct = plain(PROP.duct, 0.6);
  const side = rng.chance(0.5) ? 1 : -1;
  for (const y of [5, 7.5]) {
    const a = P(-t.w / 2, side * (t.d / 2 + 0.8));
    const c = P(t.w / 2, side * (t.d / 2 + 0.8));
    g.beam([a.x, t.y0 + y, a.z], [c.x, t.y0 + y, c.z], 1.1, 1.1, [0, 1, 0], duct);
  }
}
