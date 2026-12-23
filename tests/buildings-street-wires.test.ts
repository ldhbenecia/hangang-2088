import { describe, expect, it } from 'vitest';
import { LAYOUT, buildingsInAabb } from '../src/city/layout';
import { GeoBuilder } from '../src/buildings/builder';
import { groundPaths, vehicleStreams } from '../src/neon/lanes';
import { planTraffic } from '../src/neon/signals';
import { FLEET } from '../src/neon/traffic';
import { signalHeads } from '../src/neon/trafficLights';
import { nearItems } from '../src/buildings/streetNear';
import { planUtility, utilityDetails } from '../src/buildings/streetWires';

describe('전봇대와 전선', () => {
  const poles = planUtility(LAYOUT);

  it('오래된 구역에만 서고 절반쯤은 스마트 폴이다', () => {
    const again = planUtility({ ...LAYOUT }); // 결과가 레이아웃마다 저장돼 있어 새 객체로 다시 구한다
    expect(again).not.toBe(poles);
    expect(again).toEqual(poles);
    expect(poles.length).toBeGreaterThan(60);
    const smart = poles.filter((p) => p.smart).length / poles.length;
    expect(smart).toBeGreaterThan(0.35);
    expect(smart).toBeLessThan(0.65);
  });

  it('건물과 겹치지 않고, 이어진 전선은 40 m 안이다', () => {
    let spans = 0;
    for (const p of poles) {
      expect(buildingsInAabb(LAYOUT, p.x - 0.3, p.z - 0.3, p.x + 0.3, p.z + 0.3)).toEqual([]);
      const q = poles[p.next];
      if (!q) continue;
      spans++;
      expect(Math.hypot(p.x - q.x, p.z - q.z)).toBeLessThanOrEqual(40);
    }
    expect(spans).toBeGreaterThan(poles.length * 0.3);
  });

  it('신호등 기둥 옆에 붙어 서지 않는다', () => {
    const { roads, slots } = LAYOUT;
    const paths = groundPaths(roads, () => 0);
    const plan = planTraffic(
      roads,
      paths,
      vehicleStreams(paths, LAYOUT.highways, { fleet: FLEET }),
      slots.filter((q) => q.kind === 'busStop'),
    );
    const heads = signalHeads(plan, roads, () => 0);
    expect(heads.length).toBeGreaterThan(100);
    const OUT = 2.1; // m, trafficLights.ts의 POLE_OUT
    const masts = heads.map((h) => ({ x: h.x + h.ox * OUT, z: h.z + h.oz * OUT }));
    let close = Infinity;
    for (const p of poles)
      for (const m of masts) close = Math.min(close, (m.x - p.x) ** 2 + (m.z - p.z) ** 2);
    expect(Math.sqrt(close)).toBeGreaterThan(2.5);
  });

  it('가장 빽빽한 골목에서도 삼각형 상한을 지킨다', () => {
    const items = utilityDetails(poles);
    let worst = 0;
    for (const p of items.filter((_, i) => i % 8 === 0)) {
      const g = new GeoBuilder(p.x, p.z);
      for (const i of nearItems(items, p)) i.emit(g);
      worst = Math.max(worst, (g.build()?.index?.count ?? 0) / 3);
    }
    expect(worst).toBeLessThan(7000);
  });
});
