import { describe, expect, it } from 'vitest';
import { joint } from '../src/buildings/roads';
import { LAYOUT } from '../src/city/layout';
import { clipParallel, joinRoadEnds } from '../src/city/generator/roadEnds';
import { roadKeepout } from '../src/city/generate';
import type { Road } from '../src/city/types';
import { auditRoads, countBy, type DefectKind } from './roadAudit';

// 남은 결함 수. 줄이면 같이 내리고, 늘리지 않는다(구역별 수는 PR 본문)
const ALLOWED: Record<DefectKind, number> = {
  deadEnd: 9, // 이을 길도 묶을 이웃도 없는 끝
  overlap: 5,
  crossesLot: 0,
  markInJunction: 29, // 30° 안쪽으로 비스듬히 만나는 교차
  markOffAsphalt: 0,
  bareGround: 105, // 빈 격자 칸, 동호대교 북단 진입로 옆 띠
  widthStep: 0,
};

const X = 200; // 서초 평지
const Z = 1150;
const road = (id: number, a: [number, number], b: [number, number], width = 12): Road => ({
  id,
  kind: 'street',
  a: { x: X + a[0], z: Z + a[1] },
  b: { x: X + b[0], z: Z + b[1] },
  width,
  district: 'midtown',
  zoneId: 'seocho',
});

describe('road audit', () => {
  it('stays within the pinned defect counts', () => {
    const d = auditRoads(LAYOUT, { bridges: LAYOUT.bridges, keepout: roadKeepout() });
    const total = Object.fromEntries(
      Object.entries(countBy(d)).map(([k, z]) => [k, Object.values(z).reduce((s, n) => s + n, 0)]),
    );
    for (const k of Object.keys(ALLOWED) as DefectKind[]) {
      expect(total[k] ?? 0, k).toBeLessThanOrEqual(ALLOWED[k]);
    }
  });
});

describe('joinRoadEnds', () => {
  const ctx = [[], []] as const;

  it('extends a dangling end to the centerline of the road ahead', () => {
    const out = joinRoadEnds(
      [road(0, [-120, 0], [120, 0]), road(1, [0, 40], [0, 160]), road(2, [-120, 160], [120, 160])],
      ...ctx,
    );
    const b = out.find((r) => r.id === 1) as Road;
    expect(b.a.x).toBeCloseTo(X);
    expect(b.a.z).toBeCloseTo(Z);
  });

  it('does not slide an end along a parallel road', () => {
    const out = joinRoadEnds(
      [
        road(0, [-200, 0], [200, 0], 30),
        road(1, [-200, 24], [-120, 24]),
        road(2, [-200, -160], [-200, 160]),
      ],
      ...ctx,
    );
    expect(out.find((r) => r.id === 1)?.b.x).toBeLessThan(X - 110);
  });

  it('나란히 끊긴 끝들을 가로지르는 길 하나로 묶는다', () => {
    const out = joinRoadEnds(
      [
        road(0, [-200, -160], [-200, 160], 16),
        road(1, [-200, -80], [0, -80], 16),
        road(2, [-200, 0], [0, 0], 16),
        road(3, [-200, 80], [0, 80], 16),
        road(4, [200, -160], [200, 160], 16),
      ],
      ...ctx,
    );
    const link = out[5] as Road;
    expect(out).toHaveLength(7); // 마지막 하나는 떨어져 있던 도로 4를 잇는 길
    expect(link.a.x).toBeCloseTo(X + 7); // 필지를 자르지 않게 끝보다 반폭 바깥
    expect(Math.abs(link.a.z - link.b.z)).toBeCloseTo(160);
    for (const id of [1, 2, 3]) expect(out.find((r) => r.id === id)?.b.x).toBeCloseTo(X + 7);
  });

  it('어디에도 닿지 않는 도로를 가장 가까운 도로에 잇는다', () => {
    const grid = [
      road(0, [-200, -160], [-200, 160], 16),
      road(1, [200, -160], [200, 160], 16),
      road(2, [-200, 0], [200, 0], 16),
    ];
    const out = joinRoadEnds([...grid, road(3, [-60, 120], [60, 120], 14)], ...ctx);
    const tie = out[4] as Road;
    expect(out).toHaveLength(5);
    expect(Math.abs(tie.a.z - tie.b.z)).toBeCloseTo(120);
    expect(joinRoadEnds(grid, ...ctx)).toHaveLength(3); // 이미 이어져 있으면 더하지 않는다
  });

  it('cuts the part of a narrow road that runs inside a wider one', () => {
    const out = clipParallel([road(0, [-200, 0], [200, 0], 30), road(1, [-100, 4], [300, 4])]);
    const rest = out.filter((r) => r.id === 1);
    expect(rest).toHaveLength(1);
    expect(rest[0]?.a.x).toBeGreaterThan(X + 190);
  });

  it('removes short stubs that stay dead', () => {
    const out = joinRoadEnds(
      [
        road(0, [-120, 0], [120, 0]),
        road(1, [0, 0], [0, -12]),
        road(2, [-120, 160], [120, 160]),
        road(3, [-120, -160], [120, -160]),
      ],
      ...ctx,
    );
    expect(out.some((r) => r.id === 1)).toBe(false);
  });
});

describe('joint', () => {
  it('treats roads of different width meeting end to end as one road', () => {
    expect(joint(road(0, [0, 0], [100, 0], 6), road(1, [100, 0], [200, 2], 12))).toBe('b');
    expect(joint(road(1, [100, 0], [200, 2], 12), road(0, [0, 0], [100, 0], 6))).toBe('a');
    expect(joint(road(0, [0, 0], [100, 0]), road(1, [100, 0], [100, 100]))).toBeNull();
  });
});
