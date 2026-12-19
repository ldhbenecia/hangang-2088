import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import { emitBuilding } from '../src/buildings/archetypes';
import { HILL_ROOF } from '../src/buildings/colors';
import { hillRoof } from '../src/buildings/lowRise';
import { targets, windingAgreement } from './buildings-helpers';

const houses = LAYOUT.buildings.filter((b) => b.archetype === 'hillHouse' && b.zoneId === 'gwanak');

describe('gwanak hill houses', () => {
  it('mixes green, plain and tar roofs, gables, rooftop rooms and pilotis', () => {
    expect(houses.length).toBeGreaterThan(300);
    const plans = houses.map((b) => hillRoof(b, true));
    const share = (f: (p: (typeof plans)[number]) => boolean): number =>
      plans.filter(f).length / plans.length;
    expect(share((p) => (HILL_ROOF.green as readonly number[]).includes(p.roof))).toBeGreaterThan(
      0.3,
    );
    expect(share((p) => p.roof === HILL_ROOF.concrete)).toBeGreaterThan(0.2);
    expect(share((p) => p.gable !== null)).toBeGreaterThan(0.08);
    expect(share((p) => p.attic)).toBeGreaterThan(0.25);
    expect(share((p) => p.pilotis > 0)).toBeGreaterThan(0.03);
    expect(houses.map((b) => hillRoof(b, true))).toEqual(plans);
  });

  it('gives pilotis houses an open ground floor ceiling in the far mesh', () => {
    const b = houses.find((h) => hillRoof(h, true).pilotis > 0 && h.tiers[0]!.y0 === h.baseY)!;
    const T = targets();
    emitBuilding(b, T);
    const geo = T.l1.build()!;
    const P = geo.getAttribute('position');
    const N = geo.getAttribute('normal');
    let ceiling = false;
    for (let i = 0; i < P.count; i++)
      if (N.getY(i) < -0.9 && Math.abs(P.getY(i) - (b.baseY + b.floorH - 0.02)) < 0.05)
        ceiling = true;
    expect(ceiling).toBe(true);
  });

  it('builds the same far mesh twice and keeps faces outward', () => {
    for (const b of houses.slice(0, 80)) {
      const a = targets();
      emitBuilding(b, a);
      const c = targets();
      emitBuilding(b, c);
      expect(a.l1.vertexCount).toBe(c.l1.vertexCount);
      const g = a.l0.build();
      if (g) expect(windingAgreement(g)).toBeGreaterThan(0.97);
    }
  });
});
