import { meshBuffers } from './buildings/types';
import { createTileReader, type TileSource, type WorldIndexTile, type WorldTile } from './format';
import { sampleTile } from './format/sample';
import { groundBuffers } from './ground/build';
import { tileKey } from './rings';
import { buildTile, type TileJob, type TileResult } from './work';

export interface WorkerInit extends TileSource {
  base: string | null;
  tiles: Pick<WorldIndexTile, 'tx' | 'tz' | 'hash'>[];
}
export type WorkerRequest = { init: WorkerInit } | { job: TileJob };
export type WorkerReply = { result: TileResult } | { failed: number; reason: string };

const CACHE = 48; // 풀어 둔 타일 수
const cache = new Map<string, Promise<WorldTile>>();
let init: WorkerInit = { base: null, tiles: [] };
let listed = new Map<string, WorkerInit['tiles'][number]>();
let read = createTileReader(init, get);

const post = (reply: WorkerReply, transfer: Transferable[] = []): void =>
  (self as unknown as { postMessage(m: WorkerReply, t: Transferable[]): void }).postMessage(
    reply,
    transfer,
  );

async function get(path: string): Promise<Uint8Array<ArrayBuffer>> {
  const res = await fetch(`${init.base}${path}`);
  if (!res.ok) throw new Error(`${path} answered ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

function load(tx: number, tz: number): Promise<WorldTile> | null {
  const key = tileKey(tx, tz);
  const t = listed.get(key);
  if (!t) return null;
  const hit = cache.get(key);
  const tile = hit ?? (init.base === null ? Promise.resolve(sampleTile(tx, tz)) : read(t));
  cache.delete(key);
  cache.set(key, tile); // 다시 넣어 가장 최근에 쓴 것이 뒤로 간다
  if (!hit) {
    tile.catch(() => cache.delete(key)); // 실패는 남기지 않는다. 다시 부르면 다시 받는다
    for (const old of cache.keys()) {
      if (cache.size <= CACHE) break;
      cache.delete(old);
    }
  }
  return tile;
}

async function run(job: TileJob): Promise<void> {
  const own = load(job.tx, job.tz);
  if (!own) throw new Error(`tile ${tileKey(job.tx, job.tz)} is not in the index`);
  const around: Promise<WorldTile>[] = [];
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const t = dx === 0 && dz === 0 ? null : load(job.tx + dx, job.tz + dz);
      if (t) around.push(t);
    }
  }
  const tile = await own;
  // 이웃 하나를 못 받아도 이 타일은 그린다: 가장자리의 법선과 입구만 조금 다르다
  const near = (await Promise.allSettled(around)).flatMap((r) =>
    r.status === 'fulfilled' ? [r.value] : [],
  );
  const start = performance.now();
  const parts = buildTile(tile, near, job.level, job.ground, job.roles, job.part);
  post(
    {
      result: {
        id: job.id,
        tile: job.ground ? tile : null,
        ...parts,
        ms: performance.now() - start,
      },
    },
    [
      ...(parts.ground ? groundBuffers(parts.ground) : []),
      ...(parts.buildings ? meshBuffers(parts.buildings) : []),
    ],
  );
}

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  if ('init' in e.data) {
    init = e.data.init;
    read = createTileReader(init, get);
    listed = new Map(init.tiles.map((t) => [tileKey(t.tx, t.tz), t]));
    return;
  }
  const { job } = e.data;
  run(job).catch((err: unknown) => post({ failed: job.id, reason: String(err) }));
};
