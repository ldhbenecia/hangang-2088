import type { PackedGeometry } from '../core/packedGeometry';
import type { GreenbeltData } from '../terrain/greenbelt';
import type { Plants } from '../terrain/greenbeltFormat';
import type { Layout } from './types';

export interface TerrainPrebuilt {
  ground: PackedGeometry;
  channel: PackedGeometry;
  greenbelt: GreenbeltData; // terrain의 땅 쓰임 텍스처와 송전탑 배치
}

export interface BuildingsPrebuilt {
  roads: PackedGeometry;
  walks: PackedGeometry;
  puddle: Uint8Array;
}

export type CityMessage =
  | { kind: 'layout'; layout: Layout }
  | { kind: 'terrain'; terrain: TerrainPrebuilt }
  | { kind: 'buildings'; buildings: BuildingsPrebuilt }
  | { kind: 'trees'; plants: Plants }; // 부팅은 기다리지 않는다

export interface LayoutWorker {
  onmessage: ((e: MessageEvent<CityMessage>) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
  onmessageerror: ((e: MessageEvent) => void) | null;
  postMessage(data: { seed: number }): void;
  terminate(): void;
}

function cityWorker(): LayoutWorker {
  return new Worker(new URL('./layout.worker.ts', import.meta.url), { type: 'module' });
}

interface CityLoad {
  layout: Promise<Layout>;
  terrain: Promise<TerrainPrebuilt | null>;
  buildings: Promise<BuildingsPrebuilt | null>;
  trees: Promise<Plants | null>;
}

// 메시지 사이 기한. 오류로 죽은 워커는 onerror로 바로 알므로, 살아 있는 워커의 일을 메인 스레드가 1 s 넘게 다시 하지 않도록 길게 둔다
const WORKER_TIMEOUT_MS = 10000;

function inWorker(
  seed: number,
  worker: LayoutWorker,
  timeoutMs: number,
  layoutTimeoutMs: number,
): CityLoad {
  let gotLayout: (l: Layout) => void = () => {};
  let gotTerrain: (t: TerrainPrebuilt | null) => void = () => {};
  let failLayout: (e: Error) => void = () => {};
  const layout = new Promise<Layout>((res, rej) => {
    gotLayout = res;
    failLayout = rej;
  });
  const terrain = new Promise<TerrainPrebuilt | null>((res) => {
    gotTerrain = res;
  });
  let gotBuildings: (b: BuildingsPrebuilt | null) => void = () => {};
  const buildings = new Promise<BuildingsPrebuilt | null>((res) => {
    gotBuildings = res;
  });
  let gotTrees: (t: Plants | null) => void = () => {};
  const trees = new Promise<Plants | null>((res) => {
    gotTrees = res;
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const fail = (err: Error): void => {
    clearTimeout(timer);
    failLayout(err);
    gotTerrain(null);
    gotBuildings(null);
    gotTrees(null);
    worker.terminate();
  };
  const giveUp = (what: string): void => {
    console.warn(
      `[boot] city worker: no ${what} geometry in time, the modules build it themselves`,
    );
    gotTerrain(null);
    gotBuildings(null);
    gotTrees(null);
    worker.terminate();
  };
  worker.onmessage = (e) => {
    const m = e.data;
    if (m.kind === 'layout') {
      clearTimeout(timer);
      gotLayout(m.layout);
      timer = setTimeout(() => {
        giveUp('terrain and buildings');
      }, timeoutMs);
    } else if (m.kind === 'terrain') {
      gotTerrain(m.terrain);
      clearTimeout(timer);
      timer = setTimeout(() => {
        giveUp('buildings');
      }, timeoutMs);
    } else if (m.kind === 'buildings') {
      gotBuildings(m.buildings);
      clearTimeout(timer);
      timer = setTimeout(() => {
        giveUp('tree');
      }, timeoutMs);
    } else {
      clearTimeout(timer);
      gotTrees(m.plants);
      worker.terminate();
    }
  };
  worker.onerror = (e) => {
    fail(new Error(e.message || 'city worker failed'));
  };
  worker.onmessageerror = () => {
    fail(new Error('city worker: a message could not be deserialized'));
  };
  worker.postMessage({ seed });
  timer = setTimeout(() => {
    fail(new Error('city worker: no layout in time'));
  }, layoutTimeoutMs);
  return { layout, terrain, buildings, trees };
}

async function onMainThread(seed: number): Promise<Layout> {
  const { generateLayout } = await import('./generate');
  return generateLayout(seed);
}

export function loadCity(
  seed: number,
  createWorker: (() => LayoutWorker) | null = typeof Worker === 'undefined' ? null : cityWorker,
  timeoutMs = WORKER_TIMEOUT_MS,
  layoutTimeoutMs = timeoutMs,
): CityLoad {
  const none = {
    terrain: Promise.resolve(null),
    buildings: Promise.resolve(null),
    trees: Promise.resolve(null),
  };
  if (!createWorker) return { layout: onMainThread(seed), ...none };
  let w: CityLoad;
  try {
    w = inWorker(seed, createWorker(), timeoutMs, layoutTimeoutMs);
  } catch (err) {
    console.warn('[boot] city worker unavailable, generating the layout on the main thread', err);
    return { layout: onMainThread(seed), ...none };
  }
  return {
    layout: w.layout.catch((err: unknown) => {
      console.warn('[boot] city worker failed, generating the layout on the main thread', err);
      return onMainThread(seed);
    }),
    terrain: w.terrain,
    buildings: w.buildings,
    trees: w.trees,
  };
}
