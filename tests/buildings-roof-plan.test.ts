import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import { bldOf } from '../src/buildings/archetypes';
import { GeoBuilder } from '../src/buildings/builder';
import { FACADE } from '../src/buildings/params';
import { penthouse, ROOF, roofCap, roofPlan } from '../src/buildings/roofPlan';
import { rectOutline } from '../src/buildings/shapes';

const blds = LAYOUT.buildings.filter((b) => !b.tags.landmark).map((b) => bldOf(b, () => false));

describe('rooftop plan', () => {
  it('mixes solar, garden, plant and drone-port roofs without one taking over', () => {
    const n = new Map<number, number>();
    let total = 0;
    for (const b of blds) {
      if (b.spec.archetype !== 'sangga' && b.spec.archetype !== 'officeSlab') continue;
      const p = roofPlan(b, b.spec.tiers[b.spec.tiers.length - 1]!);
      if (!p) continue;
      total++;
      for (const k of new Set([p.a, p.b])) n.set(k, (n.get(k) ?? 0) + 1);
    }
    for (const k of [ROOF.solar, ROOF.garden, ROOF.port, ROOF.plant]) {
      expect((n.get(k) ?? 0) / total, `kind ${k}`).toBeGreaterThan(0.01);
      expect((n.get(k) ?? 0) / total, `kind ${k}`).toBeLessThan(0.85);
    }
  });

  it('keeps the roof house on the roof', () => {
    for (const b of blds) {
      const t = b.spec.tiers[b.spec.tiers.length - 1]!;
      const p = roofPlan(b, t);
      if (!p || p.split >= t.w / 2) continue; // 서버 블록은 기계실 없이 덮는다
      const h = penthouse(t, p.split);
      expect(Math.abs(h.x) + h.w / 2).toBeLessThan(t.w / 2);
      expect(Math.abs(h.z) + h.d / 2).toBeLessThan(t.d / 2);
    }
  });

  it('packs local metres into the face attribute', () => {
    const b = blds.find((q) => q.spec.archetype === 'officeSlab')!;
    const t = b.spec.tiers[0]!;
    const g = new GeoBuilder(0, 0);
    roofCap(g, b, t, rectOutline(t.x, t.z, t.w, t.d, b.spec.rotY).pts);
    const geo = g.build()!;
    const f = geo.getAttribute('aFace');
    expect(geo.getAttribute('aInfo').getX(0) >> 1).toBe(FACADE.roof);
    for (let i = 0; i < f.count; i++) {
      expect(Math.abs(f.getX(i))).toBeCloseTo(t.w / 2, 1);
      expect(Math.abs(f.getY(i))).toBeCloseTo(t.d / 2, 1);
    }
  });
});
