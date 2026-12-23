import { describe, expect, it } from 'vitest';
import { LAYOUT, buildingContaining, terrainHeight } from '../src/city/layout';
import { GeoBuilder } from '../src/buildings/builder';
import {
  emitLink,
  emitPost,
  emitYardNear,
  emitYardWorks,
  planZoneWorks,
} from '../src/buildings/zoneWorks';

const works = planZoneWorks(LAYOUT);

describe('industrial zone variety', () => {
  it('uses only empty lots and mixes yard kinds', () => {
    expect(planZoneWorks(LAYOUT)).toEqual(works);
    expect(new Set(works.yards.map((y) => y.kind)).size).toBe(5);
    for (const y of works.yards)
      expect(buildingContaining(LAYOUT, y.x, terrainHeight(y.x, y.z) + 2, y.z)).toBeNull();
  });

  it('spans pipe bridges above traffic without cutting through buildings', () => {
    const bridges = works.links.filter((k) => k.kind === 'bridge');
    expect(bridges.length).toBeGreaterThan(5);
    for (const k of bridges) {
      expect(k.y0 - terrainHeight((k.ax + k.bx) / 2, (k.az + k.bz) / 2)).toBeGreaterThan(6);
      for (const t of [0.2, 0.35, 0.5, 0.65, 0.8])
        expect(
          buildingContaining(LAYOUT, k.ax + (k.bx - k.ax) * t, k.y0, k.az + (k.bz - k.az) * t),
        ).toBeNull();
    }
  });

  it('stays within a small triangle budget', () => {
    const count = (draw: (g: GeoBuilder) => void): number => {
      const g = new GeoBuilder(0, 0);
      draw(g);
      return (g.build()?.index?.count ?? 0) / 3;
    };
    const far = count((g) => {
      works.yards.forEach((y) => emitYardWorks(g, y));
      works.links.forEach((k) => emitLink(g, k));
    });
    expect(far).toBeLessThan(9000);
    const near = count((g) => {
      works.yards.forEach((y) => emitYardNear(g, y));
      works.posts.forEach((p) => emitPost(g, p));
    });
    expect(near).toBeGreaterThan(0);
    expect(near).toBeLessThan(12000);
  });
});
