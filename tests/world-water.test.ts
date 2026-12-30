import { describe, expect, it } from 'vitest';
import { shoreDistance } from '../src/world/ground/build';
import { WATER_TOWERS, pickTowers, type WaterTower } from '../src/world/ground/water';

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
