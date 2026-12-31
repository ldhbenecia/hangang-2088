import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { bakeBundles, readIndex, readTiles } from '../scripts/world/bundle';
import {
  bundleOf,
  bundlePath,
  createTileReader,
  packBundle,
  packTile,
  tilePath,
  unpackBundle,
} from '../src/world/format';
import type { WorldIndex } from '../src/world/format';
import { sampleTile } from '../src/world/format/sample';

const bundled = (tx: number, tz: number) => ({
  tx,
  tz,
  file: new Uint8Array(deflateRawSync(packTile(sampleTile(tx, tz)))),
});

describe('world bundles', () => {
  it('groups tiles by 2 km squares on both sides of the origin', () => {
    expect(bundleOf({ tx: 0, tz: 3 })).toEqual({ bx: 0, bz: 0 });
    expect(bundleOf({ tx: -1, tz: 4 })).toEqual({ bx: -1, bz: 1 });
    expect(bundleOf({ tx: -4, tz: -5 })).toEqual({ bx: -1, bz: -2 });
  });

  it('gives back the same tile files', () => {
    const tiles = [bundled(-4, -1), bundled(-3, -1), bundled(-1, -4)];
    expect(unpackBundle(packBundle(tiles))).toEqual(tiles);
  });

  it('rejects damaged files', () => {
    const file = packBundle([bundled(0, 0), bundled(1, 0)]);
    expect(() => unpackBundle(file.subarray(0, file.length - 1))).toThrow('truncated');
    expect(() => unpackBundle(file.subarray(0, 12))).toThrow('truncated');
    expect(() => unpackBundle(new Uint8Array(32))).toThrow('not a bundle');
    expect(() => unpackBundle(new Uint8Array([...file, 0]))).toThrow('trailing');
  });

  it('downloads a bundle once for all of its tiles and again after a failure', async () => {
    const tiles = [bundled(0, 0), bundled(1, 0)];
    const entry = { bx: 0, bz: 0, bytes: 0, hash: 'abc' };
    const asked: string[] = [];
    const read = createTileReader({ bundles: [entry] }, (path) => {
      asked.push(path);
      if (asked.length === 1) return Promise.reject(new Error('offline'));
      return Promise.resolve(packBundle(tiles));
    });
    const ref = (tx: number) => ({ tx, tz: 0, hash: '' });
    await expect(read(ref(0))).rejects.toThrow('offline');
    const both = await Promise.all([read(ref(0)), read(ref(1))]);
    expect(both).toEqual([sampleTile(0, 0), sampleTile(1, 0)]);
    expect(asked).toEqual([bundlePath(entry), bundlePath(entry)]);
    await expect(read(ref(2))).rejects.toThrow('no tile 2,0');
    await expect(read(ref(9))).rejects.toThrow('not in the index');
  });

  it('bundles a baked folder without changing what is read from it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'world-bundle-'));
    try {
      mkdirSync(join(dir, 'tiles'));
      const tiles = [bundled(-1, 0), bundled(0, 0), bundled(3, 3)];
      for (const t of tiles) writeFileSync(join(dir, tilePath(t)), t.file);
      const index = { version: 0, tiles: tiles.map(({ tx, tz }) => ({ tx, tz, hash: 'h' })) };
      writeFileSync(join(dir, 'index.json'), JSON.stringify(index));
      const before = await readTiles(dir);
      const { bundles } = bakeBundles(dir, dir);
      const after: WorldIndex = readIndex(dir);
      expect(after).toEqual({ ...index, bundles });
      expect(readdirSync(dir).sort()).toEqual(['bundles', 'index.json']);
      expect(bundles?.map((b) => readFileSync(join(dir, bundlePath(b))).length)).toEqual(
        bundles?.map((b) => b.bytes),
      );
      expect(await readTiles(dir)).toEqual(before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
