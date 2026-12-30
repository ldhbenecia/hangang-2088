import { smoothstep } from '../city/math';
import type { CameraPreset } from '../core/query';
import { SITE } from '../core/site';
import type { Ctx, Quality } from '../core/types';
import { createCameraRig } from './cameraRig';
import { createHud } from './hud';
import { reducedMotion } from '../core/reducedMotion';
import { nextFrame } from './loader';
import type { UserTier } from './quality';
import { createPerf } from './perf';
import { LAYOUT, placeAt, riverSignedDistance, riversideHalfAt, zoneAt } from '../city/layout';
import { startPose } from './presets';
import { parseUxQuery } from './query';
import type { Ui } from './ui';

export { createLoader, nextFrame } from './loader';
export { parseUxQuery } from './query';

export interface Ux {
  beforeUpdate(dt: number, elapsed: number): void;
  afterUpdate(dt: number, elapsed: number): void;
  frameStart(): void;
  frameEnd(dt: number, paced: boolean): void; // paced: 일부러 늦춘 프레임
  powerOn(): void;
  readonly powered: boolean;
  readonly cameraMoving: boolean; // 비행, 시네마틱처럼 입력 없이도 움직이는 모드
  readonly uiState: 'loading' | 'ready' | 'failed';
  dispose(): void;
}

interface UxOptions {
  cam?: CameraPreset;
  resize: () => void;
  manualQuality: boolean; // ?quality= 또는 저장된 선택이면 자동 조절이 건드리지 않는다
  autoTier: UserTier; // 자동으로 되돌릴 때 쓰는 렌더러 기반 추정
  emitQuality: (q: Quality) => void;
}

const POWER_S = 1.2; // 초

export function initUx(ctx: Ctx, opts: UxOptions): Ux {
  const q = parseUxQuery(window.location.search);
  const reduceMotion = reducedMotion();
  const { initial, deterministic } = startPose(q, opts.cam);
  const hud = createHud({
    visible: q.hud,
    onDeselect: () => rig.select(null),
    onModeExit: () => {
      if (rig.mode === 'fly') rig.setFly(false);
      else if (rig.mode === 'cinematic') rig.setCinematic(false);
    },
  });
  const rig = createCameraRig(ctx, {
    initial,
    dollyIn: !deterministic,
    idleCinematic: !deterministic,
    hud,
  });
  const perf = createPerf(ctx, {
    overlay: q.stats,
    resize: opts.resize,
    manual: opts.manualQuality,
    autoTier: opts.autoTier,
    emitQuality: opts.emitQuality,
  });
  // UI 청크가 붙은 뒤에야 powered로 친다: 테스트와 스크립트가 전체 UI를 보게.
  let ui: Ui | null = null;
  let uiState: 'loading' | 'ready' | 'failed' = 'loading';
  let disposed = false;
  const hudRoot = document.getElementById('hud');
  const setUiState = (state: typeof uiState): void => {
    uiState = state;
    // style.css가 로딩 중엔 정적 컨트롤을 흐리게, 실패하면 숨긴다(핸들러 없는 버튼 방지).
    if (hudRoot) hudRoot.dataset.ui = state;
    const toggle = document.getElementById('panel-toggle');
    toggle?.toggleAttribute('aria-disabled', state !== 'ready');
    toggle?.toggleAttribute('inert', state !== 'ready'); // pointer-events만으로는 키보드 입력이 막히지 않는다
    document.getElementById('timeline')?.toggleAttribute('inert', state !== 'ready');
  };
  setUiState('loading');
  // 한 번 재시도: 불안정한 네트워크나 배포를 넘긴 탭이 해시 청크를 놓칠 수 있다.
  const loadUi = (): Promise<typeof import('./ui')> => import('./ui').catch(() => import('./ui'));
  // ?stats 훅도 UI와 같이 붙여 powered가 되면 window.__hangang이 있다
  const loadStats = (): Promise<typeof import('./statsHooks') | null> =>
    q.stats ? import('./statsHooks').catch(() => import('./statsHooks')) : Promise.resolve(null);
  let statsHooks: ReturnType<typeof import('./statsHooks').installStatsHooks> | null = null;
  void nextFrame()
    .then(() => Promise.all([loadUi(), loadStats()]))
    .then(([m, stats]) => {
      if (disposed) return;
      statsHooks = stats?.installStatsHooks(ctx, rig, perf) ?? null;
      ui = m.createUi(ctx, rig, hud, perf);
      setUiState('ready');
    })
    .catch((err: unknown) => {
      console.error('UI chunk failed to load', err);
      setUiState('failed');
    });

  const markZone = (x: number, z: number): void => {
    const zone = zoneAt(x, z);
    // zoneAt은 어느 폴리곤에도 없으면 riverside를 돌려준다: 실제 강 띠 위일 때만 한강.
    const onRiver =
      zone.kind === 'riverside' && Math.abs(riverSignedDistance(x, z)) <= riversideHalfAt(x);
    const place = placeAt(LAYOUT, x, z)?.name;
    hud.setDistrict(place ?? (zone.kind !== 'riverside' ? zone.name : onRiver ? '한강' : ''));
    ui?.markDistrict(zone.kind === 'riverside' ? '' : zone.id);
  };

  let districtFor = 0;
  let power: { t: number } | null = null;
  let powered = false;
  return {
    get powered() {
      return powered && uiState === 'ready';
    },
    get uiState() {
      return uiState;
    },
    powerOn() {
      ctx.env.powerOn = 0;
      power = { t: 0 };
    },
    get cameraMoving() {
      return rig.mode !== 'orbit';
    },
    beforeUpdate(dt, t) {
      if (power) {
        power.t += dt;
        const dur = reduceMotion ? 0.4 : POWER_S;
        ctx.env.powerOn = smoothstep(0, dur, power.t);
        if (power.t >= dur) {
          power = null;
          powered = true;
          if (!deterministic) hud.showHint(); // 힌트 7초는 점등 뒤 시작: 느린 기기에선 점등만 수 초 걸린다
        }
      }
      rig.update(dt, t);
    },
    afterUpdate(dt) {
      hud.update(ctx.env.timeOfDay);
      ui?.update();
      districtFor -= dt;
      if (districtFor <= 0) {
        districtFor = 0.5;
        const t = rig.debug().target;
        if (SITE) {
          const p = ctx.camera.position;
          const height = p.y - SITE.groundHeight(p.x, p.z);
          hud.setDistrict(ui?.title(t.x, t.z, height) ?? SITE.placeName(t.x, t.z));
        } else markZone(t.x, t.z);
      }
      statsHooks?.afterUpdate();
    },
    frameStart() {
      perf.frameStart();
    },
    frameEnd(dt, paced) {
      perf.frameEnd(dt, paced);
    },
    dispose() {
      disposed = true;
      ui?.dispose();
      rig.dispose();
      hud.dispose();
      perf.dispose();
      statsHooks?.dispose();
    },
  };
}
