import { describe, expect, it } from 'vitest';
import { LAYOUT, type BuildingSpec, type Tier } from '../src/city/layout';
import { FUTURE_MIN_H, futureKind, futureTiers } from '../src/buildings/futureForm';
import { emitBuilding } from '../src/buildings/archetypes';
import { targets } from './buildings-helpers';

const formed = LAYOUT.buildings
  .map((b) => ({ b, tiers: futureTiers(b) }))
  .filter((x): x is { b: BuildingSpec; tiers: Tier[] } => x.tiers !== null);

// 로컬 축으로 tier 직사각형이 바깥 tier 안에 들어가는지
function inside(t: Tier, o: Tier, rotY: number): boolean {
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  const dx = t.x - o.x;
  const dz = t.z - o.z;
  const lx = c * dx - s * dz;
  const lz = s * dx + c * dz;
  const eps = 1e-3;
  return Math.abs(lx) + t.w / 2 <= o.w / 2 + eps && Math.abs(lz) + t.d / 2 <= o.d / 2 + eps;
}

describe('2088 tower forms', () => {
  it('reshape a good share of tall towers in every tall district, all four kinds', () => {
    const kinds = new Set(formed.map(({ b }) => futureKind(b)));
    expect([...kinds].sort()).toEqual(['overhang', 'stack', 'taper', 'void']);
    const eligible = LAYOUT.buildings.filter(
      (b) => b.h >= FUTURE_MIN_H && ['setbackTower', 'officeSlab'].includes(b.archetype),
    );
    expect(formed.length / eligible.length).toBeGreaterThan(0.4);
    for (const zone of ['fill-south', 'seocho', 'mapo']) {
      // 구로는 데이터센터 벨트라 고층이 없다
      expect(
        formed.some(({ b }) => b.zoneId === zone),
        zone,
      ).toBe(true);
    }
  });

  it('stay inside the layout volume, keep the base footprint, height and upper tiers', () => {
    for (const { b, tiers } of formed) {
      const t0 = b.tiers[0]!;
      expect(tiers[0]).toMatchObject({ x: t0.x, z: t0.z, w: t0.w, d: t0.d, y0: t0.y0 });
      expect(tiers.at(-1)!.y1).toBeCloseTo(b.tiers.at(-1)!.y1, 6);
      for (let i = 1; i < tiers.length; i++) {
        expect(tiers[i]!.y0, `${b.id} tier ${i}`).toBeCloseTo(tiers[i - 1]!.y1, 6);
      }
      for (const t of tiers) {
        expect(t.y1 - t.y0, `${b.id}`).toBeGreaterThan(b.floorH * 0.9);
        const o = b.tiers.find((u) => t.y0 >= u.y0 - 1e-6 && t.y1 <= u.y1 + 1e-6);
        expect(o, `${b.id} tier spans two layout tiers`).toBeDefined();
        expect(inside(t, o!, b.rotY), `${b.id}`).toBe(true);
      }
      for (const [i, u] of b.tiers.slice(1).entries()) {
        expect(tiers[tiers.length - b.tiers.length + 1 + i]).toEqual(u);
      }
    }
  });

  it('is deterministic and leaves landmarks, low and special towers alone', () => {
    for (const { b, tiers } of formed.slice(0, 50)) expect(futureTiers(b)).toEqual(tiers);
    for (const b of LAYOUT.buildings) {
      if (b.tags.landmark || b.tags.mediaFace || b.twin || b.h < FUTURE_MIN_H) {
        expect(futureTiers(b)).toBeNull();
      }
    }
  });

  it('emits geometry for every formed tower', () => {
    for (const { b } of formed.slice(0, 40)) {
      const T = targets();
      emitBuilding(b, T);
      expect(T.l0.vertexCount, `${b.id}`).toBeGreaterThan(0);
    }
  });
});
