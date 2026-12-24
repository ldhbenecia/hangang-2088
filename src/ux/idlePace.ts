// ?idlefps=30: 보고만 있을 때 덜 자주 그려 발열과 전력을 줄인다. 시각은 모두 rAF 시각(ms)
export const IDLE_AFTER_MS = 20_000;
const JITTER_MS = 4; // rAF 시각이 조금 일찍 와도 한 프레임을 더 거르지 않게

export interface IdlePace {
  input(now: number): void;
  draw(now: number, cameraMoving?: boolean): boolean; // false면 이 프레임을 건너뛴다
  readonly paced: boolean; // 마지막 draw가 늦춘 상태였다
}

export function createIdlePace(start: number, fps: number): IdlePace {
  const frameMs = 1000 / fps;
  let lastInput = start;
  let lastDraw = -Infinity;
  let paced = false;
  return {
    input(now) {
      lastInput = Math.max(lastInput, now);
    },
    draw(now, cameraMoving = false) {
      paced = !cameraMoving && now - lastInput >= IDLE_AFTER_MS;
      if (paced && now - lastDraw < frameMs - JITTER_MS) return false;
      lastDraw = now;
      return true;
    },
    get paced() {
      return paced;
    },
  };
}

const INPUTS = ['pointermove', 'pointerdown', 'wheel', 'keydown', 'touchstart', 'focus'] as const;

export function watchIdle(fps: number | undefined): IdlePace | null {
  if (!fps) return null;
  const pace = createIdlePace(performance.now(), fps);
  const onInput = (): void => {
    pace.input(performance.now());
  };
  for (const type of INPUTS)
    window.addEventListener(type, onInput, { capture: true, passive: true });
  return pace;
}
