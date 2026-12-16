import { describe, expect, it } from 'vitest';
import { compileShown, idleSpots } from '../src/atmosphere/clouds';

describe('cloud searchlight slots', () => {
  it('start with zero beam strength so clouds draw no spot without the searchlight chunk', () => {
    const spots = idleSpots(3);
    expect(spots).toHaveLength(3);
    for (const s of spots) expect(s.toArray()).toEqual([0, 0, 0, 0]);
  });
});

describe('cloud warmup', () => {
  it('shows hidden clouds while the compile call runs, then restores the tier visibility', () => {
    const seen: boolean[] = [];
    let visible = false;
    const clouds = { setVisible: (v: boolean) => (visible = v) };
    const out = compileShown(
      clouds,
      () => {
        seen.push(visible);
        return 7;
      },
      () => clouds.setVisible(false),
    );
    expect(out).toBe(7);
    expect(seen).toEqual([true]);
    expect(visible).toBe(false);
  });

  it('restores visibility even when compile throws', () => {
    let visible = false;
    const clouds = { setVisible: (v: boolean) => (visible = v) };
    expect(() =>
      compileShown(
        clouds,
        () => {
          throw new Error('x');
        },
        () => clouds.setVisible(false),
      ),
    ).toThrow();
    expect(visible).toBe(false);
  });
});
