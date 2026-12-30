import { describe, expect, it } from 'vitest';
import { curveAt } from '../src/world/holo/cloud';
import { HOLO_PLACES, poseAt } from '../src/world/holo/places';

describe('world holograms', () => {
  const built = HOLO_PLACES.map((p) => ({ p, d: p.build() }));

  it('builds each figure from finite points within its budget', () => {
    for (const { p, d } of built) {
      expect(d.count, p.id).toBeGreaterThan(5000);
      expect(d.count, p.id).toBeLessThan(30000);
      expect(d.position.every(Number.isFinite), p.id).toBe(true);
      expect(d.normal.every(Number.isFinite), p.id).toBe(true);
      expect(d.move.length).toBe(d.count * 4);
    }
    expect(built.reduce((n, { d }) => n + d.count, 0)).toBeLessThan(150000);
  });

  it('is the same every time', () => {
    for (const { p, d } of built) expect(p.build(), p.id).toEqual(d);
  });

  it('keeps figures on the ground above it', () => {
    for (const id of ['tiger', 'lotus']) {
      const { d } = built.find((q) => q.p.id === id) ?? {};
      let low = Infinity;
      for (let i = 1; i < (d?.position.length ?? 0); i += 3)
        low = Math.min(low, d?.position[i] ?? 0);
      expect(low, id).toBeGreaterThan(-0.2);
    }
  });

  it('moves along its path head first and fades at the ends', () => {
    for (const p of HOLO_PLACES.filter((q) => q.path)) {
      const a = poseAt(p, 40);
      const b = poseAt(p, 40.1);
      const step = Math.hypot(b.x - a.x, b.z - a.z);
      const ahead = ((b.x - a.x) * Math.cos(a.turn) - (b.z - a.z) * Math.sin(a.turn)) / step;
      expect(ahead, p.id).toBeGreaterThan(0.99);
    }
    const cranes = HOLO_PLACES.find((p) => p.path?.kind === 'along');
    const fades = Array.from({ length: 101 }, (_, i) => (cranes ? poseAt(cranes, i).fade : 1));
    expect(Math.min(...fades)).toBeLessThan(0.1);
    expect(fades[0]).toBe(1);
  });

  it('passes a curve through its points', () => {
    const path = [
      [0, 0, 0],
      [1, 2, 0],
      [3, 1, 4],
    ] as const;
    expect(curveAt(path, 0)).toEqual([0, 0, 0]);
    expect(curveAt(path, 0.5)).toEqual([1, 2, 0]);
    expect(curveAt(path, 1)).toEqual([3, 1, 4]);
  });
});
