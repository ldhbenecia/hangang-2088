import { describe, expect, it } from 'vitest';
import { LAYOUT, islandAt } from '../src/city/layout';
import { pointSegmentDistance, toWorld } from '../src/city/math';
import { GeoBuilder } from '../src/buildings/builder';
import { emitNodeul, planNodeul } from '../src/buildings/nodeul';

const plan = planNodeul(LAYOUT)!;
const world = (u: number, v: number) => {
  const o = toWorld(u, v, plan.rotY);
  return { x: plan.x + o.x, z: plan.z + o.z };
};

describe('노들섬', () => {
  it('sits on the island under 한강대교 and 한강철교', () => {
    expect(islandAt(plan.x, plan.z)?.id).toBe('nodeul');
    const names = LAYOUT.bridges.filter((b) => b.island === 'nodeul').map((b) => b.name);
    expect(names).toContain('한강대교');
    expect(plan.bridges.length).toBe(names.length);
  });

  it('keeps the halls and trees on the island and clear of the bridge decks', () => {
    expect(plan.masses.length).toBeGreaterThanOrEqual(2);
    expect(plan.trees.length).toBeGreaterThan(5);
    const pts = [
      ...plan.masses.flatMap((m) =>
        [-1, 1].flatMap((su) =>
          [-1, 1].map((sv) => ({ ...world(m.u + (su * m.w) / 2, m.v + (sv * m.d) / 2), r: 0 })),
        ),
      ),
      ...plan.trees.map((t) => ({ ...world(t.x, t.z), r: 3 })),
    ];
    for (const p of pts) {
      expect(islandAt(p.x, p.z)?.id).toBe('nodeul');
      for (const br of plan.bridges) {
        expect(pointSegmentDistance(p, br.a, br.b)).toBeGreaterThan(br.half - 4 + p.r);
      }
    }
  });

  it('stays within the triangle budget', () => {
    const g = new GeoBuilder(0, 0);
    emitNodeul(g, plan);
    expect(g.build()!.index!.count / 3).toBeLessThan(12_000);
  });
});
