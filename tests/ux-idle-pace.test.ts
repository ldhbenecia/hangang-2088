import { describe, expect, it } from 'vitest';
import { IDLE_AFTER_MS, createIdlePace, type IdlePace } from '../src/ux/idlePace';

function drawn(pace: IdlePace, from: number, seconds: number, hz: number): number {
  let n = 0;
  for (let i = 0; i < seconds * hz; i++) if (pace.draw(from + (i * 1000) / hz)) n++;
  return n;
}

describe('idle pace', () => {
  it('draws every frame until 20 s pass without input', () => {
    expect(drawn(createIdlePace(0), 0, 19, 60)).toBe(19 * 60);
  });

  it.each([60, 120])('settles at 30 fps on a %i Hz screen', (hz) => {
    const n = drawn(createIdlePace(0), IDLE_AFTER_MS, 10, hz);
    expect(n).toBeGreaterThanOrEqual(299);
    expect(n).toBeLessThanOrEqual(301);
  });

  it('draws the very next frame after input', () => {
    const pace = createIdlePace(0);
    const t = IDLE_AFTER_MS + 1000;
    expect(pace.draw(t)).toBe(true);
    expect(pace.draw(t + 16)).toBe(false);
    pace.input(t + 20);
    expect(pace.draw(t + 32)).toBe(true);
    expect(pace.draw(t + 48)).toBe(true);
  });
});
