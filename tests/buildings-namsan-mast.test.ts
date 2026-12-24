import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import { GeoBuilder } from '../src/buildings/builder';
import { namsanMast } from '../src/buildings/landmarkForms/namsan-mast';
import { windingAgreement } from './buildings-helpers';

describe('namsan mast (N서울타워)', () => {
  const l = LAYOUT.landmarks.find((m) => m.id === 'namsan-mast')!;
  const at = (lv: 0 | 1 | 2) => {
    const b = new GeoBuilder(0, 0);
    namsanMast(b, l.x, 50, l.z, l.h, lv);
    return b.build()!;
  };

  it('faces outward, keeps its height and stays on the summit plaza at every LOD', () => {
    for (const lv of [0, 1, 2] as const) {
      const g = at(lv);
      expect(windingAgreement(g)).toBeGreaterThan(0.97);
      g.computeBoundingBox();
      expect(g.boundingBox!.max.y).toBeCloseTo(50 + l.h + 1.4, 1);
      const p = g.getAttribute('position');
      for (let i = 0; i < p.count; i++)
        expect(Math.hypot(p.getX(i) - l.x, p.getZ(i) - l.z)).toBeLessThanOrEqual(19.1);
    }
  });

  it('has an observatory wider than its shaft and gets lighter with distance', () => {
    const g = at(0);
    const p = g.getAttribute('position');
    const wide = (a: number, b: number): number => {
      let r = 0;
      for (let i = 0; i < p.count; i++) {
        const t = (p.getY(i) - 50) / l.h;
        if (t > a && t < b) r = Math.max(r, Math.hypot(p.getX(i) - l.x, p.getZ(i) - l.z));
      }
      return r;
    };
    expect(wide(0.53, 0.62)).toBeGreaterThan(2 * wide(0.3, 0.5));
    const tris = [0, 1, 2].map((lv) => at(lv as 0 | 1 | 2).index!.count / 3);
    expect(tris[1]!).toBeLessThan(tris[0]!);
    expect(tris[2]!).toBeLessThan(tris[1]!);
    expect(tris[0]!).toBeLessThan(3000);
  });
});
