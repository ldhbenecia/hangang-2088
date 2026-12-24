import { describe, expect, it } from 'vitest';
import { LAYOUT, RIVER, buildingContaining, surfaceHeight } from '../src/city/layout';
import { GeoBuilder } from '../src/buildings/builder';
import { riverDetails } from '../src/buildings/riverNear';
import { WALK_HALF, parkBenches, parkStairs } from '../src/buildings/riverPlan';
import { planRiverPark } from '../src/infra/riverPark';
import { nearPool, parkPools } from '../src/neon/parkLights';
import { riseAt } from '../src/infra/parkLoader';

const plan = planRiverPark(LAYOUT);
const gap = (kind: 'bike' | 'walk', x: number, z: number): number => {
  let best = Infinity;
  for (const path of plan.paths) {
    if (path.kind !== kind) continue;
    for (let i = 0; i + 1 < path.pts.length; i++) {
      const [a, b] = [path.pts[i]!, path.pts[i + 1]!];
      const [dx, dz] = [b[0] - a[0], b[2] - a[2]];
      const t = ((x - a[0]) * dx + (z - a[2]) * dz) / (dx * dx + dz * dz);
      const k = Math.min(1, Math.max(0, t));
      best = Math.min(best, Math.hypot(x - a[0] - dx * k, z - a[2] - dz * k));
    }
  }
  return best;
};

describe('한강공원 가까운 소품', () => {
  it('포장마차의 천막과 의자가 자전거 도로를 막지 않는다', () => {
    const stalls = LAYOUT.slots.filter((s) => s.kind === 'pojangmacha' && s.y < -1);
    expect(stalls.length).toBeGreaterThan(50);
    for (const s of stalls)
      for (const d of [-2.2, 0, 1.2])
        expect(gap('bike', s.x + Math.sin(s.rotY) * d, s.z + Math.cos(s.rotY) * d)).toBeGreaterThan(
          1.6,
        );
  });

  it('돗자리와 텐트는 포장마차 앞을 비운다', () => {
    const stalls = LAYOUT.slots.filter((s) => s.kind === 'pojangmacha');
    for (const i of plan.items.filter((k) => k.kind === 'mat' || k.kind === 'tent'))
      for (const s of stalls)
        expect(Math.hypot(s.x - i.p[0], s.z - i.p[2])).toBeGreaterThanOrEqual(5);
  });

  it('매점 마당과 운동 기구는 서로 떨어져 있고 자전거 도로에 걸치지 않는다', () => {
    const yards = plan.items.filter((i) => i.kind === 'kiosk' || i.kind === 'gym');
    yards.forEach((a, k) => {
      for (const b of yards.slice(k + 1))
        expect(Math.hypot(a.p[0] - b.p[0], a.p[2] - b.p[2])).toBeGreaterThan(14);
      expect(gap('bike', a.p[0], a.p[2])).toBeGreaterThan(6.4);
    });
  });

  it('벤치는 산책로 옆에서 물을 보고, 가로등을 피한다', () => {
    const benches = parkBenches(LAYOUT);
    expect(benches.length).toBeGreaterThan(100);
    const lamps = plan.items.filter((i) => i.kind === 'lamp');
    for (const b of benches) {
      expect(surfaceHeight(b.x, b.z)).toBeCloseTo(RIVER.parkY, 2);
      expect(gap('walk', b.x, b.z)).toBeGreaterThan(WALK_HALF + 0.4);
      expect(gap('walk', b.x - Math.sin(b.yaw), b.z - Math.cos(b.yaw))).toBeLessThan(WALK_HALF);
      for (const l of lamps) expect(Math.hypot(l.p[0] - b.x, l.p[2] - b.z)).toBeGreaterThan(1.7);
    }
  });

  it('계단은 산책로 가장자리에서 제방 위 길까지 이어지고 산책로에 들어오지 않는다', () => {
    const stairs = parkStairs(LAYOUT);
    expect(stairs.length).toBeGreaterThan(30);
    for (const s of stairs) {
      const at = (d: number) => [s.x + Math.sin(s.yaw) * d, s.z + Math.cos(s.yaw) * d] as const;
      expect(surfaceHeight(...at(0))).toBeCloseTo(RIVER.parkY, 1);
      expect(surfaceHeight(...at(4.3))).toBeGreaterThan(-0.1);
      expect(Math.abs(gap('walk', ...at(-s.walk)) - WALK_HALF)).toBeLessThan(0.3);
      const [x, z] = at(6.2);
      expect(
        Math.min(...plan.levees.flat().map((q) => Math.hypot(q[0] - x, q[2] - z))),
      ).toBeLessThan(6);
    }
  });

  it('제방 위 길은 땅에 붙고 건물을 지나지 않는다', () => {
    expect(plan.levees.length).toBeGreaterThan(5);
    for (const q of plan.levees.flat()) {
      expect(Math.abs(surfaceHeight(q[0], q[2]))).toBeLessThan(0.05);
      expect(buildingContaining(LAYOUT, q[0], 1, q[2])).toBeNull();
    }
  });

  it('형태는 빈 것이 없고 소품 하나가 1,500 삼각형을 넘지 않는다', () => {
    for (const i of riverDetails(LAYOUT)) {
      const g = new GeoBuilder(i.x, i.z);
      i.emit(g);
      expect(g.indexCount).toBeGreaterThan(0);
      expect(g.indexCount / 3).toBeLessThan(1500);
    }
  });

  it('산책로 가로등과 매점마다 바닥 빛이 하나씩 있다', () => {
    const lit = plan.items.filter((i) => i.kind === 'lamp' || i.kind === 'kiosk');
    const pools = parkPools(plan.items);
    expect(pools).toHaveLength(lit.length);
    const [p] = pools;
    expect(nearPool(pools, { x: p!.x, y: 100, z: p!.z })).toBe(true);
    expect(nearPool(pools, { x: p!.x, y: 400, z: p!.z })).toBe(false);
  });

  it('늦게 도착한 공원은 땅속에서 올라와 제자리에 멈춘다', () => {
    expect(riseAt(0)).toBe(-3);
    expect(riseAt(0.4)).toBeGreaterThan(riseAt(0.2));
    expect(Math.abs(riseAt(0.8))).toBe(0);
    expect(Math.abs(riseAt(5))).toBe(0);
  });
});
