import { describe, expect, it } from 'vitest';
import { LAYOUT, deckHeightAt, highwaySamples, surfaceHeight } from '../src/city/layout';
import type { Road } from '../src/city/types';
import {
  bridgePaths,
  groundPaths,
  highwayPath,
  pathLoop,
  vehicleStreams,
  type Path,
  type Vehicle,
} from '../src/neon/lanes';
import {
  CYCLE_S,
  crossingWindows,
  planTraffic,
  signalGreen,
  ZONE_PAD_M,
  type Junction,
} from '../src/neon/signals';
import { carModel, CAR_MODELS } from '../src/neon/vehicleModels';
import { signalHeads } from '../src/neon/trafficLights';
import { carPosition, schedU } from '../src/neon/vehicleLod';
import { WAIT, crossingAt, crossingPlan, planWalkers } from '../src/neon/walkers';

const paths: Path[] = [
  ...groundPaths(LAYOUT.roads, (x, z) => surfaceHeight(x, z)),
  ...bridgePaths(LAYOUT.bridges, (x, z) => deckHeightAt(LAYOUT, x, z) ?? 0),
  ...LAYOUT.highways.map((h) => highwayPath(h.id, highwaySamples(h, 6), h.closed)),
];
const streams = vehicleStreams(paths, LAYOUT.highways);
const plan = planTraffic(LAYOUT.roads, paths, streams);
const index = new Map(paths.map((p, i) => [p.id, i]));
const roads = new Map(LAYOUT.roads.map((r) => [r.id, r]));
const lenOf = (r: Road): number => Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
const carLen = (v: Vehicle): number => CAR_MODELS[carModel(v.seed)]?.hulls[0]?.len ?? 0;

const SIM_S = 600;
const STEP_S = 0.25;
const STEPS = SIM_S / STEP_S;

// 경로마다 보이는 차의 경로 위 거리(m)를 시각마다 미리 계산한다. 숨은 차는 NaN
const sim = new Map<number, { cars: Vehicle[]; s: Float32Array }>();
for (const v of plan.vehicles) {
  if (!v.sched) continue;
  const g = sim.get(v.path);
  if (g) g.cars.push(v);
  else sim.set(v.path, { cars: [v], s: new Float32Array(0) });
}
for (const [pi, g] of sim) {
  const L = (paths[pi] as Path).length;
  g.s = new Float32Array(g.cars.length * STEPS);
  g.cars.forEach((v, k) => {
    for (let i = 0; i < STEPS; i++) {
      const u = schedU(plan.sched, v.sched as NonNullable<Vehicle['sched']>, i * STEP_S);
      g.s[k * STEPS + i] = u < 0 || u > 1 ? NaN : (v.dir > 0 ? u : 1 - u) * L;
    }
  });
}

describe('신호 교차로', () => {
  it('같은 입력은 같은 신호와 궤적을 낸다', () => {
    const again = planTraffic(LAYOUT.roads, paths, streams);
    expect(again.junctions).toEqual(plan.junctions);
    expect(again.sched).toEqual(plan.sched);
    expect(again.vehicles.length).toBe(plan.vehicles.length);
  });

  it('교차하는 두 길은 다른 단계이고 단계의 초록은 한 주기 안에서 겹치지 않는다', () => {
    expect(plan.junctions.length).toBeGreaterThan(500);
    for (const J of plan.junctions) {
      expect(new Set(J.phase).size).toBeGreaterThan(1);
      const last = J.green[J.green.length - 1] as readonly [number, number];
      expect(last[1]).toBeLessThanOrEqual(CYCLE_S);
      J.green.forEach(([g0, g1], i) => {
        expect(g1).toBeGreaterThanOrEqual(g0);
        const next = J.green[i + 1];
        if (next) expect(next[0]).toBeGreaterThan(g1);
      });
      for (let t = 0; t < CYCLE_S; t += 0.5)
        expect(J.green.filter((_, c) => signalGreen(J, c, J.offset + t)).length).toBeLessThan(2);
    }
  });

  it('지상 차가 신호에 서고 대부분의 지상 길에 차가 다닌다', () => {
    const ground = paths.filter((p) => p.kind === 'ground').length;
    expect(sim.size).toBeGreaterThan(ground * 0.95);
    let stopped = 0;
    for (const g of sim.values())
      for (let k = 0; k < g.cars.length; k++)
        for (let i = 1; i < STEPS; i++) {
          const a = g.s[k * STEPS + i - 1] as number;
          const b = g.s[k * STEPS + i] as number;
          if (Math.abs(a - b) < 1e-3) stopped++;
        }
    expect(stopped).toBeGreaterThan(STEPS * 50);
  });

  it('600 s 동안 지상 교차로마다 두 길의 차가 함께 교차로에 있는 시간이 0.5% 이하', () => {
    let checked = 0;
    let worst = 0;
    const live = [...roads.values()].filter((r) => sim.has(index.get(`road-${r.id}`) ?? -1));
    for (let i = 0; i < live.length; i++)
      for (let k = i + 1; k < live.length; k++) {
        const r = live[i] as Road;
        const o = live[k] as Road;
        const rx = r.b.x - r.a.x;
        const rz = r.b.z - r.a.z;
        const sx = o.b.x - o.a.x;
        const sz = o.b.z - o.a.z;
        const den = rx * sz - rz * sx;
        if (Math.abs(den) < 1e-9) continue;
        const t = ((o.a.x - r.a.x) * sz - (o.a.z - r.a.z) * sx) / den;
        const u = ((o.a.x - r.a.x) * rz - (o.a.z - r.a.z) * rx) / den;
        if (t < -0.02 || t > 1.02 || u < -0.02 || u > 1.02) continue;
        const sin = Math.abs(den) / (lenOf(r) * lenOf(o));
        const gr = sim.get(index.get(`road-${r.id}`) as number);
        const go = sim.get(index.get(`road-${o.id}`) as number);
        if (!gr || !go) continue;
        const inBox = (g: typeof gr, s: number, half: number, step: number): boolean =>
          g.cars.some((v, c) => {
            const x = g.s[c * STEPS + step] as number;
            return Math.abs(x - s) < half / sin + carLen(v) / 2;
          });
        let both = 0;
        for (let step = 0; step < STEPS; step++)
          if (
            inBox(gr, t * lenOf(r), o.width / 2, step) &&
            inBox(go, u * lenOf(o), r.width / 2, step)
          )
            both++;
        worst = Math.max(worst, both / STEPS);
        checked++;
      }
    expect(checked).toBeGreaterThan(1000);
    expect(worst).toBeLessThanOrEqual(0.005);
  });

  it('같은 차로의 앞뒤 차는 겹치지 않는다', () => {
    for (const g of sim.values()) {
      const lanes = new Map<string, number[]>();
      g.cars.forEach((v, k) => {
        const key = `${v.dir}:${v.lane}`;
        lanes.set(key, [...(lanes.get(key) ?? []), k]);
      });
      for (let step = 0; step < STEPS; step += 2)
        for (const ks of lanes.values()) {
          const seen = ks
            .map((k) => ({ s: g.s[k * STEPS + step] as number, len: carLen(g.cars[k] as Vehicle) }))
            .filter((q) => !Number.isNaN(q.s))
            .sort((a, b) => a.s - b.s);
          for (let i = 1; i < seen.length; i++) {
            const a = seen[i - 1] as { s: number; len: number };
            const b = seen[i] as { s: number; len: number };
            expect(b.s - a.s).toBeGreaterThan((a.len + b.len) / 2);
          }
        }
    }
  });

  it('고가와 대교의 같은 차로 차는 앞차와 겹치지 않는다', () => {
    const lanes = new Map<string, Vehicle[]>();
    for (const v of plan.vehicles) {
      const p = paths[v.path] as Path;
      if (p.kind !== 'bridge' && p.kind !== 'highway') continue;
      const key = `${v.path}:${v.dir}:${v.lane}`;
      lanes.set(key, [...(lanes.get(key) ?? []), v]);
    }
    expect(lanes.size).toBeGreaterThan(20);
    for (const cars of lanes.values()) {
      const p = paths[(cars[0] as Vehicle).path] as Path;
      const loop = p.length * pathLoop(p);
      const us = cars.map((v) => v.u0 * loop).sort((a, b) => a - b);
      us.forEach((u, i) => {
        const next = i + 1 < us.length ? (us[i + 1] as number) : (us[0] as number) + loop;
        if (us.length > 1) expect(next - u).toBeGreaterThan(11.5);
      });
    }
  });

  it('CPU 위치는 숨은 차를 빼고 경로 위에 있다', () => {
    const v = plan.vehicles.find((q) => q.sched) as Vehicle;
    let shown = 0;
    for (let t = 0; t < 200; t += 1) {
      const q = carPosition(v, paths[v.path] as Path, t, plan.sched);
      if (q) shown++;
    }
    expect(shown).toBeGreaterThan(0);
    expect(shown).toBeLessThan(200);
  });
});

describe('보행 신호', () => {
  const table = crossingWindows(plan, paths);
  const waits = planWalkers(LAYOUT).filter((w) => w.kind === WAIT);
  const plans = waits.map((w) => crossingPlan(w, table(w.road, w.s), w.delay / 6.28));

  it('대기 보행자는 모두 건널 기회를 얻는다', () => {
    expect(waits.length).toBeGreaterThan(500);
    expect(plans.filter((p) => p.period <= 0).length).toBe(0);
  });

  it('신호 교차로의 횡단보도는 그 길의 빨간불에만 열린다', () => {
    let checked = 0;
    for (const w of waits) {
      const z = plan.zones.get(w.road)?.find((q) => w.s >= q.s0 + 6.5 && w.s <= q.s1 - 6.5);
      if (!z) continue;
      const J = plan.junctions[z.j];
      const win = table(w.road, w.s);
      if (!J) continue;
      for (let t = 0; t < CYCLE_S; t += 1)
        if (signalGreen(J, z.c, win.open[0] + t))
          expect(t).toBeGreaterThanOrEqual(win.open[1] - win.open[0] - 1e-6);
      checked++;
    }
    expect(checked).toBeGreaterThan(300);
  });

  it('600 s 동안 차도 위 보행자가 그 길의 차와 겹치는 시간이 0.1% 이하', () => {
    let onRoad = 0;
    let hit = 0;
    waits.forEach((w, i) => {
      const p = plans[i];
      const r = roads.get(w.road);
      const g = sim.get(index.get(`road-${w.road}`) ?? -1);
      if (!p || p.period <= 0 || !r || !g || i % 3 !== 0) return;
      const L = lenOf(r);
      const dx = (r.b.x - r.a.x) / L;
      const dz = (r.b.z - r.a.z) / L;
      for (let step = 0; step < STEPS; step++) {
        const q = crossingAt(w, p, step * STEP_S);
        const x = w.a[0] + (w.b[0] - w.a[0]) * q;
        const z = w.a[2] + (w.b[2] - w.a[2]) * q;
        if (Math.abs((x - r.a.x) * -dz + (z - r.a.z) * dx) > r.width / 2) continue;
        onRoad++;
        const along = (x - r.a.x) * dx + (z - r.a.z) * dz;
        if (
          g.cars.some(
            (v, c) => Math.abs((g.s[c * STEPS + step] as number) - along) < carLen(v) / 2 + 0.5,
          )
        )
          hit++;
      }
    });
    expect(onRoad).toBeGreaterThan(5000);
    expect(hit / onRoad).toBeLessThanOrEqual(0.001);
  });
});

describe('신호등', () => {
  const heads = signalHeads(plan, LAYOUT.roads, (x, z) => surfaceHeight(x, z));

  it('교차로로 다가오는 쪽마다 차로 위에 등이 걸리고 그 길의 신호를 보인다', () => {
    const near = (x: number, z: number) =>
      heads.filter((h) => Math.abs(h.x - x) < 1e-6 && Math.abs(h.z - z) < 1e-6);
    let expected = 0;
    for (const [roadId, zones] of plan.zones) {
      const r = roads.get(roadId) as Road;
      const L = lenOf(r);
      const dx = (r.b.x - r.a.x) / L;
      const dz = (r.b.z - r.a.z) / L;
      const side = r.width / 2 - 1.5;
      for (const z of zones) {
        const J = plan.junctions[z.j] as Junction;
        for (const dir of [1, -1]) {
          const s = dir > 0 ? z.s0 + ZONE_PAD_M - 2 : z.s1 - ZONE_PAD_M + 2;
          if (s < 0 || s > L) continue;
          expected++;
          const mine = near(r.a.x + dx * s - dz * side * dir, r.a.z + dz * s + dx * side * dir);
          expect(mine.length).toBeGreaterThan(0);
          const h = mine.find(
            (m) => Math.abs(m.fx + dx * dir) < 1e-6 && Math.abs(m.fz + dz * dir) < 1e-6,
          );
          expect(h).toBeDefined();
          if (!h) continue;
          for (let t = 0; t < CYCLE_S; t += 2.5) {
            const on = (t - h.green0 + CYCLE_S) % CYCLE_S < h.green;
            expect(on).toBe(signalGreen(J, z.c, t));
          }
        }
      }
    }
    expect(expected).toBeGreaterThan(1000);
    expect(heads.length).toBe(expected);
  });
});
