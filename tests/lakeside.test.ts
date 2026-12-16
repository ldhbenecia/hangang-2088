import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import { GeoBuilder } from '../src/buildings/builder';
import { emitLakeside, planLakeside } from '../src/buildings/lakeside';
import { lakeDistance, lakeParks, polygonSignedDistance } from '../src/terrain/lake';

describe('석촌호수 물가 (lakeside)', () => {
  const lakes = LAYOUT.lakes;
  const parks = lakeParks(lakes, LAYOUT.roads, LAYOUT.blocks);
  const plan = planLakeside(lakes, LAYOUT.seed, parks);

  it('puts the castle on the island and bridges it to the shore', () => {
    const island = lakes.find((l) => l.island)!.island!;
    expect(plan.castle).not.toBeNull();
    expect(polygonSignedDistance(island, plan.castle!.x, plan.castle!.z)).toBeLessThan(-3);
    const b = plan.bridge!;
    expect(Math.abs(polygonSignedDistance(island, b.a.x, b.a.z))).toBeLessThan(1e-6);
    expect(Math.abs(lakeDistance(lakes, b.b.x, b.b.z))).toBeLessThan(1e-6);
    expect(Math.hypot(b.b.x - b.a.x, b.b.z - b.a.z)).toBeLessThan(40);
  });

  it('keeps trees and lamps on the walkway band, off the water', () => {
    expect(plan.trees.length).toBeGreaterThan(20);
    expect(plan.lamps.length).toBeGreaterThan(8);
    for (const p of [...plan.trees, ...plan.lamps]) {
      const d = lakeDistance(lakes, p.x, p.z);
      expect(d).toBeGreaterThan(0.5);
      expect(d).toBeLessThan(lakes[0]!.shoreW);
    }
  });

  it('is deterministic and builds one geometry', () => {
    expect(planLakeside(lakes, LAYOUT.seed, parks)).toEqual(plan);
    const g = new GeoBuilder(0, 0);
    emitLakeside(g, plan);
    const geo = g.build();
    expect(geo).not.toBeNull();
    expect(geo!.getIndex()!.count / 3).toBeLessThan(20000);
  });

  it('fills each lake park with lawn, paths and small trees off the walkway and paths', () => {
    expect(plan.floors.length).toBe(lakes.length);
    expect(plan.paths.length).toBeGreaterThanOrEqual(lakes.length * 3);
    expect(plan.parkTrees.length).toBeGreaterThan(40);
    for (const t of plan.parkTrees) {
      expect(lakeDistance(lakes, t.x, t.z)).toBeGreaterThan(lakes[0]!.shoreW + 2);
      expect(parks.some((p) => t.x > p.x0 && t.x < p.x1 && t.z > p.z0 && t.z < p.z1)).toBe(true);
    }
    for (const l of plan.lamps) {
      expect(Math.hypot(l.ox, l.oz)).toBeCloseTo(1, 3);
      expect(lakeDistance(lakes, l.x + l.ox * 4, l.z + l.oz * 4)).toBeGreaterThan(
        lakeDistance(lakes, l.x, l.z),
      ); // 빛 웅덩이는 물 반대쪽으로 민다
    }
  });
});
