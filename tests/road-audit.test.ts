import { describe, expect, it } from 'vitest';
import { joint } from '../src/buildings/roads';
import { LAYOUT } from '../src/city/layout';
import { clipParallel, joinRoadEnds } from '../src/city/generator/roadEnds';
import { roadKeepout } from '../src/city/generate';
import type { Road } from '../src/city/types';
import { auditRoads, countBy, type DefectKind } from './roadAudit';

// 남은 결함 수. 줄이면 같이 내리고, 늘리지 않는다(구역별 수는 PR 본문)
const ALLOWED: Record<DefectKind, number> = {
  deadEnd: 81, // 공원·산·호수 쪽이 아닌데 이을 길이 REACH 밖인 끝
  overlap: 6,
  crossesLot: 0,
  markInJunction: 32, // 30° 안쪽으로 비스듬히 만나는 교차(차로 경계 점선이 늘어 3개 더)
  markOffAsphalt: 0,
  bareGround: 281, // 다음 PR: 빈 격자 칸을 빈터나 공원으로 채운다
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
        road(1, [-200, 24], [-150, 24]),
        road(2, [-200, -160], [-200, 160]),
      ],
      ...ctx,
    );
    expect(out.find((r) => r.id === 1)?.b.x).toBeLessThan(X - 140);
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
