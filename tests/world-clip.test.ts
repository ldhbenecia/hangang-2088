import { describe, expect, it } from 'vitest';
import {
  TILE_UNITS,
  homeTile,
  orient,
  ringArea,
  splitArea,
  splitLine,
} from '../scripts/world/clip';
import type { Point2, Point3 } from '../scripts/world/clip';

const T = TILE_UNITS;

describe('roads at tile borders', () => {
  it('gives both tiles the same end point and height', () => {
    const line: Point3[] = [
      [-5000, 777, 900],
      [T + 4321, 5003, 1407],
      [2 * T + 17, -9001, 333],
    ];
    const pieces = splitLine(line);
    expect(pieces.length).toBeGreaterThan(3);
    for (let i = 1; i < pieces.length; i++) {
      expect(pieces[i]!.shape[0]).toEqual(pieces[i - 1]!.shape.at(-1));
    }
    for (const { tx, tz, shape } of pieces) {
      for (const [x, z] of shape) {
        expect(x).toBeGreaterThanOrEqual(tx * T);
        expect(x).toBeLessThanOrEqual((tx + 1) * T);
        expect(z).toBeGreaterThanOrEqual(tz * T);
        expect(z).toBeLessThanOrEqual((tz + 1) * T);
      }
    }
    expect(pieces[0]!.shape[0]).toEqual(line[0]);
    expect(pieces.at(-1)!.shape.at(-1)).toEqual(line[2]);
  });

  it('keeps a road that only touches the border in one piece', () => {
    const line: Point3[] = [
      [100, 100, 0],
      [T, 200, 0],
      [100, 300, 0],
    ];
    expect(splitLine(line)).toEqual([{ tx: 0, tz: 0, shape: line }]);
  });
});

describe('areas at tile borders', () => {
  const outer: Point2[] = [
    [-3000, -2000],
    [-1500, T + 900],
    [2 * T + 100, T + 4000],
    [T + 777, -5000],
  ];
  const hole: Point2[] = [
    [T - 2000, 3000],
    [T + 2000, 3100],
    [T + 1500, 8000],
    [T - 1700, 7000],
  ];
  const netArea = (rings: Point2[][]) =>
    rings.reduce((sum, ring, i) => sum + Math.abs(ringArea(ring)) * (i === 0 ? 1 : -1), 0);

  it('covers the same ground after cutting, holes included', () => {
    const pieces = splitArea([outer, hole]);
    const total = pieces.reduce((sum, piece) => sum + netArea(piece.shape), 0);
    expect(total / netArea([outer, hole])).toBeCloseTo(1, 4);
    const withHole = pieces.filter((piece) => piece.shape.length > 1);
    expect(withHole.map(({ tx, tz }) => [tx, tz])).toEqual([
      [0, 0],
      [1, 0],
    ]);
  });

  it('meets the neighbour at identical border points', () => {
    const pieces = splitArea([outer]);
    const border = (tx: number) =>
      pieces
        .filter((piece) => piece.tx === tx && piece.tz === 0)
        .flatMap((piece) => piece.shape[0]!.filter(([x]) => x === T))
        .map(([, z]) => z)
        .sort((a, b) => a - b);
    expect(border(0).length).toBeGreaterThan(1);
    expect(border(0)).toEqual(border(1));
  });

  it('winds the outline counter-clockwise from above and holes the other way', () => {
    const [a, b] = orient([[...outer].reverse(), hole]);
    expect(ringArea(a!)).toBeLessThan(0);
    expect(ringArea(b!)).toBeGreaterThan(0);
  });
});

describe('buildings at tile borders', () => {
  it('puts a crossing outline in the one tile that holds its centroid', () => {
    const outline: Point2[] = [
      [T - 100, 50],
      [T - 100, 450],
      [T + 900, 450],
      [T + 900, 50],
    ];
    expect(homeTile(outline)).toEqual({ tx: 1, tz: 0 });
  });
});
