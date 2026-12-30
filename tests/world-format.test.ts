import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  GROUND_SAMPLES,
  GROUND_STEP,
  ORIGIN,
  TILE_SIZE,
  UNIT,
  decodeTile,
  groundAt,
  packTile,
  project,
  tileOf,
  unpackTile,
  unproject,
} from '../src/world/format';
import { TileBuilder } from '../src/world/format/builder';
import { sampleTile } from '../src/world/format/sample';

const emptyGround = () => new Int16Array(GROUND_SAMPLES * GROUND_SAMPLES);

describe('world tile codec', () => {
  it('round-trips the sample tile through a deflated file', async () => {
    const tile = sampleTile(-3, 7);
    const file = new Uint8Array(deflateRawSync(packTile(tile)));
    expect(await decodeTile(file)).toEqual(tile);
  });

  it('keeps extreme values of every width', () => {
    const t = new TileBuilder(-90, 91, emptyGround().fill(-0x8000));
    const rows = [
      { id: 0xffffffff, layer: -128, name: 0xffff },
      { id: 0, layer: 127, name: 0 },
      { id: 0x80000000, layer: -1, name: 0x8000 },
    ];
    for (const row of rows) {
      t.add('lines', { ...row, kind: 1, flags: 255 });
      t.add('lineVertices', { x: -0x8000, z: 0x7fff, y: 0 });
      t.add('lineVertices', { x: 0x7fff, z: -0x8000, y: -1 });
    }
    const tile = t.build();
    expect(unpackTile(packTile(tile))).toEqual(tile);
    expect([...tile.lines.vertices]).toEqual([0, 2, 4, 6]);
  });

  it('rejects damaged files', () => {
    const packed = packTile(sampleTile());
    expect(() => unpackTile(packed.subarray(0, packed.length - 1))).toThrow('truncated');
    expect(() => unpackTile(packed.subarray(0, 60))).toThrow('truncated');
    expect(() => unpackTile(new Uint8Array(64))).toThrow('not a tile');
    const future = packed.slice();
    future[4] = 99;
    expect(() => unpackTile(future)).toThrow('version 99');
  });

  it('refuses values that do not fit the column', () => {
    const t = new TileBuilder(0, 0, emptyGround());
    expect(() => t.add('areaVertices', { x: 40000, z: 0 })).toThrow(RangeError);
    expect(() => t.add('areaVertices', { x: 0.5, z: 0 })).toThrow(RangeError);
  });
});

describe('world projection', () => {
  it('puts the origin at zero with x east and z south', () => {
    expect(project(ORIGIN.lat, ORIGIN.lon)).toEqual({ x: 0, z: 0 });
    expect(project(ORIGIN.lat + 0.01, ORIGIN.lon).z).toBeCloseTo(-1109.9, 0);
    expect(project(ORIGIN.lat, ORIGIN.lon + 0.01).x).toBeCloseTo(883.5, 0);
  });

  it('inverts', () => {
    const back = unproject(12345.6, -6543.2);
    const { x, z } = project(back.lat, back.lon);
    expect(x).toBeCloseTo(12345.6, 6);
    expect(z).toBeCloseTo(-6543.2, 6);
  });

  it('floors tile numbers across the origin', () => {
    expect(tileOf(-1, TILE_SIZE)).toEqual({ tx: -1, tz: 1 });
  });
});

describe('ground sampling', () => {
  it('matches the grid at samples and stays on the triangle between them', () => {
    const ground = emptyGround();
    ground[GROUND_SAMPLES + 1] = 32 / UNIT;
    expect(groundAt(ground, GROUND_STEP, GROUND_STEP)).toBe(32);
    expect(groundAt(ground, GROUND_STEP / 2, GROUND_STEP / 2)).toBe(16);
    expect(groundAt(ground, GROUND_STEP, GROUND_STEP / 2)).toBe(16);
    expect(groundAt(ground, -50, TILE_SIZE + 50)).toBe(0);
  });
});
