import { anchorsOf, type FutureAnchors } from './anchors';
import { beaconsOf, type FutureBeacon } from './beacons';
import { buildCell, buildModel, type FutureCell, type FutureModel, type Level } from './build';
import { futureBuffers, type FutureMesh } from './mesh';
import { parsePlan, PLAN_FILE } from './plan';
import { buildGlow, type GlowMap } from './waistGlow';
import { futureSolids, spireSolids, type FutureSolid } from './solids';

export type FutureRequest = { open: string } | { key: string; detail: Level };
export type FutureReply =
  | {
      cells: Pick<FutureCell, 'key' | 'x' | 'z'>[];
      solids: FutureSolid[];
      spires: ReturnType<typeof spireSolids>;
      beacons: FutureBeacon[];
      anchors: FutureAnchors;
      glow: GlowMap;
    }
  | { key: string; detail: Level; mesh: FutureMesh | null }
  | { failed: string };

const post = (r: FutureReply, transfer: Transferable[] = []): void =>
  (self as unknown as { postMessage(m: FutureReply, t: Transferable[]): void }).postMessage(
    r,
    transfer,
  );

let model: FutureModel | null = null;

async function open(url: string): Promise<void> {
  const res = await fetch(url);
  if (!res.ok || res.headers.get('content-type')?.includes('text/html'))
    throw new Error(`${PLAN_FILE} answered ${res.status}`);
  model = buildModel(parsePlan(await res.json()));
  const map = buildGlow(model);
  const cells = model.cells.map(({ key, x, z }) => ({ key, x, z }));
  const [solids, spires, beacons] = [futureSolids(model), spireSolids(model), beaconsOf(model)];
  const anchors = anchorsOf(model);
  post({ cells, solids, spires, beacons, anchors, glow: map }, [map.data.buffer as ArrayBuffer]);
}

self.onmessage = (e: MessageEvent<FutureRequest>) => {
  const q = e.data;
  if ('open' in q) {
    open(q.open).catch((err: unknown) => post({ failed: String(err) }));
    return;
  }
  const cell = model?.cells.find((c) => c.key === q.key);
  if (!model || !cell) return;
  const mesh = buildCell(model, cell, q.detail);
  post({ key: q.key, detail: q.detail, mesh }, mesh ? futureBuffers(mesh) : []);
};
