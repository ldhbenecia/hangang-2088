import { describe, expect, it } from 'vitest';
import { LAYOUT, terrainHeight } from '../src/city/layout';
import { obbOverlap, pointSegmentDistance, toLocal, toWorld } from '../src/city/math';
import { GeoBuilder } from '../src/buildings/builder';
import { emitCityHall, planCityHall } from '../src/buildings/seoulCityHall';

const plan = planCityHall(LAYOUT)!;
const site = { x: plan.x, z: plan.z, hw: plan.hw, hd: plan.hd, rotY: plan.rotY };

describe('서울시청', () => {
  it('fronts the bent 세종대로 between 광화문광장 and 숭례문 on level ground', () => {
    const sejong = LAYOUT.namedRoads.find((r) => r.id === 'rd-sejong')!;
    const a = sejong.points.at(-2)!;
    const b = sejong.points.at(-1)!;
    const front = toWorld(0, plan.hd, plan.rotY);
    const edge = pointSegmentDistance({ x: plan.x + front.x, z: plan.z + front.z }, a, b);
    expect(edge - sejong.width / 2).toBeGreaterThan(1);
    expect(edge - sejong.width / 2).toBeLessThan(8);
    const plaza = LAYOUT.landmarks.find((l) => l.id === 'gwanghwamun-plaza')!;
    const gate = LAYOUT.landmarks.find((l) => l.id === 'sungnyemun')!;
    expect(plan.x).toBeLessThan(plaza.x);
    expect(plan.x).toBeGreaterThan(gate.x);
    for (let u = -plan.hw; u <= plan.hw; u += 8) {
      for (let v = -plan.hd; v <= plan.hd; v += 8) {
        const p = toWorld(u, v, plan.rotY);
        expect(terrainHeight(plan.x + p.x, plan.z + p.z)).toBe(0);
      }
    }
  });

  it('keeps roads, buildings and 숭례문 off the site', () => {
    for (const b of LAYOUT.buildings) {
      const o = { x: b.x, z: b.z, hw: b.w / 2, hd: b.d / 2, rotY: b.rotY };
      expect(obbOverlap(site, o), `building ${b.id}`).toBe(false);
    }
    for (const r of LAYOUT.roads) {
      for (let t = 0; t <= 1; t += 0.05) {
        const p = toLocal(
          r.a.x + (r.b.x - r.a.x) * t - plan.x,
          r.a.z + (r.b.z - r.a.z) * t - plan.z,
          plan.rotY,
        );
        expect(Math.abs(p.x) < plan.hw - 2 && Math.abs(p.z) < plan.hd - 2, `road ${r.id}`).toBe(
          false,
        );
      }
    }
  });

  it('stays within the triangle budget', () => {
    const g = new GeoBuilder(0, 0);
    emitCityHall(g, plan);
    expect(g.build()!.index!.count / 3).toBeLessThan(12_000);
  });
});
