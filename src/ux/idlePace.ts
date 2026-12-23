// 보고만 있을 때는 30 fps로 그려 발열과 전력을 줄인다. 시각은 모두 rAF 시각(ms)
export const IDLE_AFTER_MS = 20_000;
const IDLE_FRAME_MS = 1000 / 30;
const JITTER_MS = 4; // rAF 시각이 조금 일찍 와도 한 프레임을 더 거르지 않게

export interface IdlePace {
  input(now: number): void;
  idle(now: number): boolean;
  draw(now: number): boolean; // false면 이 프레임을 건너뛴다
}

export function createIdlePace(start: number): IdlePace {
  let lastInput = start;
  let lastDraw = -Infinity;
  const idle = (now: number): boolean => now - lastInput >= IDLE_AFTER_MS;
  return {
    input(now) {
      lastInput = Math.max(lastInput, now);
    },
    idle,
    draw(now) {
      if (idle(now) && now - lastDraw < IDLE_FRAME_MS - JITTER_MS) return false;
      lastDraw = now;
      return true;
    },
  };
}

const INPUTS = ['pointermove', 'pointerdown', 'wheel', 'keydown', 'touchstart', 'focus'] as const;

// 자동화된 브라우저(e2e, 스크린샷, perf)는 프레임 수를 세므로 늦추지 않는다
export function watchIdle(): IdlePace | null {
  if (navigator.webdriver) return null;
  const pace = createIdlePace(performance.now());
  const onInput = (): void => {
    pace.input(performance.now());
  };
  for (const type of INPUTS)
    window.addEventListener(type, onInput, { capture: true, passive: true });
  return pace;
}
