import { describe, expect, it } from 'vitest';
import { DAY, NIGHT, SUNSET, paletteAt } from '../src/core/palette';
import { parseQuery } from '../src/core/query';
import { WEATHER, initialWeather, stepClear, weatherOf } from '../src/core/weather';

const lum = (c: readonly number[]): number => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;

describe('weather', () => {
  it('keeps the default overcast drizzle and reads ?weather and ?rain', () => {
    expect(initialWeather({})).toEqual({ clear: 0, rain: 0.35 });
    expect(initialWeather({ weather: 'clear' })).toEqual({ clear: 1, rain: 0 });
    expect(initialWeather({ weather: 'rain' })).toEqual({ clear: 0, rain: 1 });
    expect(initialWeather({ rain: 0.6 })).toEqual({ clear: 0, rain: 0.6 });
    expect(initialWeather({ weather: 'clear', rain: 0.2 })).toEqual({ clear: 1, rain: 0.2 });
    expect(parseQuery('?weather=clear').weather).toBe('clear');
    expect(parseQuery('?weather=sunny').weather).toBeUndefined();
  });

  it('maps targets back to the preset they came from', () => {
    for (const w of ['clear', 'overcast', 'rain'] as const) {
      expect(weatherOf(WEATHER[w].clear, WEATHER[w].rain)).toBe(w);
    }
  });

  it('eases clear toward its target and settles exactly', () => {
    let c = 0;
    for (let i = 0; i < 60 * 3; i++) c = stepClear(c, 1, 1 / 60);
    expect(c).toBeGreaterThan(0.75);
    expect(c).toBeLessThan(1);
    for (let i = 0; i < 60 * 30; i++) c = stepClear(c, 1, 1 / 60);
    expect(c).toBe(1);
  });

  it('clear palette: overcast unchanged at 0, bluer thinner day, same neon', () => {
    for (const t of [0, 0.25, 0.5, 0.76]) expect(paletteAt(t, 0)).toEqual(paletteAt(t));
    const noon = paletteAt(0.5, 1);
    expect(noon.fogDensity).toBeLessThan(DAY.fogDensity * 0.5);
    expect(noon.skyColor[2]).toBeGreaterThan(noon.skyColor[0] + 0.3);
    expect(noon.sunIntensity).toBeGreaterThan(DAY.sunIntensity);
    for (const t of [0, 0.5, 0.76]) {
      expect(paletteAt(t, 1).neonGain).toBe(paletteAt(t).neonGain);
      expect(paletteAt(t, 1).fogDensity).toBeLessThan(paletteAt(t).fogDensity);
    }
    expect(paletteAt(0, 1).stars).toBe(NIGHT.stars);
    expect(lum(paletteAt(0.78, 1).horizonColor)).toBeGreaterThan(0);
    expect(paletteAt(0.78, 1).sunIntensity).toBeGreaterThan(SUNSET.sunIntensity);
    const half = paletteAt(0.5, 0.5);
    expect(half.fogDensity).toBeCloseTo((paletteAt(0.5).fogDensity + noon.fogDensity) / 2, 10);
  });
});

describe('시간 막대 날씨 버튼', () => {
  it('맑음 → 흐림 → 비 → 맑음으로 돈다', async () => {
    const { nextWeather } = await import('../src/ux/panelWeather');
    expect(nextWeather('clear')).toBe('overcast');
    expect(nextWeather('overcast')).toBe('rain');
    expect(nextWeather('rain')).toBe('clear');
  });
});
