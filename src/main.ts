import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CITY, LAYOUT } from './city/layout';
import { postEnabled } from './core/gl';
import { awaitPrebuilt, provideBootChunk } from './core/prebuilt';
import { NIGHT } from './core/palette';
import { CAMERA_FOV, CAMERA_LIMITS, cameraFar, parseQuery } from './core/query';
import type { CityModule, CityModuleInstance, CompileHook, Ctx, Env, Quality } from './core/types';
import * as lighting from './lighting/index';
import * as terrain from './terrain/index';
import * as buildings from './buildings/index';
import * as neon from './neon/index';
import * as atmosphere from './atmosphere/index';
import { bindTrack } from './ux/track';
import { createGui } from './ux/gui';
import { watchIdle } from './ux/idlePace';
import { createLoader, initUx, nextFrame, parseUxQuery, type Ux } from './ux/index';
import { QUALITY_STORAGE_KEY, storedTier, tierFromRenderer } from './ux/quality';
import { initialWeather } from './core/weather';
import { isRealWorld } from './core/worldFlag';

const START_TIME = 0.76; // ?time= 없으면 해 지기 직전(18:14)에서 시작

const BOOT_WEIGHTS = { setup: 5, compile: 15, firstFrame: 3 } as const;

// 첫 내려받기를 줄이려고 infra는 부팅 때 병렬로 받는 청크다. 두 번 실패하면 고가와 대교 없이 뜬다
let infra: CityModule | null = null;
let world: CityModule | null = null; // ?world=real: 옛 지형, 건물, 고가, 네온 대신 올린다
const real = isRealWorld(window.location.search);
if (real) {
  provideBootChunk(
    'world',
    import('./world/index').then((m) => {
      world = m;
    }),
  );
} else {
  provideBootChunk(
    'infra',
    import('./infra/index')
      .catch(() => import('./infra/index'))
      .then(
        (m) => {
          infra = m;
        },
        (err: unknown) => {
          console.warn('infra: chunk failed to load twice, the city boots without infra', err);
        },
      ),
  );
}

// 워커의 데이터를 기다리는 동안 배치만 읽는 계산을 미리 한다: 지형을 기다리며 infra, 건물 데이터를 기다리며 buildings
function prepareWhileWaiting(name: string, quality: Quality): void {
  const run = (m: CityModule | null): void => m?.prepare?.(LAYOUT, quality);
  const work =
    name === 'terrain'
      ? awaitPrebuilt('infra').then(() => run(infra))
      : name === 'buildings'
        ? Promise.resolve().then(() => run(buildings))
        : null;
  work?.catch(() => undefined); // init이 다시 계산하고, 거기서도 실패하면 오류 화면으로 간다
}

const MODULES: readonly (readonly [
  name: string,
  weight: number,
  module: () => CityModule | null,
])[] = [
  ['lighting', 8, () => lighting],
  ...(real
    ? ([['world', 62, () => world]] as const)
    : ([
        ['terrain', 8, () => terrain],
        ['buildings', 30, () => buildings],
        ['infra', 7, () => infra],
        ['neon', 17, () => neon],
      ] as const)),
  ['atmosphere', 7, () => atmosphere],
];

const query = parseQuery(window.location.search);
const uxQuery = parseUxQuery(window.location.search);
const debug = uxQuery.debug;
// 수동 선택이 우선: ?quality=(ci 포함), 다음은 저장된 패널 선택. 없으면 boot()에서 GPU로 추정한다.
const manualQuality: Quality | null = query.quality ?? readStoredTier();
let quality: Quality = manualQuality ?? 'high';

function readStoredTier(): Quality | null {
  try {
    return storedTier(localStorage.getItem(QUALITY_STORAGE_KEY));
  } catch {
    return null;
  }
}

// 접힌 iframe이나 모바일 크기 변경 중에는 0이 온다: 종횡비가 Infinity·NaN이 되어 투영 행렬이 NaN으로 찬다
const viewWidth = (): number => Math.max(1, window.innerWidth);
const viewHeight = (): number => Math.max(1, window.innerHeight);

function rendererName(renderer: THREE.WebGLRenderer): string | null {
  const gl = renderer.getContext();
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : null;
}
const loader = createLoader();

// 후처리는 HDR 타깃에 그려 캔버스 MSAA가 낭비다. MSAA는 생성 때 고정이라 후처리 불가 GPU만 다시 만든다.
function createRenderer(): THREE.WebGLRenderer {
  const make = (antialias: boolean): THREE.WebGLRenderer =>
    new THREE.WebGLRenderer({ antialias, powerPreference: 'high-performance' });
  const renderer = make(false);
  if (quality === 'ci' || postEnabled(quality, renderer)) return renderer;
  renderer.dispose();
  renderer.forceContextLoss();
  return make(true);
}

function createView(renderer: THREE.WebGLRenderer): {
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
} {
  const camera = new THREE.PerspectiveCamera(
    CAMERA_FOV,
    viewWidth() / viewHeight(),
    0.5,
    Math.max(8000, cameraFar()),
  );
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.minDistance = CAMERA_LIMITS.minDistance;
  controls.maxDistance = CAMERA_LIMITS.maxDistance;
  controls.maxPolarAngle = CAMERA_LIMITS.maxPolarAngle;
  controls.screenSpacePanning = false;
  return { camera, controls };
}

function initialEnv(): Env {
  const weather = initialWeather(query);
  return {
    timeOfDay: query.time ?? START_TIME,
    timeLocked: query.time !== undefined,
    quality,
    sunDirection: new THREE.Vector3(0, -1, 0),
    sunElevation: -1,
    dayFactor: 0,
    nightFactor: 1,
    lampsOn: 1,
    horizonColor: new THREE.Color(NIGHT.horizonColor),
    skyColor: new THREE.Color(NIGHT.skyColor),
    neonGain: NIGHT.neonGain,
    windowLitRatio: NIGHT.windowLitRatio,
    rain: weather.rain,
    rainTarget: weather.rain,
    clear: weather.clear,
    clearTarget: weather.clear,
    wetness: 0.55,
    fogColor: new THREE.Color(NIGHT.fogColor),
    fogDensity: NIGHT.fogDensity,
    powerOn: 0, // 로더가 넘겨줄 때까지 어둡고 ux가 1로 올린다
    selectedBuilding: null,
  };
}

// 후처리 체인이 실제로 그릴 프로그램을 예열해 병렬 셰이더 링크가 첫 프레임 전에 끝나게 한다.
async function warmUp(
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  renderer: THREE.WebGLRenderer,
): Promise<void> {
  try {
    const compileScene = (scene.userData as { compile?: CompileHook }).compile;
    if (compileScene) await compileScene();
    else await renderer.compileAsync(scene, camera);
  } catch (err) {
    console.error('shader warm-up failed; programs will link on first draw', err);
  }
}

function createFrameLoop(
  ctx: Ctx,
  modules: readonly (readonly [name: string, instance: CityModuleInstance])[],
  ux: Ux,
): (timestamp?: number) => void {
  const timer = new THREE.Timer();
  timer.connect(document);
  const cpu: Record<string, number> = {}; // 모듈별 update() 이동 평균(ms), npm run perf가 읽는다
  const cityState: NonNullable<Window['__city']> = {
    ready: true,
    frames: 0,
    powered: false,
    ui: 'loading',
    cpu,
    lod0Pending: 0,
  };
  let bootGone = false;
  const pace = watchIdle(uxQuery.idleFps);
  return (timestamp = performance.now()): void => {
    if (pace && !pace.draw(timestamp, ux.cameraMoving)) return;
    timer.update(timestamp);
    const raw = timer.getDelta();
    const dt = Math.min(raw, 0.1);
    const t = timer.getElapsed();

    ux.frameStart();
    ux.beforeUpdate(dt, t);
    for (const [name, m] of modules) {
      const start = performance.now();
      m.update?.(dt, t);
      cpu[name] = (cpu[name] ?? 0) * 0.95 + (performance.now() - start) * 0.05;
    }
    ux.afterUpdate(dt, t);
    ctx.render();
    ux.frameEnd(raw, pace?.paced ?? false);

    cityState.frames++;
    bootGone ||= !document.getElementById('boot'); // 부팅 오버레이는 한 번 사라지면 돌아오지 않는다
    cityState.powered = ux.powered && bootGone;
    cityState.ui = ux.uiState;
    cityState.lod0Pending = (ctx.world?.pending ?? ctx.buildings?.lod0Pending)?.() ?? 0;
    window.__city = cityState;
  };
}

async function boot(): Promise<void> {
  loader.stage('setup', BOOT_WEIGHTS.setup);
  await nextFrame();

  const container = document.getElementById('app');
  if (!container) throw new Error('#app container missing');

  const renderer = createRenderer();
  const autoTier = tierFromRenderer(rendererName(renderer), navigator.maxTouchPoints > 1);
  if (!manualQuality) quality = autoTier;
  renderer.setSize(viewWidth(), viewHeight()); // 픽셀 비율은 ux/perf가 정한다
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = NIGHT.toneMappingExposure; // 이후 노출은 lighting 소유
  // 셰이더 오류 검사는 첫 사용 때 드라이버를 막는다(M4에서 약 500 ms). 개발, 자동화, ?debug에서만 켠다.
  renderer.debug.checkShaderErrors = import.meta.env.DEV || navigator.webdriver || debug;
  renderer.domElement.id = 'city-canvas'; // 테스트와 스크립트가 이 id로 찾는다
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const { camera, controls } = createView(renderer);

  const gui = await createGui(debug && !query.nogui);
  gui.close();

  const resizeHandlers: ((w: number, h: number) => void)[] = [];
  const qualityHandlers: ((q: Quality) => void)[] = []; // ux가 env.quality를 바꾼 뒤 호출한다
  const resize = (): void => {
    const w = viewWidth();
    const h = viewHeight();
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    for (const fn of resizeHandlers) fn(w, h);
  };
  window.addEventListener('resize', resize); // 부팅이 비동기라 컴파일 중에도 창이 바뀔 수 있다

  const ctx: Ctx = {
    scene,
    camera,
    renderer,
    controls,
    gui,
    CITY,
    LAYOUT,
    debug: { nan: uxQuery.nan },
    env: initialEnv(),
    render: () => renderer.render(scene, camera),
    requestShadowUpdate: () => {
      renderer.shadowMap.needsUpdate = true;
    },
    onResize: (fn) => {
      resizeHandlers.push(fn);
    },
    onQuality: (fn) => {
      qualityHandlers.push(fn);
      return () => {
        const i = qualityHandlers.indexOf(fn);
        if (i >= 0) qualityHandlers.splice(i, 1);
      };
    },
  };

  const ux = initUx(ctx, {
    ...(query.cam ? { cam: query.cam } : {}),
    resize,
    manualQuality: manualQuality !== null,
    autoTier,
    emitQuality: (q) => {
      for (const fn of [...qualityHandlers]) fn(q);
    },
  });
  if (!real)
    loader.detail(
      'buildings',
      `건물 ${LAYOUT.buildings.length.toLocaleString('ko-KR')}동 조립 완료`,
    );

  // 순서가 중요하다: lighting이 env를 먼저 계산하고 나머지가 같은 프레임에 읽는다.
  const modules: (readonly [name: string, instance: CityModuleInstance])[] = [];
  for (const [name, weight, get] of MODULES) {
    loader.stage(name, weight);
    await nextFrame();
    prepareWhileWaiting(name, ctx.env.quality);
    await awaitPrebuilt(name, LAYOUT); // 워커가 아직 만드는 중인 이 모듈 데이터(지형 형상)나 부팅 청크를 기다린다
    const mod = get();
    if (!mod) continue;
    try {
      const instance = mod.init(ctx);
      modules.push([name, instance]);
      await instance.ready?.((text) => loader.detail(name, text));
    } catch (err) {
      ux.dispose(); // 늦게 도착한 UI 청크가 오류 화면 위에 컨트롤을 붙이지 않게
      loader.fail(name, err);
      throw err;
    }
  }

  loader.stage('compile', BOOT_WEIGHTS.compile);
  await nextFrame();
  await warmUp(scene, camera, renderer);

  loader.stage('first-frame', BOOT_WEIGHTS.firstFrame);

  const frame = createFrameLoop(ctx, modules, ux);
  resize(); // init 중 등록된 resize 핸들러를 현재 크기에 맞춘다
  frame();
  await nextFrame();

  ux.powerOn();
  renderer.setAnimationLoop(frame);
  await loader.done();
  // performance.now()는 내비게이션부터의 시간, 곧 방문자가 기다린 시간이다.
  report({ result: 'ready', readyMs: performance.now() }, ctx.env.quality);
}

function report(boot: { result: 'ready' | 'error'; readyMs: number }, quality?: Quality): void {
  import('./ux/analytics')
    .then((a) => {
      a.startAnalytics(boot);
      bindTrack(a.track);
      if (quality && quality !== 'ci') a.track('quality_tier', { tier: quality });
    })
    .catch(() => undefined); // 통계는 선택 사항이다
}

// LAYOUT이 공개된 뒤 src/boot.ts가 호출한다. loader.fail은 멱등이라 같은 실패를 두 번 기록하지 않는다.
export function start(): void {
  boot().catch((err: unknown) => {
    loader.fail('boot', err);
    report({ result: 'error', readyMs: performance.now() });
  });
}
