import { reducedMotion } from '../core/reducedMotion';
import {
  activeSegment,
  createProgress,
  finish,
  formatPercent,
  progressFraction,
  startStage,
  type ProgressState,
} from './progress';

interface Loader {
  stage(name: string, weight: number): void;
  detail(name: string, text: string): void;
  done(): Promise<void>;
  fail(stage: string, err: unknown): void;
}

const TOTAL_WEIGHT = 100;
const SEGMENTS = 20;
const LOG_LINES = 4;

const STAGE_TEXT: Record<string, [running: string, done: string]> = {
  setup: ['도시 측량 중…', '지형 측량 완료'],
  lighting: ['하늘 보정 중…', '하늘 보정 완료'],
  terrain: ['한강 수위 측정 중…', '한강 수위 안정'],
  buildings: ['건물 조립 중…', '건물 조립 완료'],
  world: ['서울 지도 펼치는 중…', '서울 지도 준비 완료'],
  infra: ['고가도로 연결 중…', '고가도로 연결 완료'],
  neon: ['네온 배선 중…', '네온 점등 대기'],
  atmosphere: ['대기 생성 중…', '대기 생성 완료'],
  compile: ['셰이더 예열 중…', '셰이더 예열 완료'],
  'first-frame': ['첫 프레임 렌더 중…', '전력 투입'],
};

export function createLoader(root: HTMLElement | null = document.getElementById('boot')): Loader {
  let state: ProgressState = createProgress();
  const details = new Map<string, string>();
  const fill = root?.querySelector<HTMLElement>('.boot-fill') ?? null;
  const cursor = root?.querySelector<HTMLElement>('.boot-cursor') ?? null;
  const pct = root?.querySelector<HTMLElement>('.boot-pct') ?? null;
  const bar = root?.querySelector<HTMLElement>('.boot-bar') ?? null;
  const log = root?.querySelector<HTMLElement>('.boot-log') ?? null;
  let failed = false;
  let running: HTMLElement | null = null;

  const render = (): void => {
    const f = progressFraction(state, TOTAL_WEIGHT);
    // transform만 써야 동기 init이 스레드를 막는 동안에도 CSS 전환이 움직인다.
    if (fill) fill.style.transform = `scaleX(${f})`;
    if (cursor) cursor.style.transform = `translateX(${activeSegment(f, SEGMENTS) * 100}%)`;
    if (pct) pct.textContent = formatPercent(f);
    bar?.setAttribute('aria-valuenow', String(Math.round(f * 100)));
    if (root) root.dataset.progress = String(Math.round(f * 100));
  };

  const setLine = (li: HTMLElement, tag: 'OK' | '..' | 'ERR', text: string): void => {
    li.dataset.tag = tag;
    li.replaceChildren(
      Object.assign(document.createElement('b'), { textContent: `[${tag}]` }),
      ` ${text}`,
    );
  };
  const line = (tag: 'OK' | '..' | 'ERR', text: string): HTMLElement | null => {
    if (!log) return null;
    const li = document.createElement('li');
    setLine(li, tag, text);
    log.append(li);
    while (log.children.length > LOG_LINES) log.firstElementChild?.remove();
    log.classList.remove('push');
    log.getBoundingClientRect(); // 강제 리플로우로 애니메이션을 다시 시작한다
    log.classList.add('push');
    return li;
  };

  const closeRunning = (): void => {
    const name = state.stages[state.current]?.name;
    if (!running || name === undefined) return;
    const done = STAGE_TEXT[name]?.[1] ?? `${name} 완료`;
    const extra = details.get(name);
    setLine(running, 'OK', extra ?? done);
    running = null;
  };

  render();
  return {
    stage(name, weight) {
      if (failed) return;
      performance.mark(`boot:${name}`); // `npm run perf`가 읽는다
      closeRunning();
      state = startStage(state, name, weight);
      running = line('..', STAGE_TEXT[name]?.[0] ?? `${name}…`);
      render();
    },
    detail(name, text) {
      if (details.get(name) === text) return;
      details.set(name, text);
      if (running && state.stages[state.current]?.name === name) setLine(running, '..', text);
    },
    async done() {
      if (failed) return;
      performance.mark('boot:interactive');
      closeRunning();
      state = finish(state);
      render();
      if (!root) return;
      const reduce = reducedMotion();
      root.classList.add('is-done');
      await wait(reduce ? 0 : 260);
      root.classList.add('is-leaving');
      await wait(reduce ? 200 : 720);
      root.remove();
    },
    fail(stage, err) {
      // 한 번만 보고: 모듈 실패는 다시 던져져 main의 boot().catch에도 닿는다.
      if (failed) return;
      failed = true;
      console.error(`[boot] ${stage} failed`, err);
      root?.classList.add('is-error');
      if (running) {
        setLine(running, 'ERR', stage);
        running = null;
      } else {
        line('ERR', stage);
      }
    },
  };
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

// rAF 두 번으로 로더 갱신이 그려지게 한다. rAF가 없는 백그라운드 탭에서는 타임아웃이 대신한다.
export function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, 120);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        clearTimeout(t);
        resolve();
      }),
    );
  });
}
