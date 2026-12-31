import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { decodeTile, PointKind, RoadFlag, RoadKind, TILE_SIZE, UNIT } from '../src/world/format';
import { parsePlan } from '../src/world/future/plan';
import { OPEN_VIEWS } from '../src/world/future/places';
import { pillarsOf } from '../src/world/future/posts';
import { segmentDistance } from '../src/world/future/siting';

const DIR = 'public/world/v0';
const plan = parsePlan(JSON.parse(readFileSync(`${DIR}/plan.json`, 'utf8')));
const tiles = await Promise.all(
  readdirSync(`${DIR}/tiles`)
    .filter((f) => /^-?\d+_-?\d+.*\.bin$/.test(f))
    .map((f) => decodeTile(new Uint8Array(readFileSync(`${DIR}/tiles/${f}`)))),
);
const pillars = pillarsOf(plan);

// 기둥에서 가까운 차로와 횡단보도까지의 여유(m). 음수면 그 안이다
const gaps = (test: 'road' | 'zebra'): number[] =>
  pillars.map((p) => {
    let best = Infinity;
    for (const t of tiles) {
      const [ox, oz] = [t.tx * TILE_SIZE, t.tz * TILE_SIZE];
      if (p.x < ox - 40 || p.x > ox + 552 || p.z < oz - 40 || p.z > oz + 552) continue;
      if (test === 'zebra')
        for (let i = 0; i < t.points.count; i++) {
          if (t.points.kind[i] !== PointKind.crossing) continue;
          const [x, z] = [t.points.x[i] as number, t.points.z[i] as number];
          best = Math.min(best, Math.hypot(ox + x * UNIT - p.x, oz + z * UNIT - p.z));
        }
      const { roads: R, roadVertices: V } = t;
      for (let i = 0; i < R.count; i++) {
        const flags = R.flags[i] as number;
        const zebra = (flags & RoadFlag.crossing) !== 0;
        if (flags & (RoadFlag.bridge | RoadFlag.tunnel) || zebra !== (test === 'zebra')) continue;
        if (!zebra && (R.kind[i] as number) > RoadKind.busway) continue;
        const half = (R.width[i] as number) / 8;
        const wide = !zebra && !(flags & RoadFlag.oneway) && half >= 7;
        for (let v = R.vertices[i] as number; v + 1 < (R.vertices[i + 1] as number); v++) {
          const at = (k: number) => ({
            x: ox + (V.x[k] as number) * UNIT,
            z: oz + (V.z[k] as number) * UNIT,
          });
          const d = segmentDistance(p, at(v), at(v + 1));
          if (wide && d < 0.8) continue; // 왕복 길의 중심선
          best = Math.min(best, zebra ? d : d - half);
        }
      }
    }
    return best;
  });

it('기둥은 찻길 한가운데나 횡단보도에 서지 않는다', () => {
  expect(tiles.length).toBeGreaterThan(50);
  expect(pillars.length).toBeGreaterThan(200);
  const [road, zebra] = [gaps('road'), gaps('zebra')];
  expect(road.every(Number.isFinite)).toBe(true);
  const bad = pillars
    .map((p, i) => ({ ...p, road: road[i] as number, zebra: zebra[i] as number }))
    .filter((p) => p.road < -0.7 || p.zebra < 4);
  expect(bad).toEqual([]);
});

it('역마다 승강기가 있고 튜브의 기둥은 너무 뜸하지 않다', () => {
  const bare = plan.stations.filter((s) => s.lifts.length === 0).map((s) => s.name);
  expect(bare).toEqual([]);
  for (const t of plan.tubes) expect(t.posts.length / 3).toBeGreaterThan(t.pts.length / 3 / 5);
});

it('광화문 앞은 기둥 없이 비워 둔다', () => {
  for (const v of OPEN_VIEWS)
    for (const p of pillars.filter((q) => q.kind === 'tube'))
      expect(Math.hypot(p.x - v.x, p.z - v.z)).toBeGreaterThan(v.r - 1);
});
