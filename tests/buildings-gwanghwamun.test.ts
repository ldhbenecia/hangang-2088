import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import { pointSegmentDistance } from '../src/city/math';
import { PALACE_AXIS_X } from '../src/city/palace';
import { GeoBuilder } from '../src/buildings/builder';
import { emitPlaza, planPlaza } from '../src/buildings/gwanghwamun';

const plan = planPlaza(LAYOUT)!;
const inside = (p: { x: number; z: number }, r: typeof plan.core) =>
  p.x > r.x0 && p.x < r.x1 && p.z > r.z0 && p.z < r.z1;

describe('광화문광장 시설', () => {
  it('stands both statues on the gate axis, 세종대왕 north of 이순신', () => {
    for (const s of [plan.sejong, plan.yi]) {
      expect(s.x).toBe(PALACE_AXIS_X);
      expect(inside(s, plan.core)).toBe(true);
    }
    expect(plan.sejong.z).toBeLessThan(plan.yi.z - 40);
  });

  it('keeps trees, planters and pillars clear of the statues', () => {
    const things = [
      ...plan.trees,
      ...plan.pillars,
      ...plan.planters.map((r) => ({ x: (r.x0 + r.x1) / 2, z: (r.z0 + r.z1) / 2 })),
    ];
    for (const t of things) {
      expect(Math.abs(t.x - plan.sejong.x) > 7 || Math.abs(t.z - plan.sejong.z) > 5).toBe(true);
      expect(Math.abs(t.x - plan.yi.x) > 5 || Math.abs(t.z - plan.yi.z) > 5).toBe(true);
    }
    for (const t of plan.trees) expect(t.x >= plan.pave.x0 && t.x <= plan.pave.x1).toBe(true);
  });

  it('paves from 세종대로 to the plaza without covering the road', () => {
    const sejong = LAYOUT.namedRoads.find((r) => r.id === 'rd-sejong')!;
    expect(plan.pave.x0).toBeGreaterThanOrEqual(sejong.points[0]!.x + sejong.width / 2);
    expect(plan.pave.x1).toBeGreaterThan(plan.core.x1);
  });

  it('stays within the triangle budget', () => {
    const g = new GeoBuilder(0, 0);
    emitPlaza(g, plan);
    const geo = g.build()!;
    expect(geo.index!.count / 3).toBeLessThan(15_000);
  });

  it('rings 숭례문 with a stone and grass island and finishes the plaza south edge', () => {
    const isl = plan.island!;
    expect(isl.stone.length).toBeGreaterThan(20);
    expect(isl.grass.length).toBeGreaterThan(20);
    expect(plan.lawn.length).toBeGreaterThan(100);
    for (const p of [...isl.stone, ...isl.grass, ...plan.lawn]) {
      for (const r of LAYOUT.roads) {
        expect(pointSegmentDistance(p, r.a, r.b), `road ${r.id}`).toBeGreaterThan(r.width / 2);
      }
    }
    expect(plan.lamps.length).toBeGreaterThanOrEqual(10);
  });
});
