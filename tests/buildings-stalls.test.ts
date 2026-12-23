import { describe, expect, it } from 'vitest';
import { GeoBuilder } from '../src/buildings/builder';
import { emitStall, stallUse } from '../src/buildings/stalls';
import { windingAgreement } from './buildings-helpers';

describe('parking stalls', () => {
  it('leaves most stalls without a vehicle', () => {
    const uses = Array.from({ length: 1000 }, (_, i) => stallUse(i / 1000));
    const share = (u: string): number => uses.filter((k) => k === u).length / 1000;
    expect(share('pod')).toBeLessThanOrEqual(0.3); // 예전에는 60%가 승용차였다
    expect(share('charger')).toBeGreaterThan(0.1);
    expect(share('empty')).toBeGreaterThan(0.4);
  });

  it('emits outward-facing shapes inside the stall', () => {
    for (const use of ['pod', 'charger', 'locker'] as const) {
      const g = new GeoBuilder(0, 0);
      emitStall(g, use, { x: 0, y: 0, z: 0 }, 0, 1, 0.1);
      const geo = g.build()!;
      expect(windingAgreement(geo), use).toBeGreaterThan(0.99);
      const box = geo.boundingBox!;
      expect(box.max.x - box.min.x).toBeLessThan(2.6);
      expect(box.max.z - box.min.z).toBeLessThan(5);
    }
  });
});
