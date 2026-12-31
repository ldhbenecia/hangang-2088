import { describe, expect, it } from 'vitest';
import { apronGeometry } from '../src/world/apron';
import { GROUND_SAMPLES, TILE_SIZE, UNIT } from '../src/world/format';

const ground = new Int16Array(GROUND_SAMPLES ** 2).fill(40 / UNIT);

describe('apronGeometry', () => {
  it('adds nothing inside the map', () => {
    expect(apronGeometry(ground, [false, false, false, false])).toBeNull();
  });

  it('starts opaque on the open edge and ends clear outside', () => {
    const g = apronGeometry(ground, [true, true, false, false])!;
    const p = g.getAttribute('position');
    const c = g.getAttribute('color');
    for (let i = 0; i < p.count; i++) {
      const out = Math.max(p.getX(i) - TILE_SIZE, -p.getZ(i));
      expect(out).toBeGreaterThanOrEqual(0);
      if (out === 0) expect([c.getW(i), p.getY(i)]).toEqual([1, 40]);
      if (out === 5000) expect(c.getW(i)).toBe(0);
    }
    g.dispose();
  });
});
