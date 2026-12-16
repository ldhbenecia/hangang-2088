import { describe, expect, it } from 'vitest';
import { LAYOUT, terrainHeight } from '../src/city/layout';
import { pointSegmentDistance } from '../src/city/math';
import { PALACE_AXIS_X } from '../src/city/palace';
import { PALACE_RECT } from '../src/city/mountains';
import { GeoBuilder } from '../src/buildings/builder';
import { emitBlueHouse, planBlueHouse } from '../src/buildings/cheongwadae';

const plan = planBlueHouse(LAYOUT)!;
const { site } = plan;

describe('청와대', () => {
  it('sits on a flat pad north of the palace, the main hall on the gate axis', () => {
    expect(site.z1).toBeLessThan(PALACE_RECT.z0);
    expect(plan.hall.x).toBe(PALACE_AXIS_X);
    for (let x = site.x0; x <= site.x1; x += 10) {
      for (let z = site.z0; z <= site.z1; z += 10) {
        expect(terrainHeight(x, z)).toBeCloseTo(plan.y, 3);
      }
    }
    expect(plan.hall.z).toBeLessThan(plan.lawn.z0);
  });

  it('keeps roads and buildings off the grounds', () => {
    const inSite = (x: number, z: number, m: number): boolean =>
      x > site.x0 - m && x < site.x1 + m && z > site.z0 - m && z < site.z1 + m;
    for (const b of LAYOUT.buildings) {
      expect(inSite(b.x, b.z, Math.max(b.w, b.d) / 2), `building ${b.id}`).toBe(false);
    }
    const c = { x: (site.x0 + site.x1) / 2, z: (site.z0 + site.z1) / 2 };
    for (const r of LAYOUT.roads) {
      expect(pointSegmentDistance(c, r.a, r.b), `road ${r.id}`).toBeGreaterThan(
        (site.z1 - site.z0) / 2,
      );
    }
  });

  it('joins the drive to the nearest road end', () => {
    const a = plan.access!;
    expect(a.a.x).toBe(site.x1);
    expect(LAYOUT.roads.some((r) => [r.a, r.b].some((p) => p.x === a.b.x && p.z === a.b.z))).toBe(
      true,
    );
  });

  it('stays within the triangle budget', () => {
    const g = new GeoBuilder(0, 0);
    emitBlueHouse(g, plan);
    const geo = g.build()!;
    expect(geo.index!.count / 3).toBeLessThan(12_000);
  });
});
