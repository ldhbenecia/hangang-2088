import { describe, expect, it } from 'vitest';
import { groundAt, TILE_SIZE } from '../src/world/format';
import { sampleTile } from '../src/world/format/sample';
import { buildGround, miter } from '../src/world/ground/build';
import { CHARGE, POD_LANE, boulevard } from '../src/world/ground/profile';
import { Surface } from '../src/world/ground/surfaces';
import { buildTile, buildingInputs } from '../src/world/work';

const tile = sampleTile(0, 0);
const mesh = buildGround(tile, (x, z) => groundAt(tile.ground, x, z));

describe('buildGround', () => {
  it('lays every layer on the terrain triangles', () => {
    for (let i = 0; i < mesh.position.length / 3; i++) {
      const [x, y, z] = [0, 1, 2].map((k) => mesh.position[i * 3 + k]!) as [number, number, number];
      if ([Surface.water, Surface.metal, Surface.lamp].includes(mesh.aMat[i * 4] as 12)) continue;
      const lift = y - groundAt(tile.ground, x, z);
      expect(lift).toBeGreaterThan(-0.01);
      expect(lift).toBeLessThan(0.5);
    }
  });

  it('faces every ground triangle up and stays finite', () => {
    const p = mesh.position;
    expect(p.every(Number.isFinite)).toBe(true);
    for (let i = 0; i < mesh.index.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => mesh.index[i + k]! * 3) as [number, number, number];
      const up =
        (p[b + 2]! - p[a + 2]!) * (p[c]! - p[a]!) - (p[b]! - p[a]!) * (p[c + 2]! - p[a + 2]!);
      expect(up).toBeGreaterThanOrEqual(-1e-3);
    }
  });

  it('covers the terrain once and paints the main road', () => {
    let land = 0;
    let road = 0;
    const p = mesh.position;
    for (let i = 0; i < mesh.index.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => mesh.index[i + k]!) as [number, number, number];
      const area =
        Math.abs(
          (p[b * 3]! - p[a * 3]!) * (p[c * 3 + 2]! - p[a * 3 + 2]!) -
            (p[c * 3]! - p[a * 3]!) * (p[b * 3 + 2]! - p[a * 3 + 2]!),
        ) / 2;
      if (mesh.aMat[a * 4] === Surface.land) land += area;
      if (mesh.aMat[a * 4] === Surface.asphalt) road += area;
    }
    expect(land).toBeCloseTo(TILE_SIZE ** 2, 0);
    expect(road).toBeGreaterThan(20 * TILE_SIZE - 1);
    expect(road).toBeLessThan(20 * TILE_SIZE * 1.15);
  });
});

describe('boulevard', () => {
  it('fills the carriageway exactly and leaves narrow roads alone', () => {
    for (const [half, oneway] of [
      [5, true],
      [6.375, true],
      [13, true],
      [9.5, false],
    ] as const) {
      const p = boulevard(half, oneway)!;
      expect(p.lanes).toBeGreaterThan(0);
      expect(p.side).toBeGreaterThan(1.5);
      const width = p.rail + p.lanes * POD_LANE + CHARGE + p.side;
      expect(width).toBeCloseTo(oneway ? half * 2 : half);
    }
    expect(boulevard(3.25, true)).toBeNull();
    expect(boulevard(5, false)).toBeNull();
  });
});

describe('coarse range', () => {
  it('keeps the whole terrain and the main road in front of the fine triangles', () => {
    expect(mesh.coarse % 3).toBe(0);
    expect(mesh.coarse).toBeGreaterThanOrEqual(32 * 32 * 6);
    expect(mesh.coarse).toBeLessThan(mesh.index.length);
    const fine = new Set<number>();
    for (let i = mesh.coarse; i < mesh.index.length; i++) fine.add(mesh.aMat[mesh.index[i]! * 4]!);
    expect(fine.has(Surface.land)).toBe(false);
    expect(fine.has(Surface.water)).toBe(false);
  });
});

describe('miter', () => {
  it('keeps the width at a right angle and caps sharp turns', () => {
    const { l } = miter({ x: [0, 10, 10], z: [0, 0, 10] }, 2);
    expect(Math.hypot(l[2]! - 10, l[3]! - 0)).toBeCloseTo(2 * Math.SQRT2);
    const sharp = miter({ x: [0, 10, 0], z: [0, 0, 0.5] }, 2);
    expect(Math.hypot(sharp.l[2]! - 10, sharp.l[3]!)).toBeLessThanOrEqual(4 + 1e-6);
  });
});

describe('buildTile', () => {
  it('gives the same tile the same result and keeps the ground out of a level change', () => {
    const a = buildTile(tile, [], 'mid', true);
    const b = buildTile(tile, [], 'mid', true);
    expect(a).toEqual(b);
    expect(buildTile(tile, [], 'near', false).ground).toBeNull();
    expect(buildingInputs(tile)).toHaveLength(tile.buildings.count);
  });
});
