import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { LAYOUT, districtAt, highwaySamples, surfaceHeight } from '../src/city/layout';
import { crossingWindows, planTraffic } from '../src/neon/signals';
import {
  bridgePaths,
  groundPaths,
  highwayPath,
  vehicleStreams,
  type Path,
} from '../src/neon/lanes';
import { DOT_MAX, NEAR_MAX, PED_MAX, PED_REACH, keepAt } from '../src/neon/pedestrians';
import {
  DOT_TRIS,
  LEG,
  NEAR_TRIS_MAX,
  PED_TRIS,
  STANCE,
  STRIDE,
  dotPedestrianGeometry,
  footAt,
  nearPedestrianGeometry,
  pedestrianGeometry,
} from '../src/neon/pedestrianBody';
import {
  CROSS_MAX_MS,
  WAIT,
  WALK,
  WalkerIndex,
  crossingAt,
  crossingPlan,
  STAND,
  crowdAt,
  planStreetLife,
  planStreetLifeLater,
  planWalkers,
} from '../src/neon/walkers';
import { RobotMode } from '../src/neon/robots';

describe('보행자', () => {
  const walkers = planWalkers(LAYOUT);

  it('같은 layout은 같은 보행자를 내고 걷는 사람, 횡단 대기, 서 있거나 앉은 사람이 모두 있다', () => {
    expect(planWalkers(LAYOUT)).toEqual(walkers);
    expect(walkers.some((w) => w.kind === WALK)).toBe(true);
    expect(walkers.some((w) => w.kind === WAIT)).toBe(true);
    const still = walkers.filter((w) => w.kind === STAND);
    expect(still.filter((w) => w.sit > 0).length).toBeGreaterThan(50);
    expect(still.filter((w) => w.sit === 0).length).toBeGreaterThan(200);
  });

  it('나눠서 계산해도 한 번에 계산한 것과 같다', async () => {
    const later = await planStreetLifeLater({ ...LAYOUT }, 1);
    expect(later.walkers).toEqual(walkers);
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

  it('한 장면에 최대 PED_MAX명, 한 명은 PED_TRIS삼각형이라 7만 삼각형 안쪽이다', () => {
    expect(pedestrianGeometry().getAttribute('position').count / 3).toBe(PED_TRIS);
    expect(PED_MAX * PED_TRIS).toBeLessThanOrEqual(70000);
    const index = new WalkerIndex(walkers);
    const w = walkers.find((q) => districtAt(q.a[0], q.a[2]) === 'sangga');
    if (!w) throw new Error('상가 보행자 없음');
    const near = index.near(w.a[0], w.a[2], 170, PED_MAX);
    expect(near.length).toBeGreaterThan(0);
    expect(near.length).toBeLessThanOrEqual(PED_MAX);
  });

  it('먼 사람은 삼각형 6개라 상한까지 그려도 4만 안쪽이고, 멀수록 솎는다', () => {
    expect(dotPedestrianGeometry().getAttribute('position').count / 3).toBe(DOT_TRIS);
    expect(DOT_MAX * DOT_TRIS).toBeLessThanOrEqual(40000);
    expect(keepAt(0)).toBeGreaterThan(1);
    for (let d = 0; d < PED_REACH; d += 10) expect(keepAt(d + 10)).toBeLessThanOrEqual(keepAt(d));
    expect(keepAt(PED_REACH)).toBeGreaterThan(0.3);
  });

  it('가까운 몸은 바깥을 보는 면으로 되어 있고 모두 합쳐 4만 삼각형 안쪽이다', () => {
    const g = nearPedestrianGeometry();
    const pos = g.getAttribute('position');
    const nrm = g.getAttribute('normal');
    const tris = pos.count / 3;
    expect(tris).toBeLessThanOrEqual(NEAR_TRIS_MAX);
    expect(tris * NEAR_MAX).toBeLessThanOrEqual(40000);
    let flipped = 0;
    for (let i = 0; i < pos.count; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => new Vector3().fromBufferAttribute(pos, i + k)) as [
        Vector3,
        Vector3,
        Vector3,
      ];
      const face = b.clone().sub(a).cross(c.clone().sub(a));
      const n = new Vector3().fromBufferAttribute(nrm, i);
      expect(Number.isFinite(n.length())).toBe(true);
      if (face.length() < 1e-9 || face.dot(n) < 0) flipped++;
    }
    expect(flipped).toBe(0);
  });

  it('디딘 발은 몸이 간 만큼 뒤로 가서 미끄러지지 않고, 다리가 닿는 자리에 있다', () => {
    const cycle = (Math.PI * 2) / STRIDE; // m, 한 주기에 몸이 가는 거리
    for (let q = 0; q < STANCE - 0.02; q += 0.01) {
      const dz = footAt(q + 0.01)[0] - footAt(q)[0];
      expect(dz + 0.01 * cycle).toBeCloseTo(0, 6);
    }
    expect(footAt(0.9999)[0]).toBeCloseTo(footAt(0)[0], 3);
    for (let q = 0; q < 1; q += 0.01) expect(Math.abs(footAt(q)[0])).toBeLessThan(LEG);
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
    ...bridgePaths(LAYOUT.bridges),
    ...LAYOUT.highways.map((h) => highwayPath(h.id, highwaySamples(h, 6), h.closed)),
  ];
  const plan = planTraffic(LAYOUT.roads, paths, vehicleStreams(paths, LAYOUT.highways));
  const table = crossingWindows(plan, paths);
  const walkers = planWalkers(LAYOUT);
  const waits = walkers.filter((w) => w.kind === WAIT);
  const plans = waits.map((w) => crossingPlan(w, table(w.road, w.s), w.delay / 6.28));

  it('대기 보행자 대부분이 건너고, 걷지 않는 보행자는 그대로 선다', () => {
    const crossing = plans.filter((p) => p.period > 0).length;
    expect(crossing).toBe(waits.length);
    for (const p of plans) expect(p.speed).toBeLessThanOrEqual(CROSS_MAX_MS);
    const walk = walkers.find((w) => w.kind === WALK);
    if (!walk) throw new Error('인도 보행자 없음');
    expect(crossingPlan(walk, { period: 30, open: [0, 20] }, 0.5).period).toBe(0);
  });

  it('주기마다 한 번 건너고 다음 주기에 되돌아온다', () => {
    const w = waits.find((q) => Math.hypot(q.b[0] - q.a[0], q.b[2] - q.a[2]) < 30); // 아래 주기 40초 안에 건너는 길
    if (!w) throw new Error('대기 보행자 없음');
    const plan = { period: 40, t0: 5, start: 2, speed: 1 };
    const len = Math.hypot(w.b[0] - w.a[0], w.b[2] - w.a[2]);
    expect(crossingAt(w, plan, 6)).toBe(0);
    expect(crossingAt(w, plan, 7 + len)).toBeCloseTo(1);
    expect(crossingAt(w, plan, 44)).toBeCloseTo(1);
    expect(crossingAt(w, plan, 47 + len)).toBeCloseTo(0);
  });
});

describe('횡단 대기 자리', () => {
  it('횡단보도 앞에서 기다리는 사람끼리, 서 있는 사람·로봇과 몸이 겹치지 않는다', () => {
    const { walkers, robots } = planStreetLife(LAYOUT);
    const spots: { x: number; z: number; r: number; id: number }[] = [];
    walkers.forEach((w, id) => {
      if (w.kind === WAIT) {
        spots.push({ x: w.a[0], z: w.a[2], r: 0.22, id });
        spots.push({ x: w.b[0], z: w.b[2], r: 0.22, id });
      } else if (w.kind === STAND && w.sit === 0) spots.push({ x: w.a[0], z: w.a[2], r: 0.22, id });
    });
    robots.forEach((r, i) => {
      if (r.mode === RobotMode.stay || r.mode === RobotMode.cross) {
        spots.push({ x: r.a[0], z: r.a[2], r: 0.28, id: -1 - i });
        if (r.mode === RobotMode.cross) spots.push({ x: r.b[0], z: r.b[2], r: 0.28, id: -1 - i });
      }
    });
    const grid = new Map<string, typeof spots>();
    for (const p of spots) {
      const k = `${Math.floor(p.x)},${Math.floor(p.z)}`;
      grid.set(k, [...(grid.get(k) ?? []), p]);
    }
    const bad: string[] = [];
    for (const p of spots) {
      if (p.id < 0) continue;
      for (let i = -1; i <= 1; i++)
        for (let j = -1; j <= 1; j++)
          for (const q of grid.get(`${Math.floor(p.x) + i},${Math.floor(p.z) + j}`) ?? []) {
            if (q.id === p.id || (q.id >= 0 && q.id < p.id)) continue;
            if (Math.hypot(p.x - q.x, p.z - q.z) < p.r + q.r)
              bad.push(`${p.x.toFixed(1)},${p.z.toFixed(1)}`);
          }
    }
    expect(bad.length).toBe(0);
  });
});
