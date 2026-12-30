import { describe, expect, it } from 'vitest';
import { WEATHER } from '../src/core/weather';
import { LODS, sewOutfit } from '../src/neon/peopleBodies';
import { OUTFITS } from '../src/neon/peopleOutfits';
import { Part, plainKit } from '../src/neon/peopleSewing';
import { umbrellaShare } from '../src/neon/walkerMotion';

describe('우산', () => {
  it('맑으면 아무도 펴지 않고, 흐림의 약한 비에는 절반, 비에는 대부분이 편다', () => {
    expect(umbrellaShare(WEATHER.clear.rain)).toBe(0);
    expect(umbrellaShare(WEATHER.overcast.rain)).toBeCloseTo(0.5);
    expect(umbrellaShare(WEATHER.rain.rain)).toBeGreaterThan(0.85);
    for (let r = 0; r < 1; r += 0.05)
      expect(umbrellaShare(r + 0.05)).toBeGreaterThan(umbrellaShare(r));
  });

  it('펼친 지름은 1.1 m를 넘지 않고 머리 위에 있다', () => {
    const o = OUTFITS[0];
    if (!o) throw new Error('옷 없음');
    for (let lod = 0; lod < LODS; lod++) {
      const B = sewOutfit(o, plainKit(), lod);
      let seen = 0;
      B.part.forEach((part, i) => {
        if (part !== Part.umbrella) return;
        seen++;
        expect(Math.hypot(B.pos[i * 3] ?? 0, B.pos[i * 3 + 2] ?? 0)).toBeLessThanOrEqual(0.55);
        expect(B.pos[i * 3 + 1]).toBeGreaterThan(1.8);
      });
      expect(seen).toBeGreaterThan(0);
    }
  });
});
