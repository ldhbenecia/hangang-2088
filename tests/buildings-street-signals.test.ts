import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import { GeoBuilder } from '../src/buildings/builder';
import { nearDetails } from '../src/buildings/streetFurniture';
import { nearItems } from '../src/buildings/streetNear';
import { signalDetails } from '../src/buildings/streetSignals';
import { groundPaths, vehicleStreams } from '../src/neon/lanes';
import { planTraffic } from '../src/neon/signals';
import { FLEET } from '../src/neon/traffic';
import { ARM_UP, HEAD_H, POLE_OUT, signalHeads, signalPoles } from '../src/neon/trafficLights';

describe('신호등 디테일', () => {
  const paths = groundPaths(LAYOUT.roads, () => 0);
  const streams = vehicleStreams(paths, LAYOUT.highways, { fleet: FLEET });
  const stops = LAYOUT.slots.filter((q) => q.kind === 'busStop');
  const heads = signalHeads(
    planTraffic(LAYOUT.roads, paths, streams, stops),
    LAYOUT.roads,
    () => 0,
  );
  const items = signalDetails(heads, { head: HEAD_H, out: POLE_OUT, arm: ARM_UP });

  it('받침은 neon이 세운 기둥 자리에 있고 상자는 등 뒤에 있다', () => {
    const poles = signalPoles(heads);
    items.slice(0, 200).forEach((p, i) => {
      const c = Math.cos(p.yaw);
      const s = Math.sin(p.yaw);
      const e = poles[i * 2]!.elements;
      expect(p.x + c * POLE_OUT).toBeCloseTo(e[12], 4);
      expect(p.z - s * POLE_OUT).toBeCloseTo(e[14], 4);
      const h = heads[i]!;
      expect(-s * h.fx - c * h.fz).toBeCloseTo(-1, 4); // 로컬 -z
    });
  });

  it('다른 소품과 합쳐도 삼각형 상한을 지킨다', () => {
    const all = [...nearDetails(LAYOUT), ...items].map((i) => {
      const g = new GeoBuilder(i.x, i.z);
      i.emit(g);
      return { ...i, tris: (g.build()?.index?.count ?? 0) / 3 };
    });
    const sum = (list: readonly { tris: number }[]): number => list.reduce((n, i) => n + i.tris, 0);
    let worst = 0;
    for (const p of all) worst = Math.max(worst, sum(nearItems(all, p) as typeof all));
    expect(worst).toBeLessThan(10000);
  });
});
