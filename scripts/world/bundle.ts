import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  bundleOf,
  bundlePath,
  createTileReader,
  packBundle,
  tilePath,
} from '../../src/world/format';
import type { BundledTile, WorldIndex, WorldTile } from '../../src/world/format';

export const readIndex = (dir: string): WorldIndex =>
  JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8')) as WorldIndex;

const readerOf = (dir: string, index: WorldIndex) =>
  createTileReader(index, (path) =>
    Promise.resolve(new Uint8Array(readFileSync(join(dir, path.replace(/\?.*/, ''))))),
  );

export function readTiles(dir: string, index = readIndex(dir)): Promise<WorldTile[]> {
  return Promise.all(index.tiles.map(readerOf(dir, index)));
}

export function readTile(dir: string, tx: number, tz: number): Promise<WorldTile> {
  const index = readIndex(dir);
  const entry = index.tiles.find((t) => t.tx === tx && t.tz === tz);
  if (!entry) return Promise.reject(new Error(`${dir}: ${tx}_${tz} 타일이 없다`));
  return readerOf(dir, index)(entry);
}

// tiles/의 파일을 4 × 4개씩 묶어 out/bundles/에 쓰고 색인에 적는다. 타일의 바이트와 해시는 그대로다
export function bakeBundles(dir: string, out: string): WorldIndex {
  const index = readIndex(dir);
  if (index.bundles) throw new Error(`${dir}: 이미 묶여 있다. bake부터 다시 돌린다`);
  const groups = new Map<string, BundledTile[]>();
  for (const { tx, tz } of index.tiles) {
    const { bx, bz } = bundleOf({ tx, tz });
    const group = groups.get(`${bx},${bz}`) ?? [];
    group.push({ tx, tz, file: new Uint8Array(readFileSync(join(dir, tilePath({ tx, tz })))) });
    groups.set(`${bx},${bz}`, group);
  }
  rmSync(join(out, 'bundles'), { recursive: true, force: true });
  mkdirSync(join(out, 'bundles'), { recursive: true });
  const bundles = [...groups].map(([key, group]) => {
    const file = packBundle(group);
    const hash = createHash('sha256').update(file).digest('hex').slice(0, 10);
    const [bx = 0, bz = 0] = key.split(',').map(Number);
    const entry = { bx, bz, bytes: file.length, hash };
    writeFileSync(join(out, bundlePath(entry)), file);
    return entry;
  });
  const { tiles, ...head } = index;
  const rows = (list: readonly object[]) =>
    `[\n${list.map((r) => JSON.stringify(r)).join(',\n')}\n]`;
  writeFileSync(
    join(out, 'index.json'),
    `${JSON.stringify(head).slice(0, -1)},\n"bundles": ${rows(bundles)},\n"tiles": ${rows(tiles)}}\n`,
  );
  if (out === dir) rmSync(join(dir, 'tiles'), { recursive: true, force: true });
  return { ...index, bundles };
}
