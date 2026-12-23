import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import { planBands } from '../src/buildings/avenueBand';
import { GeoBuilder } from '../src/buildings/builder';
import { bandDetails, planPlanters, planterBody } from '../src/buildings/streetBand';
import { Kit } from '../src/buildings/streetKit';
import { groundPaths, vehicleStreams } from '../src/neon/lanes';
import { planTraffic } from '../src/neon/signals';
import { FLEET } from '../src/neon/traffic';

const tris = (g: GeoBuilder): number => (g.build()?.index?.count ?? 0) / 3;

describe('대로 띠', () => {
  const bands = planBands(LAYOUT);

  it('넓은 대로에만 생기고 신호 교차로 구역과 승강장을 비운다', () => {
    expect(bands.length).toBeGreaterThan(20);
    const paths = groundPaths(LAYOUT.roads, () => 0);
    const { zones } = planTraffic(
      LAYOUT.roads,
      paths,
      vehicleStreams(paths, LAYOUT.highways, { fleet: FLEET }),
    );
    for (const b of bands) {
      expect(b.road.kind).toBe('arterial');
      expect(b.l1).toBeLessThan(b.road.width / 2 - 2.5); // 서비스 차로가 바깥에 남는다
      for (const z of zones.get(b.road.id) ?? []) expect(b.s0 >= z.s1 || b.s1 <= z.s0).toBe(true);
      for (const t of LAYOUT.taxiStands)
        if (t.roadId === b.road.id && t.dir === b.side)
          expect(Math.abs((b.s0 + b.s1) / 2 - t.s)).toBeGreaterThan((b.s1 - b.s0 + t.length) / 2);
    }
  });

  it('화단은 띠 안쪽 0.4 m에 들고 삼각형이 적다', () => {
    const planters = planPlanters(LAYOUT);
    const again = planPlanters({ ...LAYOUT }); // 결과가 레이아웃마다 저장돼 있어 새 객체로 다시 구한다
    expect(again).not.toBe(planters);
    expect(again).toEqual(planters);
    const narrow = Math.min(...bands.map((b) => b.l1 - b.l0));
    for (const p of planters) if (!p.wide) expect(p.w).toBeLessThanOrEqual(narrow - 0.8 + 1e-6);
    let body = 0;
    let near = 0;
    bandDetails(planters).forEach((d, i) => {
      const p = planters[i]!;
      const a = new GeoBuilder(p.x, p.z);
      planterBody(new Kit(a, p), p);
      body = Math.max(body, tris(a));
      const b = new GeoBuilder(p.x, p.z);
      d.emit(b);
      near = Math.max(near, tris(b));
    });
    expect(body).toBeLessThan(140);
    expect(near).toBeLessThan(200);
  });
});
