import { describe, expect, it } from 'vitest';
import { WAVE_TILE, bankProfile, boxBlur3, waveTile } from '../src/terrain/riverMap';
import { BANK_COLS } from '../src/terrain/riverMapSpec';

describe('river map', () => {
  it('keeps flat areas and turns a hard edge into an even ramp', () => {
    const w = 9;
    const row = (x: number): number => (x < 4 ? 0 : 255);
    const src = Uint8Array.from({ length: w * 5 }, (_, i) => row(i % w));
    const out = boxBlur3(boxBlur3(src, w, 5), w, 5);
    const mid = Array.from(out.subarray(w * 2, w * 3));
    expect(mid[0]).toBe(0);
    expect(mid[w - 1]).toBe(255);
    for (let x = 1; x < w; x++) expect(mid[x]).toBeGreaterThanOrEqual(mid[x - 1] as number);
    expect((mid[3] as number) + (mid[4] as number)).toBeCloseTo(255, -1);
  });

  it('makes a wave tile that repeats without a seam', () => {
    const t = waveTile();
    const n = WAVE_TILE;
    const step = (x0: number, x1: number): number => {
      let d = 0;
      for (let y = 0; y < n; y++)
        d += Math.abs((t[(y * n + x0) * 4] as number) - (t[(y * n + x1) * 4] as number));
      return d / n;
    };
    expect(step(n - 1, 0)).toBeLessThan(1.5 * step(100, 101) + 1);
  });

  it('finds riverside buildings on both banks', () => {
    const p = bankProfile();
    for (const side of [0, 1]) {
      const cols = Array.from(
        { length: BANK_COLS },
        (_, c) => p[(side * BANK_COLS + c) * 2] as number,
      );
      expect(cols.filter((h) => h > 0).length).toBeGreaterThan(BANK_COLS * 0.3);
    }
  });
});
