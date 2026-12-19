import { describe, expect, it } from 'vitest';
import { LAYOUT, bridgeDeckY, type Bridge } from '../src/city/layout';
import { bridgeLanes, railOnly } from '../src/infra/bridges';
import { bridgePaths } from '../src/neon/lanes';
import { drivingSurfaces } from './surfaceAudit';
import { auditVehicleHeights, vehiclePaths, type HeightDefect } from './vehicleHeightAudit';

// 남은 표본 수(2 m 간격, 차로마다). 줄이면 같이 내리고 늘리지 않는다
const ALLOWED: Record<string, Record<HeightDefect, number>> = {
  ground: { buried: 1588, floating: 54 }, // 지도 가장자리, taper 조각, 차도로 넘어온 보도 슬래브(paveRect)에 바깥 차로 모서리가 닿는 곳, 비탈에서 겹치는 다른 도로 면
  bridge: { buried: 169, floating: 0 }, // 동호대교와 성수대교의 남단 진입로가 평면에서 겹친다(레이아웃)
  highway: { buried: 0, floating: 50 }, // 내부순환로 진입로가 본선에 붙는 곳에서 차 모서리가 본선 위로 30~50 cm 뜬다
};

describe('vehicles drive on the drawn surface', () => {
  const surfaces = drivingSurfaces(LAYOUT);
  const paths = vehiclePaths(LAYOUT);
  const audit = auditVehicleHeights(LAYOUT, paths, surfaces);
  const kindOf = new Map(paths.map((p) => [p.id, p.kind]));

  it('stays within the pinned counts of buried and floating samples', () => {
    expect(audit.samples).toBeGreaterThan(100_000);
    const n: Record<string, Record<string, number>> = {};
    for (const d of audit.defects) {
      const k = (n[kindOf.get(d.path) as string] ??= {});
      k[d.kind] = (k[d.kind] ?? 0) + 1;
    }
    for (const [kind, lim] of Object.entries(ALLOWED))
      for (const d of ['buried', 'floating'] as const)
        expect(n[kind]?.[d] ?? 0, `${kind} ${d} ${JSON.stringify(n)}`).toBeLessThanOrEqual(lim[d]);
  });

  it('keeps ground cars clear of ramp feet and the at-grade expressway', () => {
    const hits = audit.defects.filter(
      (d) => kindOf.get(d.path) === 'ground' && d.kind === 'buried' && d.surface === 'infra',
    );
    expect(hits.map((d) => `${d.path} (${d.x.toFixed(0)}, ${d.z.toFixed(0)})`)).toEqual([]);
  });

  it('counts ground cars under a deck apart from defects', () => {
    expect(audit.under).toBeGreaterThan(0);
  });
});

const layoutDeck = (b: Bridge, x: number, z: number): number =>
  Math.max(0, bridgeDeckY(b, x, z) ?? 0);

describe('bridge lanes', () => {
  it('follow the deck markings and leave the rail-only bridge to trains', () => {
    const paths = bridgePaths(LAYOUT.bridges);
    for (const b of LAYOUT.bridges) {
      const p = paths.find((q) => q.id === b.id);
      if (railOnly(b)) expect(p).toBeUndefined();
      else expect(p?.laneOffs).toEqual(bridgeLanes(b).filter((o) => o > 0));
    }
  });

  it('never dips under the deck at the abutment kinks', () => {
    for (const p of bridgePaths(LAYOUT.bridges)) {
      const b = LAYOUT.bridges.find((q) => q.id === p.id)!;
      for (let i = 1; i < p.points.length; i++) {
        const a = p.points[i - 1]!;
        const c = p.points[i]!;
        for (const f of [0.25, 0.5, 0.75]) {
          const x = a.x + (c.x - a.x) * f;
          const z = a.z + (c.z - a.z) * f;
          const deck = layoutDeck(b, x, z);
          const y = a.y + (c.y - a.y) * f;
          expect(y - deck, p.id).toBeGreaterThanOrEqual(-1e-6);
          expect(y - deck, p.id).toBeLessThan(0.3);
        }
      }
    }
  });
});
