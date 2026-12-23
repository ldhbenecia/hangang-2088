import { describe, expect, it } from 'vitest';
import { LAYOUT, bridgeDeckY, type Bridge } from '../src/city/layout';
import { bridgeLanes, railOnly } from '../src/infra/bridges';
import { bridgePaths, pathPoint, vehicleStreams } from '../src/neon/lanes';
import { planTraffic } from '../src/neon/signals';
import { FLEET } from '../src/neon/traffic';
import { drivingSurfaces } from './surfaceAudit';
import { auditVehicleHeights, vehiclePaths, type HeightDefect } from './vehicleHeightAudit';

// 남은 표본 수(2 m 간격, 차로마다). 줄이면 같이 내리고 늘리지 않는다
const ALLOWED: Record<string, Record<HeightDefect, number>> = {
  ground: { buried: 29, floating: 49 }, // 지도 가장자리, taper 조각, 가로 기울기가 바뀌는 비탈의 바깥 차로 끝, road-103이 road-7에 닿는 T자 끝(자른 면과 큰길 면 사이 0.3 m 턱, 차는 신호 계획이 뺀다)
  bridge: { buried: 0, floating: 0 },
  highway: { buried: 0, floating: 0 },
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

  it('keeps turning cars on the drawn road through the arc', () => {
    const streams = vehicleStreams(paths, LAYOUT.highways, { fleet: FLEET });
    const { turns } = planTraffic(LAYOUT.roads, paths, streams);
    const near = auditVehicleHeights(
      LAYOUT,
      turns.map((t) => t.path),
      surfaces,
    );
    const arcs = new Map(turns.map((t) => [t.path.id, t]));
    const hits = near.defects.filter((d) => {
      const t = arcs.get(d.path)!;
      const m = pathPoint(t.path, t.mid / t.path.length);
      return Math.hypot(d.x - m.x, d.z - m.z) < 30;
    });
    expect(turns.length).toBeGreaterThan(40);
    expect(hits.map((d) => `${d.path} ${d.kind} ${d.gap.toFixed(2)}`)).toEqual([]);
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
