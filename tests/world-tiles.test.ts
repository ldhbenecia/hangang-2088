import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  BuildingFlag,
  GROUND_SAMPLES,
  NodeFlag,
  TILE_SIZE,
  UNIT,
  bundlePath,
  tilePath,
  unpackBundle,
  unpackTile,
  unpackWide,
  WIDE_FILE,
} from '../src/world/format';
import type { WorldIndex, WorldTile } from '../src/world/format';

const DIR = 'public/world/v0';
const LIMIT_MB = 8; // docs/WORLD_DATA.md
const index = JSON.parse(readFileSync(`${DIR}/index.json`, 'utf8')) as WorldIndex;
const hashOf = (file: Uint8Array) => createHash('sha256').update(file).digest('hex');
const bundles = (index.bundles ?? []).map((entry) => ({
  entry,
  file: new Uint8Array(readFileSync(`${DIR}/${bundlePath(entry)}`)),
}));
const packed = new Map(
  bundles.flatMap(({ file }) => unpackBundle(file)).map((t) => [`${t.tx},${t.tz}`, t.file]),
);
const files = index.tiles.map(
  (t) => packed.get(`${t.tx},${t.tz}`) ?? new Uint8Array(readFileSync(`${DIR}/${tilePath(t)}`)),
);
const tiles = files.map((file): WorldTile => unpackTile(new Uint8Array(inflateRawSync(file))));
const decodedWide = (file: Buffer) => unpackWide(new Uint8Array(inflateRawSync(file)));
const byKey = new Map(tiles.map((tile) => [`${tile.tx},${tile.tz}`, tile]));

describe('committed world tiles', () => {
  it('match the index and stay inside the budget', () => {
    const listed = index.bundles ? index.bundles.map(bundlePath) : index.tiles.map(tilePath);
    const folder = index.bundles ? 'bundles' : 'tiles';
    const found = readdirSync(`${DIR}/${folder}`).map((name) => `${folder}/${name}`);
    expect(found.sort()).toEqual([...listed].sort());
    for (const { entry, file } of bundles) {
      expect(hashOf(file).startsWith(entry.hash)).toBe(true);
      expect(file.length).toBe(entry.bytes);
    }
    index.tiles.forEach((entry, i) => {
      expect(hashOf(files[i]!).startsWith(entry.hash)).toBe(true);
      expect(files[i]!.length).toBe(entry.bytes);
      expect([tiles[i]!.tx, tiles[i]!.tz]).toEqual([entry.tx, entry.tz]);
    });
    if (index.wide) {
      const wide = readFileSync(`${DIR}/${WIDE_FILE}`);
      expect(hashOf(wide).startsWith(index.wide.hash)).toBe(true);
      expect(decodedWide(wide).cols).toBeGreaterThan(500);
    }
    const total = files.reduce((sum, file) => sum + file.length, 0);
    expect(total).toBeLessThan(LIMIT_MB * 1024 * 1024);
  });

  it('share ground samples along every seam', () => {
    const last = GROUND_SAMPLES - 1;
    for (const tile of tiles) {
      const east = byKey.get(`${tile.tx + 1},${tile.tz}`);
      const south = byKey.get(`${tile.tx},${tile.tz + 1}`);
      for (let k = 0; k < GROUND_SAMPLES; k++) {
        const row = k * GROUND_SAMPLES;
        if (east) expect(tile.ground[row + last]).toBe(east.ground[row]);
        if (south) expect(tile.ground[last * GROUND_SAMPLES + k]).toBe(south.ground[k]);
      }
    }
  });

  it('continue every cut road in the neighbouring tile at the same height', () => {
    const ends = new Map<string, number>();
    const [minX, maxX] = [
      Math.min(...tiles.map((t) => t.tx)),
      Math.max(...tiles.map((t) => t.tx)) + 1,
    ];
    const [minZ, maxZ] = [
      Math.min(...tiles.map((t) => t.tz)),
      Math.max(...tiles.map((t) => t.tz)) + 1,
    ];
    for (const { tx, tz, nodes, roads, roadVertices } of tiles) {
      for (let i = 0; i < roads.count; i++) {
        const cuts = [
          [roads.from[i]!, roads.vertices[i]!],
          [roads.to[i]!, roads.vertices[i + 1]! - 1],
        ] as const;
        for (const [node, v] of cuts) {
          if (!(nodes.flags[node]! & NodeFlag.edge)) continue;
          const x = tx * TILE_SIZE + roadVertices.x[v]! * UNIT;
          const z = tz * TILE_SIZE + roadVertices.z[v]! * UNIT;
          if ([minX, maxX].includes(x / TILE_SIZE) || [minZ, maxZ].includes(z / TILE_SIZE))
            continue;
          const key = `${roads.way[i]!}:${x},${z},${roadVertices.y[v]!}`;
          ends.set(key, (ends.get(key) ?? 0) + 1);
        }
      }
    }
    expect(ends.size).toBeGreaterThan(100);
    expect([...ends].filter(([, count]) => count % 2 !== 0)).toEqual([]);
  });

  it('tell invented houses apart from mapped buildings by flag, id and name', () => {
    for (const { buildings } of tiles) {
      buildings.flags.forEach((flags, i) => {
        const invented = (flags & BuildingFlag.synthetic) !== 0;
        expect(buildings.id[i]! >= 2 ** 31).toBe(invented);
        if (invented) expect(buildings.name[i]! + buildings.address[i]!).toBe(0);
      });
    }
  });

  it('leave Nodeul island to its park and theatre', () => {
    const [west, east, north, south] = [-1950, -1450, 5330, 5480]; // m. 섬의 안쪽
    const invented = tiles.flatMap(({ tx, tz, buildings, buildingRings, buildingVertices }) =>
      [...buildings.flags].filter((flags, i) => {
        const first = buildingRings.vertices[buildings.rings[i]!]!;
        const x = tx * TILE_SIZE + buildingVertices.x[first]! * UNIT;
        const z = tz * TILE_SIZE + buildingVertices.z[first]! * UNIT;
        const inside = x > west && x < east && z > north && z < south;
        return inside && (flags & BuildingFlag.synthetic) !== 0;
      }),
    );
    expect(invented).toHaveLength(0);
  });

  it('carry no hanja or kana and no zero-height buildings', () => {
    for (const { strings, buildings } of tiles) {
      expect(strings.filter((s) => /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/.test(s))).toEqual(
        [],
      );
      expect(buildings.height.every((height) => height >= 20)).toBe(true);
    }
  });
});
