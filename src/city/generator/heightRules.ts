import type { Rng } from '../../core/random';
import { MEGA_MIN_H } from '../constants';
import { clamp, obbOverlap, toWorld, type Obb } from '../math';
import { TALL_GROUND, TALL_H, terrainHeight } from '../river';
import type { DistrictZone } from '../types';
import { type Draft, slenderCap } from './drafts';

const RATIO_KINDS = new Set<DistrictZone['kind']>([
  'core',
  'megacore',
  'corridor',
  'midtown',
  'sangga',
  'nightlife',
]);
const MIN_STOREY = 4.2;
export const NEIGHBOUR_GAP = 4; // m, 이보다 가까운 발자국끼리 높이가 10 % 넘게 달라야 한다

export function draftObb(d: Draft): Obb {
  const off = toWorld(d.ox, d.oz, d.lot.obb.rotY);
  return {
    x: d.lot.obb.x + off.x,
    z: d.lot.obb.z + off.z,
    hw: d.w / 2,
    hd: d.d / 2,
    rotY: d.lot.obb.rotY + d.jitter,
  };
}

export function tooSimilar(a: number, b: number): boolean {
  return Math.abs(a - b) <= 0.1 * Math.max(a, b);
}

// ART_DIRECTION 2.2: 블록 안 최고/최저 ≥ 3, 이웃끼리 ±10 % 이상 차이. 메가타워 높이는 고정
export function applyBlockHeightRules(drafts: Draft[], rngFor: (zoneId: string) => Rng): void {
  const byBlock = new Map<number, Draft[]>();
  for (const d of drafts) {
    if (!RATIO_KINDS.has(d.lot.zone.kind) || d.lot.landmark) continue;
    const list = byBlock.get(d.lot.blockId);
    if (list) list.push(d);
    else byBlock.set(d.lot.blockId, [d]);
  }
  for (const list of byBlock.values()) {
    const rng = rngFor((list[0] as Draft).lot.zone.id);
    const capOf = (d: Draft): number =>
      d.mega || d.corp
        ? Infinity
        : Math.min(
            d.lot.zone.heights.tallMax,
            MEGA_MIN_H - 1,
            slenderCap(d.w, d.d),
            terrainHeight(d.lot.obb.x, d.lot.obb.z) > TALL_GROUND ? TALL_H : Infinity,
          );
    for (const d of list) d.h = Math.min(d.h, capOf(d));
    if (list.length < 2) continue;

    const top = list.reduce((x, y) => (y.h > x.h ? y : x));
    const low = list.filter((d) => !d.mega && !d.corp && d !== top);
    if (low.length === 0) continue;
    // 1층 상가(4.2 m)가 바닥이라 최고층은 12.6 m 이상
    if (top.h < 3 * MIN_STOREY) top.h = Math.min(3 * MIN_STOREY + 1.5, capOf(top));
    const lowest = low.reduce((x, y) => (y.h < x.h ? y : x));
    if (top.h / lowest.h < 3) {
      lowest.h = Math.max(MIN_STOREY, (top.h / 3) * rng.range(0.6, 0.95));
      if (lowest.archetype !== 'sangga' && lowest.h < 30) lowest.archetype = 'officeSlab';
    }

    const nbrs = list.map((a) =>
      list.filter((b) => b !== a && obbOverlap(draftObb(a), draftObb(b), NEIGHBOUR_GAP)),
    );
    for (let pass = 0; pass < 6; pass++) {
      let changed = false;
      for (let i = 0; i < list.length; i++) {
        const d = list[i] as Draft;
        if (d.mega || d.corp || d === top) continue;
        const around = nbrs[i] as Draft[];
        if (!around.some((n) => tooSimilar(n.h, d.h))) continue;
        const lo = MIN_STOREY;
        const hi = d === lowest ? top.h / 3 : Math.min(capOf(d), top.h);
        for (let k = 0; k < 32; k++) {
          const h = k < 16 ? clamp(d.h * rng.range(0.55, 1.5), lo, hi) : rng.range(lo, hi);
          if (!around.some((n) => tooSimilar(n.h, h))) {
            d.h = h;
            changed = true;
            break;
          }
        }
      }
      if (!changed) break;
    }
  }
}
