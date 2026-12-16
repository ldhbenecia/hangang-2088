import type { PackedGeometry } from '../core/packedGeometry';
import type { GreenbeltData } from '../terrain/greenbelt';
import type { Layout } from './types';

export interface TerrainPrebuilt {
  ground: PackedGeometry;
  channel: PackedGeometry;
  greenbelt: GreenbeltData; // terrain의 땅 쓰임 텍스처와 나무·송전탑 배치
}

export interface BuildingsPrebuilt {
  roads: PackedGeometry;
  walks: PackedGeometry;
  puddle: Uint8Array;
}

export type CityMessage =
  | { kind: 'layout'; layout: Layout }
  | { kind: 'terrain'; terrain: TerrainPrebuilt }
  | { kind: 'buildings'; buildings: BuildingsPrebuilt };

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

export interface CityLoad {
  layout: Promise<Layout>;
  terrain: Promise<TerrainPrebuilt | null>;
  buildings: Promise<BuildingsPrebuilt | null>;
}

const WORKER_TIMEOUT_MS = 8000; // 레이아웃 뒤 지오메트리 기한: 오류 없이 죽은 워커가 로더를 붙잡지 않게
const BUILDINGS_AFTER_TERRAIN_MS = 1500; // buildings의 메인 스레드 대체는 약 90 ms
const LAYOUT_TIMEOUT_MS = 20000; // 레이아웃도 안 오면 메인 스레드에서 만든다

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
  let timer: ReturnType<typeof setTimeout> | undefined;
  const fail = (err: Error): void => {
    clearTimeout(timer);
    failLayout(err);
    gotTerrain(null);
    gotBuildings(null);
    worker.terminate();
  };
  const giveUp = (what: string): void => {
    console.warn(
      `[boot] city worker: no ${what} geometry in time, the modules build it themselves`,
    );
    gotTerrain(null);
    gotBuildings(null);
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
      timer = setTimeout(
        () => {
          giveUp('buildings');
        },
        Math.min(timeoutMs, BUILDINGS_AFTER_TERRAIN_MS),
      );
    } else {
      clearTimeout(timer);
      gotBuildings(m.buildings);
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
  return { layout, terrain, buildings };
}

async function onMainThread(seed: number): Promise<Layout> {
  const { generateLayout } = await import('./generate');
  return generateLayout(seed);
}

export function loadCity(
  seed: number,
  createWorker: (() => LayoutWorker) | null = typeof Worker === 'undefined' ? null : cityWorker,
  timeoutMs = WORKER_TIMEOUT_MS,
  layoutTimeoutMs = LAYOUT_TIMEOUT_MS,
): CityLoad {
  const none = { terrain: Promise.resolve(null), buildings: Promise.resolve(null) };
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
  };
}
