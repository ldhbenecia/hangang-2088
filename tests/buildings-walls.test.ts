import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import { bldOf } from '../src/buildings/archetypes';
import { GeoBuilder } from '../src/buildings/builder';
import { wallKit } from '../src/buildings/wallProps';

const shops = LAYOUT.buildings
  .map((b) => bldOf(b, () => false))
  .filter((b) => b.spec.archetype === 'sangga')
  .slice(0, 60);

describe('alley walls', () => {
  it('hugs the wall and stays within a small triangle budget', () => {
    const sizes = new Set<number>();
    for (const b of shops) {
      const t = b.spec.tiers[0]!;
      const g = new GeoBuilder(0, 0);
      wallKit(g, b, t, 'nz', 0, true);
      const geo = g.build();
      if (!geo) continue;
      const tris = geo.index!.count / 3;
      sizes.add(tris);
      expect(tris).toBeLessThan(260);
      const c = Math.cos(b.spec.rotY);
      const s = Math.sin(b.spec.rotY);
      const pos = geo.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        const lz = s * (pos.getX(i) - t.x) + c * (pos.getZ(i) - t.z);
        expect(lz).toBeLessThan(-t.d / 2 + 0.05);
        expect(lz).toBeGreaterThan(-t.d / 2 - 1.6);
        expect(pos.getY(i)).toBeLessThan(t.y1 + 1.5);
      }
    }
    expect(sizes.size).toBeGreaterThan(5); // 벽마다 조합이 다르다
  });

  it('only runs a drainpipe on secondary walls', () => {
    const b = shops[0]!;
    const g = new GeoBuilder(0, 0);
    wallKit(g, b, b.spec.tiers[0]!, 'px', 1, false);
    expect(g.build()!.index!.count / 3).toBe(6);
  });
});
