import { describe, expect, it } from 'vitest';
import { bldOf } from '../src/buildings/archetypes';
import { GeoBuilder } from '../src/buildings/builder';
import { streetTest } from '../src/buildings/chunks';
import {
  AWNING_DROP,
  SHOP,
  planShops,
  shopSidesOf,
  storefront,
} from '../src/buildings/storefronts';
import { LAYOUT } from '../src/city/layout';
import { windingAgreement } from './buildings-helpers';

const onStreet = streetTest(LAYOUT.roads);
const fronts = LAYOUT.buildings
  .map((b) => bldOf(b, onStreet))
  .map((b) => ({ b, spec: b.spec, sides: shopSidesOf(b) }))
  .filter((f) => f.sides.size > 0);

describe('storefronts', () => {
  it('splits every front into gapless shops, the same every time', () => {
    for (const { spec, sides } of fronts) {
      for (const side of sides) {
        const shops = planShops(spec, side, 20);
        expect(shops[0]!.u0).toBe(0);
        expect(shops[shops.length - 1]!.u1).toBe(20);
        shops.forEach((k, i) => {
          expect(k.u1 - k.u0).toBeGreaterThan(2);
          if (i > 0) expect(k.u0).toBe(shops[i - 1]!.u1);
        });
        expect(planShops(spec, side, 20)).toEqual(shops);
      }
    }
  });

  it('gives each area its own mix', () => {
    const share = (zone: string, kind: number): number => {
      const all = fronts
        .filter((f) => f.spec.zoneId === zone && f.spec.archetype === 'sangga')
        .flatMap((f) => [...f.sides].flatMap((side) => planShops(f.spec, side, 20)));
      return all.filter((k) => k.kind === kind).length / all.length;
    };
    expect(share('dongdaemun', SHOP.market)).toBeGreaterThan(0.3);
    expect(share('hongdae', SHOP.sash)).toBeGreaterThan(0.25);
    expect(share('hongdae', SHOP.market)).toBe(0);
    expect(share('seocho', SHOP.glass)).toBeGreaterThan(share('hongdae', SHOP.glass));
    const awnings = new Set(
      fronts
        .filter((f) => f.spec.zoneId === 'hongdae')
        .flatMap((f) => planShops(f.spec, f.spec.front, 20).map((k) => k.awning)),
    );
    expect(awnings.size).toBeGreaterThanOrEqual(4);
  });

  it('faces outward and keeps awnings above the directory boards', () => {
    for (const { b, spec, sides } of fronts.filter((_, i) => i % 9 === 0)) {
      const g = new GeoBuilder(spec.x, spec.z);
      for (const side of sides) storefront(g, b, side, onStreet);
      const geo = g.build();
      if (!geo) continue;
      expect(windingAgreement(geo), String(spec.id)).toBeGreaterThan(0.99);
      const N = geo.getAttribute('normal');
      const P = geo.getAttribute('position');
      const t = spec.tiers[0]!;
      for (let i = 0; i < P.count; i++)
        if (N.getY(i) < -0.9 && P.getY(i) > t.y0 + 1.2)
          // 기둥과 의자 밑면은 뺀다
          expect(P.getY(i)).toBeGreaterThan(t.y0 + spec.groundFloorH - AWNING_DROP - 0.1);
    }
  });
});
