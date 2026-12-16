import { wrap01 } from '../city/math';
import { clockMinutes } from '../core/clock';
import type { Env } from '../core/types';
import { timePeriod } from './analytics';
import type { On } from './dom';
import { track } from './track';

// 사용자가 시간을 끌면 timeLocked를 켜고 timeOfDay를 쓴다(잠긴 동안 lighting은 시간을 진행하지 않는다).
export function wireTimeline(env: Env, on: On): { update(): void } {
  const play = document.getElementById('tl-play');
  const range = document.getElementById('tl-range');
  const ticks = document.querySelector('.tl-ticks');
  const input = range instanceof HTMLInputElement ? range : null;
  let scrubbing = false;
  const setTime = (t: number): void => {
    env.timeLocked = true;
    env.timeOfDay = wrap01(t);
  };
  on(input, 'input', () => {
    if (!input) return;
    setTime(Number(input.value) / 1440);
  });
  on(input, 'change', () => track('time_set', { period: timePeriod(env.timeOfDay), via: 'scrub' })); // 손을 뗄 때 한 번
  on(input, 'pointerdown', () => (scrubbing = true));
  on(window, 'pointerup', () => (scrubbing = false));
  on(window, 'pointercancel', () => (scrubbing = false));
  on(play, 'click', () => {
    env.timeLocked = !env.timeLocked;
    track('time_flow', { state: env.timeLocked ? 'pause' : 'play' });
  });
  on(ticks, 'click', (e) => {
    const b = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-time]');
    if (!b) return;
    setTime(Number(b.dataset.time));
    track('time_set', { period: timePeriod(env.timeOfDay), via: 'tick' });
  });

  let lastMins = -1;
  let lastLocked: boolean | null = null;
  return {
    update() {
      const mins = clockMinutes(env.timeOfDay);
      if (input && mins !== lastMins && !scrubbing) {
        lastMins = mins;
        input.value = String(mins);
        input.setAttribute('aria-valuetext', `${Math.floor(mins / 60)}시 ${mins % 60}분`);
      }
      if (play && env.timeLocked !== lastLocked) {
        lastLocked = env.timeLocked;
        play.setAttribute('aria-pressed', String(!env.timeLocked));
        play.setAttribute('aria-label', env.timeLocked ? '시간 흐르게 하기' : '시간 흐름 멈추기');
      }
    },
  };
}
