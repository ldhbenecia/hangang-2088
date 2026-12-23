import { TEHERAN } from '../districts';
import { SKYLINE_PEAK } from '../constants';
import { footprintObb, obbBounds, pointSegmentDistance } from '../math';
import { HALF_Z, RIVER } from '../river';
import { CORE_HALF_X } from '../constants';
import { GridHash, segmentBounds } from '../spatial';
import { spline } from '../spline';
import type { BuildingSpec, SkyLane, Vec2 } from '../types';
import { MEGA } from './megaPlan';

export const SKY_LANE_CLEAR = 60; // m, 이 수평 거리 안 건물보다 높이 난다
export const SKY_LANE_MARGIN = 30; // m
const SKY_LANE_STEP = 10;

export function makeSkyLanes(buildings: readonly BuildingSpec[], hash: GridHash): SkyLane[] {
  const ring = (c: Vec2, r: number, n = 16): Vec2[] =>
    Array.from({ length: n }, (_, i) => {
      const a = (i / n) * Math.PI * 2;
      return { x: c.x + Math.cos(a) * r, z: c.z + Math.sin(a) * r };
    });
  const yeouido = MEGA.yeouido?.peak ?? { x: -1090, z: 200 };
  const [ta, tb] = TEHERAN;
  const tmid = { x: (ta.x + tb.x) / 2, z: (ta.z + tb.z) / 2 };
  const river = RIVER.samples.filter(
    (p, i) => i % 20 === 0 && Math.abs(p.x) < CORE_HALF_X - 60 && Math.abs(p.z) < HALF_Z - 60,
  );
  const defs: { id: string; points: Vec2[]; closed: boolean; floor: number }[] = [
    { id: 'sky-yongsan-ring', points: ring(SKYLINE_PEAK, 430), closed: true, floor: 140 },
    { id: 'sky-yeouido-ring', points: ring(yeouido, 320), closed: true, floor: 140 },
    { id: 'sky-gangnam-loop', points: ring(tmid, 330, 12), closed: true, floor: 120 },
    { id: 'sky-river', points: river, closed: false, floor: 110 },
  ];
  return defs.map((d) => {
    const samples = laneSamples(d.points, d.closed);
    let top = 0;
    const counted = new Set<number>();
    for (let i = 0; i < samples.length - 1; i++) {
      const a = samples[i] as Vec2;
      const b = samples[i + 1] as Vec2;
      for (const id of hash.query(segmentBounds(a, b, SKY_LANE_CLEAR + 60))) {
        if (counted.has(id)) continue;
        const bd = buildings[id] as BuildingSpec;
        const reach = SKY_LANE_CLEAR + Math.hypot(bd.w, bd.d) / 2;
        if (pointSegmentDistance(bd, a, b) > reach) continue;
        counted.add(id);
        top = Math.max(top, bd.baseY + bd.h + bd.spireH);
      }
    }
    const lo = Math.max(d.floor, Math.ceil(top + SKY_LANE_MARGIN));
    return { id: d.id, points: d.points, samples, closed: d.closed, altitude: [lo, lo + 60] };
  });
}

function laneSamples(points: readonly Vec2[], closed: boolean): Vec2[] {
  const curve = spline(
    points.map((p) => ({ x: p.x, y: 0, z: p.z })),
    closed,
  );
  return curve
    .spaced(Math.max(8, Math.ceil(curve.length / SKY_LANE_STEP)))
    .map((v) => ({ x: v.x, z: v.z }));
}

export function buildingHash(buildings: readonly BuildingSpec[]): GridHash {
  const h = new GridHash();
  buildings.forEach((b, id) => h.insert(id, obbBounds(footprintObb(b))));
  return h;
}
