import type { Tier } from '../city/types';
import type { Bld } from './bld';
import type { GeoBuilder } from './builder';
import { FACADE, seeded01 } from './params';
import { plain, style, type P2 } from './shapes';

// 옥상 바닥 쓰임. 셰이더(facadeGlsl roofPaint)와 가까운 소품(roofProps)이 같은 치수를 읽는다
export const ROOF = { bare: 0, solar: 1, garden: 2, port: 3, plant: 4, chiller: 5 } as const;
export const ROOF_EDGE = 1.6; // m, 가장자리 통로
export const UNIT_PITCH = 3.6; // m, 실외기 줄 간격
export const SOLAR_PITCH = 3.2; // m, 태양광 줄 간격

const FLAT = new Set([
  'setbackTower',
  'cylinderTower',
  'bracedTower',
  'cantileverTower',
  'twinTower',
  'officeSlab',
  'mediaSlab',
  'apartmentSlab',
  'sangga',
  'serverBlock',
  'showroomBox',
  'lowOffice',
  'gosiwon',
]);
const GREEN = [0x2c4a3a, 0x34503e, 0x28443a]; // 녹색 우레탄 방수
const MIX = [
  [ROOF.plant, ROOF.solar],
  [ROOF.garden, ROOF.plant],
  [ROOF.solar, ROOF.garden],
  [ROOF.plant, ROOF.port],
  [ROOF.solar, ROOF.solar],
  [ROOF.garden, ROOF.garden],
] as const;

interface RoofPlan {
  a: number; // 로컬 x가 split보다 작은 쪽
  b: number;
  split: number; // m
}

const isTop = (b: Bld, t: Tier): boolean =>
  t === b.spec.tiers[b.spec.tiers.length - 1] || t === b.spec.twin?.[b.spec.twin.length - 1];

export function roofPlan(b: Bld, t: Tier): RoofPlan | null {
  const { spec } = b;
  if (!FLAT.has(spec.archetype)) return null;
  const top = isTop(b, t);
  const p = seeded01(spec.seed + 611);
  const split = (seeded01(spec.seed + 613) - 0.5) * 0.3 * t.w;
  if (t.shape === 'cylinder') return { a: 0, b: 0, split };
  if (spec.archetype === 'serverBlock') {
    const q = seeded01(spec.blockId * 71 + 9); // 필지마다 같은 옥상
    const k = q < 0.6 ? ROOF.chiller : q < 0.8 ? ROOF.solar : ROOF.plant;
    return { a: k, b: k === ROOF.plant ? ROOF.solar : k, split: k === ROOF.plant ? split : t.w };
  }
  if (spec.archetype === 'apartmentSlab')
    return { a: ROOF.garden, b: p < 0.5 ? ROOF.garden : ROOF.bare, split };
  if (!top) return { a: ROOF.garden, b: p < 0.5 ? ROOF.garden : ROOF.bare, split };
  if (Math.min(t.w, t.d) < 9) return { a: ROOF.plant, b: ROOF.bare, split };
  const pick = MIX[Math.floor(p * MIX.length)] ?? MIX[0];
  const port = spec.h < 80 && Math.min(t.w / 2, t.d) > 11; // 더 높은 곳은 megaworks의 버티포트가 맡는다
  return { a: pick[0], b: pick[1] === ROOF.port && !port ? ROOF.solar : pick[1], split };
}

// 계단실과 기계실 상자(로컬 m). 멀리서는 셰이더가 그림자와 함께 칠한다
export const penthouse = (
  t: Tier,
  split: number,
): { x: number; z: number; w: number; d: number } => ({
  x: split,
  z: t.d * 0.18,
  w: t.w * 0.3,
  d: t.d * 0.32,
});

export function roofCap(g: GeoBuilder, b: Bld, t: Tier, pts: readonly P2[]): void {
  const plan = roofPlan(b, t);
  if (!plan) return g.cap(pts, t.y1, plain(b.roof, 0.92));
  const { spec } = b;
  const green = spec.archetype === 'sangga' && seeded01(spec.seed + 617) < 0.45;
  const hex = green ? (GREEN[spec.seed % 3] ?? b.roof) : b.roof;
  const s = style(FACADE.roof, hex, {
    cellW: t.w,
    cellH: t.d,
    winW: plan.a + 8 * plan.b,
    winH: plan.split,
    seed: b.seed01,
    param:
      plan.a > 0 && plan.split < t.w / 2 && spec.archetype !== 'apartmentSlab' && isTop(b, t)
        ? 1
        : 0,
    storefront: t.shape === 'cylinder',
  });
  g.roof(pts, t.y1, s, t.x, t.z, spec.rotY);
}
