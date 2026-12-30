// 앱 청크는 워커가 레이아웃을 만드는 동안 평가된다. 평가 중엔 어떤 모듈도 LAYOUT을 읽으면 안 된다.
import { loadCity } from './city/loadLayout';
import type { Layout } from './city/types';
import { provideFallback, providePrebuilt } from './core/prebuilt';
import { CITY_SEED } from './city/seed';
import { isRealWorld } from './core/worldFlag';

const app = import('./main'); // modulepreload로 이미 받는 중(vite.config.ts)
const layout = isRealWorld(window.location.search)
  ? import('./world/prepare').then((m) => m.prepareWorld())
  : loadOldCity();
function loadOldCity(): Promise<Layout> {
  const city = loadCity(CITY_SEED);
  providePrebuilt('terrain', city.terrain, city.layout);
  providePrebuilt('buildings', city.buildings, city.layout);
  providePrebuilt('trees', city.trees, city.layout);
  return city.layout;
}

// 워커가 지오메트리를 못 줄 때만 받는 청크. 네트워크가 아닌 이유(CSP, 구형 브라우저)로 실패한 워커를 대신한다
const prebuild = (): Promise<typeof import('./city/prebuild')> =>
  import('./city/prebuild').catch(() => import('./city/prebuild'));
provideFallback('terrain', (l) => prebuild().then((m) => m.terrainPrebuilt(l)));
provideFallback('buildings', (l) => prebuild().then((m) => m.buildingsPrebuilt(l)));
provideFallback('trees', (l) => prebuild().then((m) => m.treesPrebuilt(l)));
app.catch(() => {}); // 워커가 도는 동안의 앱 실패가 unhandled rejection이 되지 않게

layout
  .then(async (l) => {
    const [{ setLayout }, { start }] = await Promise.all([import('./city/layout'), app]);
    setLayout(l);
    start();
  })
  .catch((err: unknown) => {
    console.error('[boot] failed', err);
    document.getElementById('boot')?.classList.add('is-error');
  });
