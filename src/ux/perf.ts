import type { Ctx, Quality } from '../core/types';
import { QualityController, type UserTier } from './quality';

export interface FrameStats {
  calls: number;
  triangles: number;
  programs: number;
  textures: number;
  geometries: number;
  fps: number;
  dpr: number;
  tier: string;
}

interface QualityChoice {
  tier: Quality;
  auto: boolean;
}

export interface Perf {
  // 고른 단계는 DPR 상한과 함께 즉시 적용하고 자동 조절을 끈다. 저장은 호출하는 쪽 몫이다.
  choose(choice: 'auto' | UserTier): void;
  quality(): QualityChoice;
  frameStart(): void;
  frameEnd(dt: number, paced?: boolean): void;
  stats(): FrameStats;
  dispose(): void;
}

export const LOW_DPR = 0.5;

interface PerfOptions {
  overlay: boolean;
  resize: () => void;
  manual: boolean; // 부팅 단계를 사용자가 골랐다(?quality=, 저장값)
  autoTier: UserTier; // 'auto'가 돌아갈 단계(렌더러 기반 추정)
  emitQuality: (q: Quality) => void; // env.quality가 바뀐 뒤에 호출된다
}

export function createPerf(ctx: Ctx, opts: PerfOptions): Perf {
  const { renderer, gui, env } = ctx;
  renderer.info.autoReset = false;
  const deviceDpr = (): number => window.devicePixelRatio || 1;
  const screenPx = (): number => window.screen.width * window.screen.height; // 창이 아니라 화면: iPad 분할 화면도 큰 화면 상한을 쓴다
  let device = deviceDpr();
  const controller =
    env.quality === 'ci'
      ? null
      : // 수동으로 만들지 않는다: quality.auto가 막아야 선택기가 다시 켤 수 있다.
        new QualityController(env.quality, device, false, undefined, screenPx());
  const startDpr = controller ? controller.state.dpr : LOW_DPR;
  renderer.setPixelRatio(startDpr);

  const last: FrameStats = {
    calls: 0,
    triangles: 0,
    programs: 0,
    textures: 0,
    geometries: 0,
    fps: 0,
    dpr: startDpr,
    tier: env.quality,
  };
  let acc = 0;
  let count = 0;

  const quality = {
    tier: env.quality as string,
    dpr: startDpr,
    auto: !!controller && !opts.manual,
    medianMs: 0,
  };
  const folder = gui.addFolder('Performance');
  const applyDpr = (v: number): void => {
    renderer.setPixelRatio(v);
    last.dpr = v;
    quality.dpr = v;
    opts.resize();
  };
  let pending: ReturnType<QualityController['step']> = null; // 캔버스 크기를 바꾸면 그림이 지워져, 그린 뒤에 정한 값은 다음 프레임을 그리기 전에 적용한다
  const applyChange = (change: ReturnType<QualityController['step']>): void => {
    pending = null;
    if (!change) return;
    if (change.dpr !== last.dpr) applyDpr(change.dpr);
    if (change.tierChanged) {
      env.quality = change.tier;
      quality.tier = change.tier;
      last.tier = change.tier;
      opts.emitQuality(change.tier);
    }
  };
  const followDevice = (): void => {
    if (!controller || deviceDpr() === device) return;
    device = deviceDpr();
    const change = controller.setDevice(device, screenPx());
    applyDpr(change?.dpr ?? last.dpr); // 해상도가 그대로여도 후처리의 MSAA 샘플 수는 화면 배율에 따라 달라진다
  };
  folder
    .add(quality, 'auto')
    .name('Auto quality')
    .listen()
    // 켜면 선택기의 'auto'와 같고, 끄면 마지막에 낮춘 단계가 아니라 부팅 단계(전체 DPR)로 간다.
    .onChange((on: boolean) => {
      if (!controller) return;
      if (on) {
        perf.choose('auto');
        return;
      }
      quality.auto = false;
      applyChange(controller.reset());
    });
  folder.add(quality, 'tier').name('Tier').listen().disable();
  folder.add(quality, 'dpr').name('DPR').listen().disable();
  folder.add(quality, 'medianMs').name('median frame (ms)').listen().disable();
  folder.close();

  const overlay = opts.overlay ? document.getElementById('hud-stats') : null;
  if (overlay) overlay.hidden = false;

  const perf: Perf = {
    choose(choice) {
      if (!controller) return;
      quality.auto = choice === 'auto';
      applyChange(controller.reset(choice === 'auto' ? opts.autoTier : choice));
    },
    quality() {
      return { tier: env.quality, auto: quality.auto };
    },
    // autoReset이 꺼져 있어 info가 후처리 패스까지 프레임 전체를 센다.
    frameStart() {
      applyChange(pending);
      followDevice();
      renderer.info.reset();
    },
    frameEnd(dt, paced = false) {
      const info = renderer.info;
      last.calls = info.render.calls;
      last.triangles = info.render.triangles;
      last.programs = info.programs?.length ?? 0;
      last.textures = info.memory.textures;
      last.geometries = info.memory.geometries;
      acc += dt;
      count++;
      if (acc >= 0.5) {
        last.fps = count / acc;
        acc = 0;
        count = 0;
        quality.medianMs = Math.round((controller?.medianMs ?? 0) * 10) / 10;
        if (overlay) {
          overlay.textContent =
            `fps   ${last.fps.toFixed(0).padStart(6)}\n` +
            `calls ${String(last.calls).padStart(6)}\n` +
            `tris  ${(last.triangles / 1000).toFixed(0).padStart(5)}k\n` +
            `prog  ${String(last.programs).padStart(6)}\n` +
            `tex   ${String(last.textures).padStart(6)}\n` +
            `geo   ${String(last.geometries).padStart(6)}\n` +
            `dpr   ${last.dpr.toFixed(2).padStart(6)}\n` +
            `tier  ${quality.tier.padStart(6)}`;
        }
      }
      if (!controller || !quality.auto) return;
      if (document.hidden || paced) return; // 숨은 탭과 일부러 늦춘 프레임은 GPU 성능을 말해 주지 않는다
      pending = controller.step(dt);
    },
    stats() {
      return { ...last };
    },
    dispose() {
      folder.destroy();
      if (overlay) overlay.hidden = true;
    },
  };
  return perf;
}
