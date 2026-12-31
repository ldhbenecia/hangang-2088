import { describe, expect, it } from 'vitest';
import {
  SPILL_CELL,
  SPILL_CELLS,
  SPILL_SNAP,
  SPILL_SPAN,
  luminance,
  spillOrigin,
  splat,
  type SpillSource,
} from '../src/lighting/spillField';
import type { SignWall } from '../src/world/buildings/types';
import { shopSpill } from '../src/world/spill';

const source = (over: Partial<SpillSource> = {}): SpillSource => ({
  x: 0,
  y: 12,
  z: 0,
  nx: 0,
  nz: 1,
  r: 1,
  g: 0.2,
  b: 0.6,
  reach: 16,
  ...over,
});
const field = (): Float32Array => new Float32Array(SPILL_CELLS * SPILL_CELLS * 4);
const at = (f: Float32Array, x: number, z: number): number[] => {
  const o = -SPILL_SPAN / 2;
  const k = (Math.floor((z - o) / SPILL_CELL) * SPILL_CELLS + Math.floor((x - o) / SPILL_CELL)) * 4;
  return [...f.subarray(k, k + 4)];
};

describe('spill field', () => {
  it('lights the side the sign faces more than the side behind it', () => {
    const f = field();
    splat(f, -SPILL_SPAN / 2, -SPILL_SPAN / 2, source());
    expect(at(f, 1, 9)[0]).toBeGreaterThan(4 * (at(f, 1, -7)[0] as number));
    expect(at(f, 1, 40)[0]).toBe(0);
  });

  it('gives back the mean height weighted by light', () => {
    const f = field();
    splat(f, -SPILL_SPAN / 2, -SPILL_SPAN / 2, source({ y: 10 }));
    splat(f, -SPILL_SPAN / 2, -SPILL_SPAN / 2, source({ y: 30 }));
    const [r, g, b, h] = at(f, 1, 5) as [number, number, number, number];
    expect(h / luminance(r, g, b)).toBeCloseTo(20, 3);
  });

  it('clips sources that cross the edge and ignores dark ones', () => {
    const f = field();
    splat(f, 0, 0, source({ x: -4, z: SPILL_SPAN + 3 }));
    splat(f, 0, 0, source({ x: 50, z: 50, r: 0, g: 0, b: 0 }));
    expect(f.every(Number.isFinite)).toBe(true);
    expect(f[(50 * SPILL_CELLS + 25) * 4 + 3]).toBe(0);
  });

  it('keeps the camera near the middle and moves in whole cells', () => {
    for (const c of [-513.7, 0, 15.9, 16.1, 4000]) {
      const o = spillOrigin(c);
      expect(Math.abs(o + SPILL_SPAN / 2 - c)).toBeLessThanOrEqual(SPILL_SNAP / 2);
      expect(Math.abs(o % SPILL_CELL)).toBe(0);
    }
  });
});

describe('shop spill', () => {
  const wall = (over: Partial<SignWall>): SignWall => ({
    x: 10,
    y: 40,
    z: 20,
    nx: 1,
    nz: 0,
    w: 12,
    h: 9,
    floorH: 3,
    groundH: 4,
    seed: 1,
    mood: 'alley',
    building: 0,
    blocked: [],
    shops: [],
    ...over,
  });

  it('places one light per wall with shops, in world metres', () => {
    const shops = [{ u0: 1, u1: 5, y0: 3, y1: 4 }];
    const out = shopSpill([wall({}), wall({ shops })], 512, -512);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ x: 522, y: 42, z: -495, nx: 1, nz: 0 });
  });
});
