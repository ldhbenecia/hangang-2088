import { describe, expect, it } from 'vitest';
import { LAYOUT, RIVER, onBridge, surfaceHeight, zoneById } from '../src/city/layout';
import { infraColors } from '../src/infra/colors';
import { createParts } from '../src/infra/parts';
import { PARK_HUBS, buildRiverPark, parkBusy, planRiverPark } from '../src/infra/riverPark';

describe('한강공원', () => {
  const plan = planRiverPark(LAYOUT);

  it('같은 layout은 같은 공원을 낸다', () => {
    expect(planRiverPark(LAYOUT)).toEqual(plan);
    expect(planRiverPark(LAYOUT)).toBe(plan); // layout마다 한 번만 계산
    expect(planRiverPark({ ...LAYOUT })).toEqual(plan);
  });

  it('길과 소품은 모두 평평한 둔치 위에 있고 다리 위에 놓이지 않는다', () => {
    for (const p of plan.paths)
      for (const q of p.pts) expect(surfaceHeight(q[0], q[2])).toBeCloseTo(RIVER.parkY, 2);
    for (const it of plan.items) {
      expect(surfaceHeight(it.p[0], it.p[2])).toBeCloseTo(RIVER.parkY, 2);
      expect(onBridge(LAYOUT.bridges, { x: it.p[0], z: it.p[2] }, 0)).toBe(false);
    }
  });

  it('거점(여의도·반포·뚝섬·잠실)마다 편의점이 있고 매트와 텐트가 거점에 몰린다', () => {
    const kiosks = plan.items.filter((i) => i.kind === 'kiosk');
    for (const id of PARK_HUBS) {
      const z = zoneById(id);
      const x = z.polygon.reduce((s, p) => s + p.x, 0) / z.polygon.length;
      expect(kiosks.some((k) => Math.abs(k.at - x) < 150)).toBe(true); // 거점 한가운데가 다리 접속부면 다음 평평한 자리로 밀린다
    }
    const leisure = plan.items.filter((i) => i.kind === 'mat' || i.kind === 'tent');
    const atHub = leisure.filter((i) => parkBusy(i.at, i.side) > 0).length;
    expect(atHub / leisure.length).toBeGreaterThan(0.6);
  });

  it('가로등이 강을 따라 줄지어 서고 경로는 자전거길과 산책로 둘 다 있다', () => {
    expect(plan.items.filter((i) => i.kind === 'lamp').length).toBeGreaterThan(150);
    expect(plan.paths.some((p) => p.kind === 'bike')).toBe(true);
    expect(plan.paths.some((p) => p.kind === 'walk')).toBe(true);
  });

  it('기존 재질 묶음에만 그려 드로콜을 늘리지 않고 삼각형은 3만 이하다', () => {
    const P = createParts();
    buildRiverPark(LAYOUT, P, infraColors());
    const tris = [P.concrete, P.steel, P.markings, P.glow].reduce(
      (s, m) => s + m.indices.length / 3,
      0,
    );
    expect(tris).toBeGreaterThan(0);
    expect(tris).toBeLessThanOrEqual(30000);
    expect(P.tube.indices.length + P.wash.indices.length).toBe(0);
  });
});
