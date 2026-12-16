import { describe, expect, it } from 'vitest';
import { LAYOUT, buildingContaining } from '../src/city/layout';
import { PODIUM_Y, emitPodium, emitRoof, planPodiums, planRoofs } from '../src/buildings/megaworks';
import { GeoBuilder } from '../src/buildings/builder';
import { toWorldP } from '../src/buildings/shapes';
import { windingAgreement } from './buildings-helpers';

const podiums = planPodiums(LAYOUT);
const roofs = planRoofs(LAYOUT, new Set());

describe('megastructures', () => {
  it('puts one podium in several tall districts, deterministically', () => {
    expect(podiums.length).toBeGreaterThanOrEqual(3);
    expect(new Set(podiums.map((p) => p.zone)).size).toBe(podiums.length);
    expect(podiums.some((p) => p.blade)).toBe(true);
    expect(planPodiums(LAYOUT)).toEqual(podiums);
  });

  it('floats below the sky walks and only wraps its own towers', () => {
    for (const p of podiums) {
      const base = LAYOUT.buildings[p.members[0]!]!.baseY;
      expect(p.y0 - base).toBeGreaterThanOrEqual(PODIUM_Y[0] - 1e-6);
      expect(p.y1 - base).toBeLessThanOrEqual(PODIUM_Y[1] + 1e-6);
      const ids = new Set(p.members);
      for (const [i, j] of p.cells) {
        const c = toWorldP(
          p.x,
          p.z,
          p.rotY,
          ((i + 0.5) / 3 - 0.5) * p.w,
          ((j + 0.5) / 3 - 0.5) * p.d,
        );
        const hit = buildingContaining(LAYOUT, c.x, (p.y0 + p.y1) / 2, c.z);
        expect(hit === null || ids.has(hit)).toBe(true);
      }
    }
  });

  it('emits outward-facing geometry', () => {
    for (const p of podiums) {
      const g = new GeoBuilder(p.x, p.z);
      emitPodium(g, p);
      const geo = g.build()!;
      expect(windingAgreement(geo)).toBe(1);
    }
  });
});

describe('rooftops', () => {
  it('adds vertiports and antenna farms to flat tall roofs', () => {
    expect(roofs.filter((r) => r.kind === 'vertiport').length).toBeGreaterThanOrEqual(4);
    expect(roofs.filter((r) => r.kind === 'antenna').length).toBeGreaterThanOrEqual(4); // 끊긴 길을 이으면서 고층 필지 구성이 바뀌어 8에서 낮춤
    for (const r of roofs.slice(0, 20)) {
      const b = LAYOUT.buildings[r.id]!;
      const g = new GeoBuilder(b.x, b.z);
      emitRoof(g, b, r);
      expect(g.vertexCount).toBeGreaterThan(0);
    }
  });
});
