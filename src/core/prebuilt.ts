import type { BuildingsPrebuilt, TerrainPrebuilt } from '../city/loadLayout';
import type { Layout } from '../city/types';
import type { Plants } from '../terrain/greenbeltFormat';

interface Prebuilt {
  terrain: TerrainPrebuilt;
  buildings: BuildingsPrebuilt;
  trees: Plants; // 첫 프레임 뒤에 온다. terrain이 스스로 기다린다
}

const pending = new Map<string, Promise<unknown>>();
const ready = new Map<string, { value: unknown; layout: Layout }>();

export function providePrebuilt<K extends keyof Prebuilt>(
  module: K,
  data: Promise<Prebuilt[K] | null>,
  layout: Promise<Layout>,
): void {
  pending.set(
    module,
    Promise.all([data, layout]).then(
      ([value, l]) => {
        if (value != null) ready.set(module, { value, layout: l });
      },
      () => {},
    ),
  );
}

// 워커가 데이터를 주지 못했을 때 메인 스레드에서 만드는 함수(지연 청크). LAYOUT이 공개된 뒤 부른다
const fallbacks = new Map<string, (layout: Layout) => Promise<unknown>>();

export function provideFallback<K extends keyof Prebuilt>(
  module: K,
  build: (layout: Layout) => Promise<Prebuilt[K]>,
): void {
  fallbacks.set(module, build);
}

// layout을 주면 데이터가 없을 때 대체 함수로 만든다. 대체도 실패하면 거부되어 부팅이 오류 화면으로 간다
export function awaitPrebuilt(module: string, layout?: Layout): Promise<unknown> {
  const wait = pending.get(module) ?? Promise.resolve();
  const build = fallbacks.get(module);
  if (!build || !layout) return wait;
  return wait.then(async () => {
    if (ready.get(module)?.layout === layout) return;
    ready.set(module, { value: await build(layout), layout });
  });
}

// 항목은 한 번만, 그 항목을 만든 레이아웃에만 준다. 두 번째 init은 직접 만든다
export function takePrebuilt<K extends keyof Prebuilt>(
  module: K,
  layout: Layout,
): Prebuilt[K] | null {
  const e = ready.get(module);
  ready.delete(module);
  return e && e.layout === layout ? (e.value as Prebuilt[K]) : null;
}

// 부팅 때 병렬로 받는 모듈 청크: main은 그 모듈 init 전에 awaitPrebuilt로 기다린다
export function provideBootChunk(module: string, loaded: Promise<unknown>): void {
  pending.set(
    module,
    loaded.catch(() => {}),
  );
}
