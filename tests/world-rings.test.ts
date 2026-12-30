import { describe, expect, it } from 'vitest';
import { clipHalf, pointInRings, pushOut, splitOnGrid } from '../src/world/polygon';
import { QUARTERS, partOf, ringKnobs, selectTiles, type Level } from '../src/world/rings';

const tiles = Array.from({ length: 400 }, (_, i) => ({
  tx: (i % 20) - 10,
  tz: Math.floor(i / 20) - 10,
}));
const knobs = ringKnobs('high');

describe('selectTiles', () => {
  it('goes near, mid, far from the camera outwards', () => {
    const w = selectTiles(tiles, new Map(), { x: 100, z: 100, above: 0 }, knobs);
    expect(w[0]).toMatchObject({ key: '0_0', slot: 0, level: 'near', dist: 0 });
    expect(w.every((t) => t.dist <= knobs.far)).toBe(true);
    expect(w.map((t) => t.dist)).toEqual(w.map((t) => t.dist).sort((a, b) => a - b));
    for (const t of w) expect(t.level === 'far').toBe(t.slot === 'whole');
    expect(w.filter((t) => t.level === 'near').length).toBeLessThan(9);
  });

  it('draws a tile either whole or as four quarters', () => {
    const w = selectTiles(tiles, new Map(), { x: 100, z: 100, above: 0 }, knobs);
    const slots = new Map<string, unknown[]>();
    for (const t of w) slots.set(t.key, [...(slots.get(t.key) ?? []), t.slot]);
    for (const s of slots.values()) expect(s.length === 4 || s[0] === 'whole').toBe(true);
    let area = 0;
    for (const q of QUARTERS) {
      const p = partOf(q)!;
      area += (p.x1 - p.x0) * (p.z1 - p.z0);
    }
    expect(area).toBe(512 * 512);
  });

  it('holds a level until the camera is slack metres past the edge', () => {
    const held = new Map<string, Level>([['0_0#0', 'near']]);
    const at = (x: number, h: ReadonlyMap<string, Level>): Level | undefined =>
      selectTiles(tiles, h, { x, z: 100, above: 0 }, knobs).find((t) => t.id === '0_0#0')?.level;
    const x = -knobs.near - knobs.slack / 2;
    expect(at(x, held)).toBe('near');
    expect(at(x, new Map())).toBe('mid');
    expect(at(x - knobs.slack, held)).toBe('mid');
    const edge = -knobs.mid - knobs.slack / 2;
    expect(at(edge, held)).toBe('mid');
    expect(at(edge, new Map())).toBeUndefined();
  });

  it('keeps the city under a high camera, in the light level', () => {
    const w = selectTiles(tiles, new Map(), { x: 0, z: 0, above: 1500 }, knobs);
    expect(w.length).toBeGreaterThan(20);
    expect(w.every((t) => t.level === 'far')).toBe(true);
  });
});

const square = [0, 0, 10, 0, 10, 10, 0, 10];

describe('polygon', () => {
  it('splits on the grid without losing area', () => {
    const area = (p: readonly number[]): number => {
      let a = 0;
      for (let i = 0; i < p.length; i += 2) {
        const j = (i + 2) % p.length;
        a += p[i]! * p[j + 1]! - p[j]! * p[i + 1]!;
      }
      return Math.abs(a) / 2;
    };
    let sum = 0;
    splitOnGrid([3, 5, 60, 12, 55, 40, 9, 30], 16, 512, (p) => (sum += area(p)));
    expect(sum).toBeCloseTo(area([3, 5, 60, 12, 55, 40, 9, 30]), 6);
    expect(area(clipHalf(square, 1, 0, 4))).toBeCloseTo(40);
  });

  it('pushes a circle out of walls and respects holes', () => {
    const hole = [3, 3, 7, 3, 7, 7, 3, 7];
    expect(pointInRings([square, hole], 5, 5)).toBe(false);
    expect(pushOut([square], 20, 5, 1)).toBeNull();
    const out = pushOut([square], 9, 5, 1)!;
    expect(out.x).toBeCloseTo(11, 2);
    expect(pushOut([square], out.x, out.z, 1)).toBeNull();
  });
});
