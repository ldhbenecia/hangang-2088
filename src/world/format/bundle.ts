import { decodeTile } from './codec';
import { tilePath } from './tile';
import type { WorldIndex, WorldIndexBundle, WorldIndexTile, WorldTile } from './tile';

export const BUNDLE_TILES = 4; // 한 변의 타일 수. 4 × 512 m = 2 km
const MAGIC = 0x30424748; // 'HGB0'
const HEAD_BYTES = 8;
const ENTRY_BYTES = 8;
const KEPT = 12; // 압축된 채로 들고 있는 묶음 수. 하나가 100~450 KB다

export interface BundledTile {
  tx: number;
  tz: number;
  file: Uint8Array<ArrayBuffer>; // tiles/의 파일과 같은 바이트. decodeTile에 그대로 넣는다
}

export const bundleOf = (t: { tx: number; tz: number }) => ({
  bx: Math.floor(t.tx / BUNDLE_TILES),
  bz: Math.floor(t.tz / BUNDLE_TILES),
});

// 이름에 해시가 있어 내용이 바뀐 묶음만 새로 받는다
export const bundlePath = (b: Pick<WorldIndexBundle, 'bx' | 'bz' | 'hash'>): string =>
  `bundles/${b.bx}_${b.bz}.${b.hash}.bin`;

export function packBundle(tiles: readonly BundledTile[]): Uint8Array<ArrayBuffer> {
  const start = HEAD_BYTES + tiles.length * ENTRY_BYTES;
  const out = new Uint8Array(tiles.reduce((sum, t) => sum + t.file.length, start));
  const view = new DataView(out.buffer);
  view.setUint32(0, MAGIC, true);
  view.setUint32(4, tiles.length, true);
  let at = start;
  tiles.forEach(({ tx, tz, file }, i) => {
    const entry = HEAD_BYTES + i * ENTRY_BYTES;
    view.setInt16(entry, tx, true);
    view.setInt16(entry + 2, tz, true);
    view.setUint32(entry + 4, file.length, true);
    out.set(file, at);
    at += file.length;
  });
  return out;
}

export function unpackBundle(bytes: Uint8Array<ArrayBuffer>): BundledTile[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < HEAD_BYTES || view.getUint32(0, true) !== MAGIC) {
    throw new Error('world bundle: not a bundle');
  }
  const count = view.getUint32(4, true);
  let at = HEAD_BYTES + count * ENTRY_BYTES;
  if (at > bytes.length) throw new Error('world bundle: truncated');
  const tiles: BundledTile[] = [];
  for (let i = 0; i < count; i++) {
    const entry = HEAD_BYTES + i * ENTRY_BYTES;
    const end = at + view.getUint32(entry + 4, true);
    if (end > bytes.length) throw new Error('world bundle: truncated');
    const [tx, tz] = [view.getInt16(entry, true), view.getInt16(entry + 2, true)];
    tiles.push({ tx, tz, file: bytes.subarray(at, end) });
    at = end;
  }
  if (at !== bytes.length) throw new Error('world bundle: trailing bytes');
  return tiles;
}

export type TileSource = Pick<WorldIndex, 'bundles'>;
type TileRef = Pick<WorldIndexTile, 'tx' | 'tz' | 'hash'>;

// 색인에 bundles가 있으면 묶음에서, 없으면 tiles/에서 읽는다. get은 색인이 있는 폴더에서 잰 주소를 받는다
export function createTileReader(
  { bundles }: TileSource,
  get: (path: string) => Promise<Uint8Array<ArrayBuffer>>,
): (tile: TileRef) => Promise<WorldTile> {
  if (!bundles) return async (tile) => decodeTile(await get(`${tilePath(tile)}?v=${tile.hash}`));
  const listed = new Map(bundles.map((b) => [`${b.bx},${b.bz}`, b]));
  const kept = new Map<string, Promise<BundledTile[]>>();
  const open = (key: string): Promise<BundledTile[]> => {
    const entry = listed.get(key);
    if (!entry) return Promise.reject(new Error(`world bundle: ${key} is not in the index`));
    const hit = kept.get(key);
    const bundle = hit ?? get(bundlePath(entry)).then(unpackBundle);
    kept.delete(key);
    kept.set(key, bundle);
    if (!hit) {
      bundle.catch(() => {
        if (kept.get(key) === bundle) kept.delete(key); // 다시 부르면 다시 받는다
      });
      for (const old of kept.keys()) {
        if (kept.size <= KEPT) break;
        kept.delete(old);
      }
    }
    return bundle;
  };
  return async (tile) => {
    const { bx, bz } = bundleOf(tile);
    const found = (await open(`${bx},${bz}`)).find((t) => t.tx === tile.tx && t.tz === tile.tz);
    if (!found) throw new Error(`world bundle: no tile ${tile.tx},${tile.tz}`);
    return decodeTile(found.file);
  };
}
