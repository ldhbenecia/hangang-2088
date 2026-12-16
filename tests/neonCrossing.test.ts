import { describe, expect, it } from 'vitest';
import { LAYOUT, deckHeightAt, highwaySamples, surfaceHeight } from '../src/city/layout';
import { crossingHalf } from '../src/buildings/roads';
import {
  CROSSING_CLEAR_M,
  alignCrossStreets,
  alignWideCrossings,
  crossingOpenAt,
  crossingSchedule,
  crossingTable,
  platoonCrossings,
  roadCrossings,
} from '../src/neon/crossing';
import {
  bridgePaths,
  groundPaths,
  highwayPath,
  pathLoop,
  vehicleStreams,
  type Path,
  type Vehicle,
} from '../src/neon/lanes';
import { carPosition } from '../src/neon/vehicleLod';
import { TEHERAN } from '../src/city/districts';

const road = (length: number, hidden?: number): Path => ({
  id: 'road-1',
  points: [
    { x: 0, y: 0, z: 0 },
    { x: length, y: 0, z: 0 },
  ],
  length,
  closed: false,
  kind: 'ground',
  fade: 0,
  hidden,
});
const car = (u0: number, speed: number, dir: 1 | -1 = 1): Vehicle => ({
  path: 0,
  u0,
  speed,
  dir,
  lane: 0,
  lift: 0,
  seed: 1,
});

// 시간을 촘촘히 훑어 횡단보도 반경 안에 보이는 차가 있는지 직접 본다
function carNear(p: Path, cars: readonly Vehicle[], s: number, t: number): boolean {
  return cars.some((v) => {
    const u = ((((v.u0 + v.speed * t) % 1) + 1) % 1) * pathLoop(p);
    if (u > 1) return false;
    const x = carPosition(v, p, t).x;
    return Math.abs(x - s) < CROSSING_CLEAR_M;
  });
}

describe('crossing schedule', () => {
  it('opens only while no car is within the clearance, repeating every lap', () => {
    const p = road(500);
    const cars = [car(0.1, 0.02), car(0.6, 0.02), car(0.3, 0.02, -1)];
    const w = crossingSchedule(p, cars, 200);
    expect(w.period).toBeCloseTo(50);
    expect(w.open[1] - w.open[0]).toBeGreaterThan(5);
    for (let t = 0; t < 150; t += 0.05) {
      if (crossingOpenAt(w, t)) expect(carNear(p, cars, 200, t)).toBe(false);
    }
  });

  it('is always open on a road without cars or without a path', () => {
    expect(crossingSchedule(road(200), [], 50).period).toBe(0);
    expect(crossingOpenAt(crossingSchedule(road(200), [], 50), 12.3)).toBe(true);
    expect(crossingTable([], [])(42, 10).period).toBe(0);
  });

  it('counts the hidden run past the road end as empty time', () => {
    const p = road(60, 540);
    const cars = [car(0.05, 1 / 60)];
    const w = crossingSchedule(p, cars, 30);
    expect(w.period).toBeCloseTo(60);
    expect(w.open[1] - w.open[0]).toBeGreaterThan(50);
    for (let t = 0; t < 120; t += 0.05) {
      if (crossingOpenAt(w, t)) expect(carNear(p, cars, 30, t)).toBe(false);
    }
  });
});

describe('platoon gaps on the city roads', () => {
  const paths: Path[] = [
    ...groundPaths(LAYOUT.roads, (x, z) => surfaceHeight(x, z)),
    ...bridgePaths(LAYOUT.bridges, (x, z) => deckHeightAt(LAYOUT, x, z) ?? 0),
    ...LAYOUT.highways.map((h) => highwayPath(h.id, highwaySamples(h, 6), h.closed)),
  ];
  const raw = vehicleStreams(paths, LAYOUT.highways);
  const crossings = roadCrossings(LAYOUT.roads, paths, crossingHalf);
  const out = platoonCrossings(paths, raw, crossings);

  it('gives every crosswalk a gap long enough to walk across', () => {
    expect(crossings.length).toBeGreaterThan(1000);
    const byPath = new Map<number, Vehicle[]>();
    for (const v of out.vehicles) byPath.set(v.path, [...(byPath.get(v.path) ?? []), v]);
    for (const c of crossings) {
      const w = crossingSchedule(out.paths[c.path] as Path, byPath.get(c.path) ?? [], c.s);
      if (w.period > 0) expect(w.open[1] - w.open[0]).toBeGreaterThanOrEqual(c.need);
    }
  });

  it('keeps one speed per ground path, the visible speed, and leaves other paths alone', () => {
    const speeds = new Map<number, number>();
    out.vehicles.forEach((v, i) => {
      const p = out.paths[v.path] as Path;
      const r = raw[i] as Vehicle;
      if (p.kind !== 'ground') {
        expect(v).toBe(r);
        return;
      }
      const seen = speeds.get(v.path);
      if (seen === undefined) speeds.set(v.path, v.speed);
      else expect(v.speed).toBeCloseTo(seen, 12);
      const before = paths[v.path] as Path;
      expect(v.speed * p.length * pathLoop(p)).toBeCloseTo(r.speed * before.length, 6); // m/s
    });
    expect(out.paths.filter((p) => p.hidden).every((p) => p.kind === 'ground')).toBe(true);
  });

  const platooned = out.paths
    .map((p, i) => i)
    .filter((i) => out.vehicles.some((v, k) => v.path === i && v !== raw[k]));

  it('spaces cars in a platoon by speed and staggers them across lanes', () => {
    expect(platooned.length).toBeGreaterThan(20);
    for (const pi of platooned) {
      const p = out.paths[pi] as Path;
      const loopLen = p.length * pathLoop(p);
      const cars = out.vehicles.filter((v) => v.path === pi);
      const gapM = Math.max(14, (cars[0] as Vehicle).speed * loopLen * 2);
      const heads = new Map<string, number[]>();
      for (const v of cars) {
        const key = `${v.dir}:${v.lane}`;
        heads.set(key, [...(heads.get(key) ?? []), v.u0 * loopLen]);
      }
      for (const us of heads.values()) {
        const sorted = us.sort((a, b) => a - b);
        sorted.forEach((u, k) => {
          const next =
            k + 1 < sorted.length ? (sorted[k + 1] as number) : (sorted[0] as number) + loopLen;
          if (sorted.length > 1) expect(next - u).toBeGreaterThan(gapM * 0.99);
        });
      }
      if (p.lanes && p.lanes > 1) {
        const firsts = [...heads.entries()]
          .filter(([k]) => k.startsWith('1:'))
          .map(([, us]) => Math.min(...us));
        expect(new Set(firsts.map((u) => u.toFixed(1))).size).toBeGreaterThan(1);
      }
    }
  });

  it('lets the two directions of Teheran-ro pass each other on the visible road', () => {
    const [A, B] = TEHERAN;
    const off = (q: { x: number; z: number }): number =>
      Math.abs((B.x - A.x) * (q.z - A.z) - (B.z - A.z) * (q.x - A.x)) /
      Math.hypot(B.x - A.x, B.z - A.z);
    const ids = new Set(
      LAYOUT.roads
        .filter((r) => r.width >= 40 && off(r.a) < 5 && off(r.b) < 5)
        .map((r) => `road-${r.id}`),
    );
    const pi = out.paths.findIndex((p) => ids.has(p.id) && p.length > 300);
    const p = out.paths[pi] as Path;
    expect(platooned).toContain(pi);
    const cars = out.vehicles.filter((v) => v.path === pi);
    const period = 1 / (cars[0] as Vehicle).speed;
    const seen = (t: number, dir: 1 | -1): boolean =>
      cars.some((v) => v.dir === dir && (((v.u0 + t / period) % 1) + 1) % 1 < 1 / pathLoop(p));
    let both = 0;
    for (let i = 0; i < 200; i++)
      if (seen((i / 200) * period, 1) && seen((i / 200) * period, -1)) both++;
    expect(both).toBeGreaterThan(30);
  });

  const wide = alignWideCrossings(LAYOUT.roads, out.paths, out.vehicles);
  const aligned = alignCrossStreets(LAYOUT.roads, wide.paths, wide.vehicles, crossings);

  it('lets platoons of two boulevards take turns where they meet', () => {
    expect(wide.aligned.length).toBeGreaterThan(8);
    for (const [mi, Mi] of wide.aligned) {
      const [x, w] = [mi, Mi].map((i) =>
        LAYOUT.roads.find((r) => `road-${r.id}` === wide.paths[i]?.id),
      ) as [(typeof LAYOUT.roads)[number], (typeof LAYOUT.roads)[number]];
      const rx = w.b.x - w.a.x;
      const rz = w.b.z - w.a.z;
      const sx = x.b.x - x.a.x;
      const sz = x.b.z - x.a.z;
      const den = rx * sz - rz * sx;
      const t = ((x.a.x - w.a.x) * sz - (x.a.z - w.a.z) * sx) / den;
      const u = ((x.a.x - w.a.x) * rz - (x.a.z - w.a.z) * rx) / den;
      const X = wide.paths[mi] as Path;
      const W = wide.paths[Mi] as Path;
      const near = (p: Path, i: number, s: number, r: number, time: number): boolean =>
        wide.vehicles.some((v) => {
          if (v.path !== i) return false;
          const f = ((((v.u0 + time * v.speed) % 1) + 1) % 1) * pathLoop(p);
          return f <= 1 && Math.abs((v.dir > 0 ? f : 1 - f) * p.length - s) < r;
        });
      const lap = 1 / (wide.vehicles.find((v) => v.path === mi) as Vehicle).speed;
      for (let k = 0; k < lap * 4; k++) {
        const time = k / 4;
        const both =
          near(X, mi, u * X.length, w.width / 2 + 2.5, time) &&
          near(W, Mi, t * W.length, x.width / 2 + 2.5, time);
        expect(both, `${X.id} x ${W.id} at ${time}s`).toBe(false);
      }
    }
  });

  it('keeps every crosswalk gap after aligning cross streets to the boulevards', () => {
    const byPath = new Map<number, Vehicle[]>();
    for (const v of aligned.vehicles) byPath.set(v.path, [...(byPath.get(v.path) ?? []), v]);
    for (const c of crossings) {
      const w = crossingSchedule(aligned.paths[c.path] as Path, byPath.get(c.path) ?? [], c.s);
      if (w.period > 0) expect(w.open[1] - w.open[0]).toBeGreaterThanOrEqual(c.need);
    }
  });

  it('keeps cars on the aligned cross streets visible at least half the time', () => {
    const share = aligned.aligned.map(([xi]) => 1 / pathLoop(aligned.paths[xi] as Path));
    expect(share.length).toBeGreaterThan(40);
    expect(share.reduce((a, b) => a + b, 0) / share.length).toBeGreaterThan(0.5);
  });

  it('lets cross-street cars enter a boulevard only while its lanes are clear there', () => {
    const index = new Map(aligned.paths.map((p, i) => [p.id, i]));
    const at = (p: Path, v: Vehicle, t: number): number | null => {
      const f = ((((v.u0 + t * v.speed) % 1) + 1) % 1) * pathLoop(p);
      if (f > 1) return null;
      return (v.dir > 0 ? f : 1 - f) * p.length;
    };
    let checked = 0;
    for (const x of LAYOUT.roads) {
      const xi = index.get(`road-${x.id}`);
      if (xi === undefined) continue;
      const X = aligned.paths[xi] as Path;
      for (const w of LAYOUT.roads) {
        const wi = index.get(`road-${w.id}`);
        if (wi === undefined || !aligned.aligned.some(([a, b]) => a === xi && b === wi)) continue;
        const rx = w.b.x - w.a.x;
        const rz = w.b.z - w.a.z;
        const sx = x.b.x - x.a.x;
        const sz = x.b.z - x.a.z;
        const den = rx * sz - rz * sx;
        if (Math.abs(den) < 1e-9) continue;
        const t = ((x.a.x - w.a.x) * sz - (x.a.z - w.a.z) * sx) / den;
        const u = ((x.a.x - w.a.x) * rz - (x.a.z - w.a.z) * rx) / den;
        if (t < 0 || t > 1 || u < -0.02 || u > 1.02) continue;
        const W = aligned.paths[wi] as Path;
        const xs = Math.min(1, Math.max(0, u)) * X.length;
        const ws = t * W.length;
        const xc = aligned.vehicles.filter((v) => v.path === xi);
        const wc = aligned.vehicles.filter((v) => v.path === wi);
        const lap = 1 / (xc[0] as Vehicle).speed;
        for (let k = 0; k < lap * 4; k++) {
          const time = k / 4;
          const xIn = xc.some((v) => {
            const s = at(X, v, time);
            return s !== null && Math.abs(s - xs) < w.width / 2 + 2.5;
          });
          const wIn = wc.some((v) => {
            const s = at(W, v, time);
            return s !== null && Math.abs(s - ws) < x.width / 2 + 2.5;
          });
          expect(xIn && wIn, `road-${x.id} x road-${w.id} at ${time}s`).toBe(false);
        }
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(5);
  });
});
