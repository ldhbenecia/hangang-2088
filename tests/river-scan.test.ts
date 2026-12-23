import { expect, it } from 'vitest';
import { riverNearest, riverSignedDistance, riverWidthAt, riverZ } from '../src/city/river';
import { createRng } from '../src/core/random';

it('강까지의 거리가 중심선을 1 m마다 훑은 최솟값과 같다', () => {
  const line = Array.from({ length: 4961 }, (_, i) => {
    const x = i - 2480; // 중심선의 양 끝
    return { x, z: riverZ(x), half: riverWidthAt(x) / 2 };
  });
  const rng = createRng(7);
  for (let k = 0; k < 400; k++) {
    const x = rng.range(-2300, 2300);
    const z = k % 2 ? rng.range(-2500, 2500) : riverZ(x) + rng.range(-300, 300);
    let center = Infinity;
    let bank = Infinity;
    for (const p of line) {
      const d = Math.hypot(x - p.x, z - p.z);
      center = Math.min(center, d);
      bank = Math.min(bank, d - p.half);
    }
    const near = riverNearest(x, z);
    expect(Math.abs(near.d - center)).toBeLessThan(1);
    expect(Math.abs(Math.hypot(x - near.cx, z - riverZ(near.cx)) - near.d)).toBeLessThan(1e-6);
    expect(Math.abs(riverSignedDistance(x, z) - bank)).toBeLessThan(1);
  }
});
