import { describe, expect, it } from 'vitest';
import { shoreDistance } from '../src/world/ground/build';
import { WATER_TOWERS, pickTowers, waveSlopes, type WaterTower } from '../src/world/ground/water';

const tower = (x: number, top: number): WaterTower => ({
  x,
  z: 0,
  half: 20,
  base: 10,
  top,
  color: 0xffffff,
});

describe('pickTowers', () => {
  it('prefers the towers that look largest from the camera', () => {
    const near = tower(300, 310);
    const far = tower(6000, 310);
    const low = tower(300, 40);
    expect(pickTowers([far, low, near], 0, 0, 2)).toEqual([near, low]);
  });

  it('never exceeds the shader array', () => {
    const many = Array.from({ length: 60 }, (_, i) => tower(i * 100, 200));
    expect(pickTowers(many, 0, 0)).toHaveLength(WATER_TOWERS);
  });
});

describe('shoreDistance', () => {
  it('ignores the edges where the tile cuts the river', () => {
    const frame = shoreDistance([[0, 100, 512, 100, 512, 512, 0, 512]]);
    expect(frame(1, 130)[0]).toBeCloseTo(30);
    expect(frame(256, 511)[0]).toBe(60);
  });
});

describe('waveSlopes', () => {
  it('wraps without a seam and leans no way on average', () => {
    const w = waveSlopes();
    const n = Math.sqrt(w.length / 4);
    let sum = 0;
    let jump = 0;
    for (let i = 0; i < n * n; i++) sum += w[i * 4]!;
    for (let y = 0; y < n; y++) {
      jump = Math.max(jump, Math.abs(w[y * n * 4]! - w[(y * n + n - 1) * 4]!));
    }
    expect(sum / (n * n)).toBeCloseTo(127.5, 0);
    expect(jump).toBeLessThan(50);
  });
});
