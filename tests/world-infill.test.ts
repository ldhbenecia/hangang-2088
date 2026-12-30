import { describe, expect, it } from 'vitest';
import type { Point2 } from '../scripts/world/clip';
import { infill, ringsOverlap } from '../scripts/world/infill';
import type { InfillInput } from '../scripts/world/infill';
import { segmentDistance } from '../scripts/world/polygon';
import { RoadKind } from '../src/world/format';

const alleys: InfillInput = {
  roads: [
    { id: 7, kind: RoadKind.residential, width: 4, line: [[0, 0], [90, 0], [150, 40]] },
    { id: 9, kind: RoadKind.residential, width: 2, line: [[60, -80], [60, 0], [70, 90]] },
    { id: 11, kind: RoadKind.footway, width: 2, line: [[20, -60], [20, 60]] },
  ],
  outlines: [[[30, 5], [30, 20], [48, 20], [48, 5]]],
  empty: (x) => x < 130,
  sample: (_x, _z, pick) => ({ area: 60 + pick * 100, levels: 3 }),
}; // prettier-ignore

describe('houses on unmapped alleys', () => {
  const lots = infill(alleys);

  it('gives the same houses for the same map, with distinct ids', () => {
    expect(lots.length).toBeGreaterThan(10);
    expect(infill(alleys)).toEqual(lots);
    expect(new Set(lots.map((lot) => lot.id)).size).toBe(lots.length);
    expect(lots.every((lot) => lot.id >= 2 ** 31 && lot.id < 2 ** 32)).toBe(true);
  });

  it('never overlaps a mapped building or another house', () => {
    const rings = [...alleys.outlines, ...lots.map((lot) => lot.ring)];
    rings.forEach((a, i) => {
      for (const b of rings.slice(i + 1)) expect(ringsOverlap(a, b)).toBe(false);
    });
  });

  it('leaves every road at least its width clear', () => {
    for (const road of alleys.roads) {
      for (const { ring } of lots) {
        for (const [x, z] of ring) {
          road.line.slice(1).forEach((b, i) => {
            const distance = segmentDistance(x, z, road.line[i]!, b);
            expect(distance).toBeGreaterThanOrEqual(Math.max(road.width, 3.5) / 2);
          });
        }
      }
    }
  });

  it('builds only where the map is empty', () => {
    expect(infill({ ...alleys, empty: () => false })).toEqual([]);
  });
});

describe('ring overlap', () => {
  const square = (x: number, size: number): Point2[] => [
    [x, 0],
    [x, size],
    [x + size, size],
    [x + size, 0],
  ];

  it('sees crossing and nested rings but not neighbours', () => {
    expect(ringsOverlap(square(0, 10), square(5, 10))).toBe(true);
    expect(ringsOverlap(square(0, 10), [[4, 4], [4, 6], [6, 6], [6, 4]])).toBe(true); // prettier-ignore
    expect(ringsOverlap(square(0, 10), square(11, 10))).toBe(false);
  });
});
