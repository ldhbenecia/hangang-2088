import { CatmullRomCurve3, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import { spline } from '../src/city/spline';

describe('spline', () => {
  it('three의 centripetal 곡선과 같은 점을 낸다', () => {
    const ring = Array.from({ length: 12 }, (_, i) => ({
      x: Math.cos(i / 2) * 330,
      y: i % 3,
      z: Math.sin(i / 2) * 210,
    }));
    const cases = [
      ...LAYOUT.highways,
      { points: ring, closed: true },
      { points: ring, closed: false },
    ];
    for (const { points, closed } of cases) {
      const a = spline(points, closed);
      const b = new CatmullRomCurve3(
        points.map((p) => new Vector3(p.x, p.y, p.z)),
        closed,
        'centripetal',
      );
      expect(a.length).toBe(b.getLength());
      for (const n of [2, 37, 200])
        expect(a.spaced(n)).toEqual(b.getSpacedPoints(n).map(({ x, y, z }) => ({ x, y, z })));
    }
  });
});
