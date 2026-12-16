import { describe, expect, it } from 'vitest';
import {
  LAYOUT,
  deckHeightAt,
  districtAt,
  highwaySamples,
  surfaceHeight,
} from '../src/city/layout';
import { crossingHalf } from '../src/buildings/roads';
import { crossingTable, platoonCrossings, roadCrossings } from '../src/neon/crossing';
import {
  bridgePaths,
  groundPaths,
  highwayPath,
  pathLoop,
  vehicleStreams,
  type Path,
  type Vehicle,
} from '../src/neon/lanes';
import { PED_MAX, pedestrianGeometry } from '../src/neon/pedestrians';
import { carPosition } from '../src/neon/vehicleLod';
import {
  CROSS_MAX_MS,
  WAIT,
  WALK,
  WalkerIndex,
  crossingAt,
  crossingPlan,
  crowdAt,
  planWalkers,
} from '../src/neon/walkers';

describe('보행자', () => {
  const walkers = planWalkers(LAYOUT);

  it('같은 layout은 같은 보행자를 내고 인도 왕복과 횡단보도 끝 대기 무리가 모두 있다', () => {
    expect(planWalkers(LAYOUT)).toEqual(walkers);
    expect(walkers.some((w) => w.kind === WALK)).toBe(true);
    expect(walkers.some((w) => w.kind === WAIT)).toBe(true);
  });

  it('번화가가 주거지보다 촘촘하다', () => {
    const at = (w: (typeof walkers)[number]): string => districtAt(w.a[0], w.a[2]);
    const sangga = walkers.filter((w) => at(w) === 'sangga').length;
    const hillside = walkers.filter((w) => at(w) === 'hillside').length;
    expect(sangga).toBeGreaterThan(hillside * 3);
  });

  it('저녁이 가장 붐비고 새벽이 가장 한산하다', () => {
    expect(crowdAt(20 / 24)).toBeCloseTo(1);
    expect(crowdAt(3 / 24)).toBeLessThan(crowdAt(12 / 24));
    for (let t = 0; t < 1; t += 0.01) {
      expect(crowdAt(t)).toBeGreaterThan(0);
      expect(crowdAt(t)).toBeLessThanOrEqual(1);
    }
  });

  it('한 장면에 최대 PED_MAX명, 한 명은 20삼각형이라 2만 삼각형 안쪽이다', () => {
    expect(pedestrianGeometry().getAttribute('position').count / 3).toBe(20);
    expect(PED_MAX * 20).toBeLessThanOrEqual(20000);
    const index = new WalkerIndex(walkers);
    const w = walkers.find((q) => districtAt(q.a[0], q.a[2]) === 'sangga');
    if (!w) throw new Error('상가 보행자 없음');
    const near = index.near(w.a[0], w.a[2], 170, PED_MAX);
    expect(near.length).toBeGreaterThan(0);
    expect(near.length).toBeLessThanOrEqual(PED_MAX);
  });

  it('보행자는 어느 차로(골목 포함)에도 들어가지 않는다', () => {
    const roads = LAYOUT.roads.filter((r) => r.kind !== 'stair');
    const gap = (
      x: number,
      z: number,
      a: { x: number; z: number },
      b: { x: number; z: number },
    ): number => {
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const t = Math.max(
        0,
        Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)),
      );
      return Math.hypot(x - a.x - dx * t, z - a.z - dz * t);
    };
    const bad: string[] = [];
    for (const w of walkers.filter((_, i) => i % 25 === 0)) {
      const near = roads.filter(
        (r) => Math.min(Math.abs(w.a[0] - r.a.x), Math.abs(w.a[0] - r.b.x)) < 300,
      );
      const n = w.kind === WAIT ? 0 : Math.ceil(Math.hypot(w.b[0] - w.a[0], w.b[2] - w.a[2]) / 2);
      for (let k = 0; k <= n; k++) {
        const t = n ? k / n : 0;
        const x = w.a[0] + (w.b[0] - w.a[0]) * t;
        const z = w.a[2] + (w.b[2] - w.a[2]) * t;
        for (const r of near)
          if (gap(x, z, r.a, r.b) < r.width / 2) bad.push(`${x.toFixed(0)},${z.toFixed(0)}`);
      }
    }
    expect(bad).toEqual([]);
  });
});

describe('보행자 횡단', () => {
  const paths: Path[] = [
    ...groundPaths(LAYOUT.roads, (x, z) => surfaceHeight(x, z)),
    ...bridgePaths(LAYOUT.bridges, (x, z) => deckHeightAt(LAYOUT, x, z) ?? 0),
    ...LAYOUT.highways.map((h) => highwayPath(h.id, highwaySamples(h, 6), h.closed)),
  ];
  const streams = platoonCrossings(
    paths,
    vehicleStreams(paths, LAYOUT.highways),
    roadCrossings(LAYOUT.roads, paths, crossingHalf),
  );
  const table = crossingTable(streams.paths, streams.vehicles);
  const walkers = planWalkers(LAYOUT);
  const waits = walkers.filter((w) => w.kind === WAIT);
  const plans = waits.map((w) => crossingPlan(w, table(w.road, w.s), w.delay / 6.28));
  const roads = new Map(LAYOUT.roads.map((r) => [r.id, r]));

  it('대기 보행자 대부분이 건너고, 걷지 않는 보행자는 그대로 선다', () => {
    const crossing = plans.filter((p) => p.period > 0).length;
    expect(crossing / waits.length).toBeGreaterThan(0.8);
    for (const p of plans) expect(p.speed).toBeLessThanOrEqual(CROSS_MAX_MS);
    const walk = walkers.find((w) => w.kind === WALK);
    if (!walk) throw new Error('인도 보행자 없음');
    expect(crossingPlan(walk, { period: 30, open: [0, 20] }, 0.5).period).toBe(0);
  });

  it('주기마다 한 번 건너고 다음 주기에 되돌아온다', () => {
    const w = waits[0];
    if (!w) throw new Error('대기 보행자 없음');
    const plan = { period: 40, t0: 5, start: 2, speed: 1 };
    const len = Math.hypot(w.b[0] - w.a[0], w.b[2] - w.a[2]);
    expect(crossingAt(w, plan, 6)).toBe(0);
    expect(crossingAt(w, plan, 7 + len)).toBeCloseTo(1);
    expect(crossingAt(w, plan, 44)).toBeCloseTo(1);
    expect(crossingAt(w, plan, 47 + len)).toBeCloseTo(0);
  });

  it('차도 위에 있는 동안 그 도로의 차와 겹치지 않는다', () => {
    const index = new Map(streams.paths.map((p, i) => [p.id, i]));
    const byPath = new Map<number, Vehicle[]>();
    for (const v of streams.vehicles) {
      const g = byPath.get(v.path);
      if (g) g.push(v);
      else byPath.set(v.path, [v]);
    }
    let checked = 0;
    waits.forEach((w, i) => {
      const plan = plans[i];
      const r = roads.get(w.road);
      const pi = index.get(`road-${w.road}`);
      if (!plan || plan.period <= 0 || !r || pi === undefined || i % 7 !== 0) return;
      const path = streams.paths[pi] as Path;
      const cars = byPath.get(pi) ?? [];
      const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
      const dx = (r.b.x - r.a.x) / len;
      const dz = (r.b.z - r.a.z) / len;
      for (let t = 0; t < plan.period * 2; t += 0.25) {
        const q = crossingAt(w, plan, t);
        const x = w.a[0] + (w.b[0] - w.a[0]) * q;
        const z = w.a[2] + (w.b[2] - w.a[2]) * q;
        const lateral = Math.abs((x - r.a.x) * -dz + (z - r.a.z) * dx);
        if (lateral > r.width / 2) continue;
        const along = (x - r.a.x) * dx + (z - r.a.z) * dz;
        for (const v of cars) {
          const u = (v.u0 + v.speed * t) % 1;
          if (u * pathLoop(path) > 1) continue; // 끝 뒤에 숨은 구간
          const c = carPosition(v, path, t);
          const s = (c.x - r.a.x) * dx + (c.z - r.a.z) * dz;
          expect(Math.abs(s - along)).toBeGreaterThan(5.5);
        }
        checked++;
      }
    });
    expect(checked).toBeGreaterThan(500);
  });
});
