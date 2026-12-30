import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { Point2 } from '../scripts/world/clip';
import { bakeWide } from '../scripts/world/wide';
import {
  AreaKind,
  RoadKind,
  WIDE_CELL,
  decodeWide,
  packWide,
  unpackWide,
} from '../src/world/format';

const square = (x: number, z: number, size: number): Point2[] => [
  [x, z],
  [x, z + size],
  [x + size, z + size],
  [x + size, z],
];
const wide = bakeWide({
  bounds: { x0: -640, z0: -640, x1: 640, z1: 640 },
  groundAt: (x) => 20 + x / 100,
  buildings: [
    { x: 10, z: 10, area: 1024, height: 10 },
    { x: 30, z: 30, area: 1024, height: 30 },
    { x: 9999, z: 0, area: 500, height: 50 },
  ],
  areas: [
    { kind: AreaKind.forest, rings: [square(-640, -640, 640)] },
    { kind: AreaKind.water, rings: [square(-600, -600, 300), square(-500, -500, 100)] },
  ],
  roads: [
    { kind: RoadKind.primary, line: [[-900, 0], [-600, 0], [-300, 1], [300, 0], [900, 0]] },
  ],
  water: [[square(-600, -600, 300), square(-500, -500, 100), square(-350, -350, 10)]],
}); // prettier-ignore
const at = (x: number, z: number) =>
  Math.floor((z + 640) / WIDE_CELL) * wide.cols + Math.floor((x + 640) / WIDE_CELL);

describe('wide world', () => {
  it('sums buildings per cell and weights the height by area', () => {
    expect([wide.cols, wide.rows]).toEqual([20, 20]);
    expect(wide.built[at(20, 20)]).toBe(128);
    expect(wide.height[at(20, 20)]).toBe(20);
    expect(wide.peak[at(20, 20)]).toBe(15);
    expect(wide.built[at(200, 200)]).toBe(0);
    expect(wide.ground[at(0, 0)]).toBe(203);
  });

  it('draws the later area on top and leaves holes alone', () => {
    expect(wide.land[at(-630, -630)]).toBe(AreaKind.forest);
    expect(wide.land[at(-400, -560)]).toBe(AreaKind.water);
    expect(wide.land[at(-450, -450)]).toBe(AreaKind.forest);
    expect(wide.land[at(300, 300)]).toBe(0);
  });

  it('keeps roads inside the map, simplified, and drops tiny islands', () => {
    expect([...wide.roadStart]).toEqual([0, 2]);
    expect([...wide.roadX]).toEqual([-600, 300]);
    expect([...wide.waterRing]).toEqual([0, 2]);
    expect(wide.waterStart).toHaveLength(3);
  });

  it('refuses a map that does not fit the coordinates', () => {
    const none = { groundAt: () => 0, buildings: [], areas: [], roads: [], water: [] };
    const bounds = { x0: -40000, z0: 0, x1: 0, z1: 640 };
    expect(() => bakeWide({ ...none, bounds })).toThrow(RangeError);
  });

  it('round-trips and rejects a cut file', async () => {
    const packed = packWide(wide);
    expect(await decodeWide(new Uint8Array(deflateRawSync(packed)))).toEqual(wide);
    expect(() => unpackWide(packed.subarray(0, packed.length - 1))).toThrow('truncated');
    expect(() => unpackWide(new Uint8Array(100))).toThrow('unknown');
  });
});
