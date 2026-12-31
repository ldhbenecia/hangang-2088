import { Vector3 } from 'three';
import { SITE } from '../core/site';
import { DEFAULT_WORLD } from '../core/worldFlag';
import type { Ctx } from '../core/types';
import type { CameraRig } from './cameraRig';
import type { Hud } from './hud';
import { createMinimap } from './minimap';
import type { Perf } from './perf';
import { districtViewById } from './presets';
import { listen } from './dom';
import { buildDistrictChips, buildLandmarkChips, buildPresetChips } from './panelChips';
import { otherWorld } from './query';
import { wireQuality } from './panelQuality';
import { wireTimeline } from './panelTimeline';
import { wireWeather } from './panelWeather';

export { weatherStep } from './panelWeather';

interface Controls {
  update(): void;
  markDistrict(id: string): void; // ''이면 표시 없음
  dispose(): void;
}

export function createControls(ctx: Ctx, rig: CameraRig, hud: Hud, perf: Perf): Controls {
  const { env } = ctx;
  const toggle = document.getElementById('panel-toggle');
  const panel = document.getElementById('panel');
  const chipsRoot = document.getElementById('preset-chips');
  const swCine = document.getElementById('sw-cinematic');
  const swFly = document.getElementById('sw-fly');
  const openHelp = document.getElementById('open-help');
  const cleanup: (() => void)[] = [];
  const on = listen(cleanup);

  const hudRoot = document.getElementById('hud');
  // style.css의 compact 규칙과 같은 기준.
  const compact = window.matchMedia('(max-width: 640px), (max-height: 520px)');
  // 아래에 더 있으면 끝을 흐리게 해 스크롤할 수 있음을 알린다(폰에서는 패널이 58dvh에서 잘린다).
  const markMore = (): void => {
    if (!panel || panel.hidden) return;
    panel.dataset.more = String(panel.scrollTop + panel.clientHeight < panel.scrollHeight - 2);
  };
  const setPanel = (open: boolean, focus = false): void => {
    if (!panel || !toggle) return;
    if (open) hud.toggleHelp(false);
    panel.hidden = !open;
    markMore();
    if (hudRoot) hudRoot.dataset.panel = open ? 'open' : 'closed';
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? '도시 설정 닫기' : '도시 설정 열기');
    if (open && focus) panel.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
  };
  on(toggle, 'click', (e) => setPanel(panel ? panel.hidden !== false : false, e.detail === 0));
  on(panel, 'scroll', markMore, { passive: true });
  on(panel, 'toggle', markMore, { capture: true }); // details를 펼치고 접을 때
  on(window, 'resize', markMore);
  // 캡처 단계: 리그의 Esc(선택 해제, 비행 종료)보다 패널 닫기가 먼저다.
  on(
    window,
    'keydown',
    (e) => {
      if (e.code !== 'Escape' || !panel || panel.hidden !== false) return;
      e.stopImmediatePropagation();
      setPanel(false);
      toggle?.focus({ preventScroll: true });
    },
    { capture: true },
  );
  on(ctx.renderer.domElement, 'pointerdown', () => setPanel(false));
  cleanup.push(
    hud.onCard((open) => {
      // 패널에서 작업 중이면 닫지 않는다. 카드는 패널 뒤에서 기다린다(style.css).
      if (open && compact.matches && !panel?.contains(document.activeElement)) setPanel(false);
    }),
    hud.onHelp((open) => {
      if (open) setPanel(false);
    }),
    () => {
      if (hudRoot) delete hudRoot.dataset.panel;
    },
  );
  on(openHelp, 'click', () => {
    setPanel(false);
    hud.toggleHelp(true);
  });

  wireWeather(env, on, panel);
  const presetChips = buildPresetChips(chipsRoot, rig, on);
  const goDistrict = (id: string): void => {
    rig.goDistrict(id);
    if (compact.matches) setPanel(false);
  };

  const goLandmark = (id: string): void => {
    rig.goLandmark(id);
    if (compact.matches) setPanel(false);
  };

  const viewDir = new Vector3();
  const minimapCanvas = document.getElementById('minimap');
  const minimap =
    minimapCanvas instanceof HTMLCanvasElement && !SITE // 새 세계의 지도와 칩은 world/index.ts가 채운다
      ? createMinimap(
          minimapCanvas,
          goDistrict,
          (id) => districtViewById(id) !== undefined,
          goLandmark,
        )
      : null;
  if (minimap) cleanup.push(() => minimap.dispose());
  const districtRoot = document.getElementById('district-chips');
  const districtGroup = document.getElementById('district-group');
  // 휴대폰에서는 긴 목록이 도시를 가리므로 접은 채 시작한다.
  if (districtGroup instanceof HTMLDetailsElement && compact.matches) districtGroup.open = false;
  const districtChips = buildDistrictChips(SITE ? null : districtRoot, goDistrict, on);
  cleanup.push(() => districtChips.dispose());
  const landmarkGroup = document.getElementById('landmark-group');
  if (landmarkGroup instanceof HTMLDetailsElement && compact.matches) landmarkGroup.open = false;
  if (landmarkGroup && SITE) landmarkGroup.hidden = true;
  const landmarkChips = buildLandmarkChips(
    SITE ? null : document.getElementById('landmark-chips'),
    goLandmark,
    on,
  );
  cleanup.push(() => landmarkChips.dispose());

  const swAnalytics = document.getElementById('sw-analytics');
  let disposed = false;
  cleanup.push(() => {
    disposed = true;
  });
  // 광고 차단기가 통계 청크를 막아도 나머지 UI는 떠야 한다. 막히면 보내는 것도 없어 스위치를 숨긴 채 둔다
  if (swAnalytics) {
    import('./analytics')
      .then((a) => {
        // DNT/GPC 방문자는 보내는 것이 없으므로 스위치를 숨긴다.
        if (disposed || !a.analyticsConfigured() || a.privacySignal()) return;
        swAnalytics.hidden = false;
        let sending = !a.readOptOut(a.storage());
        swAnalytics.setAttribute('aria-checked', String(sending));
        on(swAnalytics, 'click', () => {
          sending = !sending;
          a.setAnalyticsOptOut(!sending);
          swAnalytics.setAttribute('aria-checked', String(sending));
        });
      })
      .catch(() => undefined);
  }

  on(swCine, 'click', () => {
    rig.setCinematic(rig.mode !== 'cinematic');
    if (rig.mode === 'cinematic') setPanel(false);
  });
  const swWorld = document.getElementById('sw-world');
  swWorld?.setAttribute('aria-checked', String(SITE !== null));
  const worldText = swWorld?.querySelector('.switch-text');
  if (worldText && DEFAULT_WORLD === 'real') worldText.textContent = '실제 지도'; // 기본이 되면 시범이 아니다
  on(swWorld, 'click', () => {
    location.search = otherWorld(location.search, env.timeLocked ? env.timeOfDay : null);
  });
  on(swFly, 'click', () => {
    rig.setFly(rig.mode !== 'fly');
    if (rig.mode === 'fly') setPanel(false);
  });

  const timeline = wireTimeline(env, on);
  let lastMode = '';
  const quality = wireQuality(perf, on);

  return {
    markDistrict(id) {
      districtChips.mark(id);
    },
    update() {
      if (minimap && panel?.hidden === false) {
        ctx.camera.getWorldDirection(viewDir);
        minimap.update(ctx.camera.position.x, ctx.camera.position.z, viewDir.x, viewDir.z);
      }
      timeline.update();
      if (rig.mode !== lastMode) {
        lastMode = rig.mode;
        swCine?.setAttribute('aria-checked', String(rig.mode === 'cinematic'));
        swFly?.setAttribute('aria-checked', String(rig.mode === 'fly'));
      }
      presetChips.update();
      quality.render();
    },
    dispose() {
      for (const fn of cleanup) fn();
      presetChips.dispose();
    },
  };
}
