import type { Env, Weather } from '../core/types';
import { WEATHER, WEATHERS, isWeather, weatherOf } from '../core/weather';
import { segmentedArrows, type On } from './dom';
import { track } from './track';

export function weatherStep(env: Pick<Env, 'clearTarget' | 'rainTarget'>): number {
  return WEATHERS.indexOf(weatherOf(env.clearTarget, env.rainTarget));
}

// 날씨 버튼은 ux 소유인 env.clearTarget과 rainTarget만 쓴다. lighting과 atmosphere가 clear와 rain을 그쪽으로 옮긴다
const LABEL: Readonly<Record<Weather, string>> = {
  clear: '맑음',
  overcast: '흐림, 약한 비',
  rain: '비',
};

export function nextWeather(w: Weather): Weather {
  return WEATHERS[(WEATHERS.indexOf(w) + 1) % WEATHERS.length] ?? 'clear';
}

// 패널의 단계 버튼과 시간 막대의 날씨 버튼(누를 때마다 다음 날씨)이 같은 상태를 보여 준다
export function wireWeather(env: Env, on: On, panel: HTMLElement | null): void {
  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-weather]'));
  const quick = document.getElementById('tl-weather');
  const render = (): void => {
    const step = weatherStep(env);
    buttons.forEach((b, i) => b.setAttribute('aria-checked', String(i === step)));
    const w = WEATHERS[step] ?? 'overcast';
    quick?.setAttribute('data-state', w);
    quick?.setAttribute('aria-label', `날씨 바꾸기, 지금 ${LABEL[w]}`);
  };
  const set = (w: Weather): void => {
    env.clearTarget = WEATHER[w].clear;
    env.rainTarget = WEATHER[w].rain;
    render();
    track('weather_set', { weather: w });
  };
  for (const b of buttons) {
    on(b, 'click', () => {
      const w = b.dataset.weather ?? null;
      if (isWeather(w)) set(w);
    });
  }
  on(quick, 'click', () => set(nextWeather(weatherOf(env.clearTarget, env.rainTarget))));
  segmentedArrows(on, panel?.querySelector('.segmented') ?? null, buttons, () => weatherStep(env));
  render();
}
