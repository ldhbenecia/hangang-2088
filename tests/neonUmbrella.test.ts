import { describe, expect, it } from 'vitest';
import { WEATHER } from '../src/core/weather';
import { Part, nearPedestrianGeometry, pedestrianGeometry } from '../src/neon/pedestrianBody';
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
    for (const g of [pedestrianGeometry(), nearPedestrianGeometry()]) {
      const [pos, part] = [g.getAttribute('position'), g.getAttribute('aPart')];
      let seen = 0;
      for (let i = 0; i < pos.count; i++) {
        if (part.getX(i) !== Part.umbrella) continue;
        seen++;
        expect(Math.hypot(pos.getX(i), pos.getZ(i))).toBeLessThanOrEqual(0.55);
        expect(pos.getY(i)).toBeGreaterThan(1.8);
      }
      expect(seen).toBeGreaterThan(0);
    }
  });
});
