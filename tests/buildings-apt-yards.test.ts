import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import { zoneBank } from '../src/city/districts';
import { pointSegmentDistance, toLocal } from '../src/city/math';
import { riverSignedDistance, RIVER } from '../src/city/river';
import { emitYardFar, emitYardNear, planAptYards, type AptYard } from '../src/buildings/aptYards';
import { GeoBuilder } from '../src/buildings/builder';

const yards = planAptYards(LAYOUT);
const slabs = LAYOUT.buildings.filter(
  (b) => b.archetype === 'apartmentSlab' && b.district === 'apartment',
);

function* samples(y: AptYard, inset: number): Generator<{ x: number; z: number }> {
  const c = Math.cos(y.rotY);
  const s = Math.sin(y.rotY);
  for (let u = -y.w / 2 + inset; u <= y.w / 2 - inset; u += 3)
    for (let v = -y.d / 2 + inset; v <= y.d / 2 - inset; v += 3)
      yield { x: y.x + c * u + s * v, z: y.z - s * u + c * v };
}

describe('apartment complex yards', () => {
  it('covers the ground between bank apartment rows instead of leaving bare dirt', () => {
    expect(slabs.length).toBeGreaterThan(60);
    expect(yards.length / slabs.length).toBeGreaterThan(0.6); // 좁은 격자 단지 동은 aptGrounds가 덮는다
    expect(planAptYards(LAYOUT)).toEqual(yards);
    const parked = yards.filter((y) => y.park > 0).length;
    expect(parked / yards.length).toBeGreaterThan(0.8);
    expect(yards.filter((y) => y.play).length).toBeGreaterThan(yards.length / 3);
  });

  it('keeps yards off roads, lots, the river band and other districts', () => {
    const bad: string[] = [];
    for (const y of yards) {
      const slab = LAYOUT.buildings[y.slab]!;
      const R = Math.hypot(y.w, y.d) / 2;
      const roads = LAYOUT.roads.filter((r) => pointSegmentDistance(y, r.a, r.b) < R + r.width);
      const lots = LAYOUT.blocks.filter(
        (k) =>
          k.id !== slab.blockId && Math.hypot(k.x - y.x, k.z - y.z) < R + Math.hypot(k.w, k.d) / 2,
      );
      for (const p of samples(y, 0.5)) {
        if (riverSignedDistance(p.x, p.z) <= RIVER.bandWidth) bad.push(`${y.slab} river`);
        for (const r of roads)
          if (pointSegmentDistance(p, r.a, r.b) <= r.width / 2) bad.push(`${y.slab} road ${r.id}`);
        for (const k of lots) {
          const l = toLocal(p.x - k.x, p.z - k.z, k.rotY);
          if (Math.abs(l.x) < k.w / 2 && Math.abs(l.z) < k.d / 2) bad.push(`${y.slab} lot ${k.id}`);
        }
      }
    }
    expect([...new Set(bad)]).toEqual([]);
  });

  it('lays parking and lawn clear of its own lot, on the land side of river rows', () => {
    for (const y of yards) {
      const b = LAYOUT.buildings[y.slab]!;
      const k = LAYOUT.blocks[b.blockId]!;
      const l = toLocal(y.x - b.x, y.z - b.z, b.rotY);
      expect(Math.abs(l.z) - y.d / 2).toBeGreaterThanOrEqual(k.d / 2 + 5.9);
      if (zoneBank(b.zoneId))
        expect(riverSignedDistance(y.x, y.z)).toBeGreaterThan(riverSignedDistance(b.x, b.z));
    }
  });

  it('gives grid complexes yards too', () => {
    const grid = yards.filter((y) => !zoneBank(LAYOUT.buildings[y.slab]!.zoneId));
    expect(grid.length).toBeGreaterThan(20);
  });

  it('emits ground in the far layer and cars, trees and play sets only near', () => {
    const y = yards.find((q) => q.play && q.park > 0)!;
    const far = new GeoBuilder(y.x, y.z);
    emitYardFar(far, y);
    const near = new GeoBuilder(y.x, y.z);
    emitYardNear(near, y);
    expect(far.vertexCount).toBeGreaterThan(0);
    expect(far.vertexCount).toBeLessThan(600);
    expect(near.vertexCount).toBeGreaterThan(far.vertexCount);
  });
});
