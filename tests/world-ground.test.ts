import { describe, expect, it } from 'vitest';
import { AreaKind, RoadKind, UNIT, groundAt, TILE_SIZE } from '../src/world/format';
import { sampleTile } from '../src/world/format/sample';
import { buildGround, miter, spread, surfaceLift } from '../src/world/ground/build';
import { CHARGE, POD_LANE, boulevard } from '../src/world/ground/profile';
import { Surface } from '../src/world/ground/surfaces';
import { Role } from '../src/world/future/plan';
import { QUARTERS, partOf } from '../src/world/rings';
import { buildTile } from '../src/world/work';

const tile = sampleTile(0, 0);
const mesh = buildGround(tile, (x, z) => groundAt(tile.ground, x, z));

describe('buildGround', () => {
  it('lays every layer on the terrain triangles', () => {
    for (let i = 0; i < mesh.position.length / 3; i++) {
      const [x, y, z] = [0, 1, 2].map((k) => mesh.position[i * 3 + k]!) as [number, number, number];
      if ([Surface.water, Surface.metal, Surface.lamp].includes(mesh.aMat[i * 4] as 12)) continue;
      const lift = y - groundAt(tile.ground, x, z);
      if (lift < -30 && [x, z].some((v) => v === 0 || v === TILE_SIZE)) continue; // 타일 둘레의 치마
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

describe('spread', () => {
  it('gives overlapping boxes different numbers and reuses them elsewhere', () => {
    const near = [0, 0, 10, 10] as const;
    const far = [100, 0, 110, 10] as const;
    expect(spread([near, near, null, far, near], 8)).toEqual([0, 1, 0, 0, 2]);
    expect(spread([near, near, near], 2)).toEqual([0, 1, 0]);
  });
});

describe('surfaceLift', () => {
  it('stacks sidewalk, roads and crossings within a few centimetres', () => {
    const order = [
      surfaceLift('area', 1),
      surfaceLift('sidewalk'),
      surfaceLift('road', RoadKind.footway),
      surfaceLift('road', RoadKind.primary),
      surfaceLift('crossing'),
    ];
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order.at(-1)).toBeLessThan(0.15);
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

describe('water', () => {
  it('bounds the water alone', () => {
    const { min, max } = mesh.waterBounds;
    expect([min[0], min[2], max[0], max[2]]).toEqual([60, 360, 130, 420]);
    expect(mesh.waterCoarse).toBe(mesh.water.length);
    expect(mesh.water.length).toBeGreaterThan(0);
  });

  it('tells how far the Han climbs its bank', () => {
    const river = sampleTile(0, 0);
    river.areas.kind[1] = AreaKind.river;
    river.areas.name[1] = river.strings.push('한강') - 1;
    river.areas.surface[1] = 30 / UNIT;
    const han = buildGround(river, (px, pz) => groundAt(river.ground, px, pz));
    const rises = [...new Set(han.water)].map((v) => {
      expect(han.aRoad[v * 4 + 1]! / 16).toBeCloseTo(han.position[v * 3 + 1]! - 30, 0);
      return han.aRoad[v * 4 + 1]!;
    });
    expect(Math.max(...rises)).toBeGreaterThan(0);
    expect([...new Set(mesh.water)].every((v) => mesh.aRoad[v * 4 + 1] === 0)).toBe(true);
  });

  it('leaves a small pond out of the far range', () => {
    const small = sampleTile(0, 0);
    const { x, z } = small.areaVertices;
    const first = small.areaRings.vertices[small.areas.rings[1]!]!;
    for (let v = first; v < x.length; v++) {
      x[v] = x[first]! + (x[v]! - x[first]!) / 4;
      z[v] = z[first]! + (z[v]! - z[first]!) / 4;
    }
    const pond = buildGround(small, (px, pz) => groundAt(small.ground, px, pz));
    expect(pond.waterCoarse).toBe(0);
    expect(pond.water.length).toBeGreaterThan(0);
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
    expect(a.buildings?.ids).toHaveLength(tile.buildings.count);
  });

  it('leaves out the buildings the plan tears down, in every quarter', () => {
    const roles = new Uint8Array(tile.buildings.count);
    roles[0] = Role.gone;
    const plan = { roles, maxTop: new Float32Array(roles.length).fill(Infinity) };
    const ids = (p: typeof plan | null): number[] =>
      QUARTERS.flatMap((q) => [
        ...(buildTile(tile, [], 'mid', false, p, partOf(q)).buildings?.ids ?? []),
      ]).sort((a, b) => a - b);
    const all = [...buildTile(tile, [], 'mid', false).buildings!.ids].sort((a, b) => a - b);
    expect(ids(null)).toEqual(all);
    expect(ids(plan)).toEqual(all.filter((id) => id !== tile.buildings.id[0]));
  });
});
