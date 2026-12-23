import { describe, expect, it } from 'vitest';
import { LAYOUT, buildingContaining, terrainHeight } from '../src/city/layout';
import { GeoBuilder } from '../src/buildings/builder';
import {
  emitPavilion,
  emitPylon,
  emitPylonNear,
  emitTrail,
  emitWires,
} from '../src/buildings/trails';
import { planTrails } from '../src/terrain/trailPlan';

const works = planTrails(LAYOUT);

describe('mountain trails', () => {
  it('runs along every main mountain and stays high on the ridge', () => {
    expect(planTrails(LAYOUT)).toEqual(works);
    expect(works.trails.map((t) => t.id).sort()).toEqual(
      ['achasan', 'bugak', 'gwanak', 'inwang', 'namsan'].sort(),
    );
    for (const t of works.trails)
      for (const p of t.points) expect(terrainHeight(p.x, p.z)).toBeGreaterThan(8);
  });

  it('never doubles back on itself', () => {
    for (const t of works.trails)
      t.points.forEach((p, i) => {
        for (const q of t.points.slice(i + 4))
          expect(Math.hypot(p.x - q.x, p.z - q.z), t.id).toBeGreaterThan(12);
      });
  });

  it('keeps pavilions and pylons off buildings', () => {
    expect(works.pavilions.length).toBeGreaterThan(2);
    expect(works.pylons.length).toBeGreaterThan(5);
    for (const p of [...works.pavilions, ...works.pylons])
      expect(buildingContaining(LAYOUT, p.x, terrainHeight(p.x, p.z) + 3, p.z)).toBeNull();
  });

  it('costs few triangles', () => {
    const g = new GeoBuilder(0, 0);
    works.trails.forEach((t) => emitTrail(g, t));
    works.pavilions.forEach((p) => emitPavilion(g, p));
    works.pylons.forEach((p) => emitPylon(g, p));
    expect((g.build()?.index?.count ?? 0) / 3).toBeLessThan(1750); // 밤 전경에 늘 그려진다
    const near = new GeoBuilder(0, 0);
    works.pylons.forEach((p, i) => {
      emitPylonNear(near, p);
      const q = works.pylons[i + 1];
      if (q?.mountain === p.mountain) emitWires(near, p, q);
    });
    expect((near.build()?.index?.count ?? 0) / 3 / works.pylons.length).toBeLessThan(260);
  });
});
