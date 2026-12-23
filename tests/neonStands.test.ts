import { describe, expect, it } from 'vitest';
import { roadHeight } from '../src/buildings/roads';
import { LAYOUT } from '../src/city/layout';
import { pathPoint } from '../src/neon/lanes';
import { standCars } from '../src/neon/stands';
import { FLEET } from '../src/neon/traffic';
import { carPosition } from '../src/neon/vehicleLod';
import { CAR_MODELS, carModel, modelSize } from '../src/neon/vehicleModels';

const { paths, vehicles } = standCars(LAYOUT.taxiStands, LAYOUT.roads, roadHeight, 0, (q) =>
  FLEET.seedOf('taxi', q),
);

describe('로보택시 승강장', () => {
  it('승강장마다 한 대 넘게, 칸 수 이하로 로보택시만 선다', () => {
    expect(paths).toHaveLength(LAYOUT.taxiStands.length);
    LAYOUT.taxiStands.forEach((t, i) => {
      const cars = vehicles.filter((v) => v.path === i);
      expect(cars.length).toBeGreaterThan(0);
      expect(cars.length).toBeLessThanOrEqual(t.bays);
      for (const v of cars) expect(CAR_MODELS[carModel(v.seed)]?.name).toBe('taxi');
    });
  });

  it('차체가 파낸 칸 안에 있고 서로 닿지 않으며 차로와 같은 방향을 본다', () => {
    const taxi = modelSize(CAR_MODELS.find((m) => m.name === 'taxi')!);
    LAYOUT.taxiStands.forEach((t, i) => {
      const r = LAYOUT.roads[t.roadId]!;
      const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
      const ux = (r.b.x - r.a.x) / len;
      const uz = (r.b.z - r.a.z) / len;
      const p = paths[i]!;
      const a = pathPoint(p, 0);
      const b = pathPoint(p, 1);
      expect(((b.x - a.x) * ux + (b.z - a.z) * uz) * t.dir).toBeGreaterThan(0);
      const at: number[] = [];
      for (const v of vehicles.filter((q) => q.path === i)) {
        for (const time of [0, 1000]) expect(carPosition(v, p, time)).toEqual(carPosition(v, p, 0));
        const c = carPosition(v, p, 0)!;
        const s = (c.x - r.a.x) * ux + (c.z - r.a.z) * uz;
        const l = ((c.z - r.a.z) * ux - (c.x - r.a.x) * uz) * t.dir;
        expect(l - taxi.wid / 2).toBeGreaterThanOrEqual(r.width / 2);
        expect(l + taxi.wid / 2).toBeLessThanOrEqual(r.width / 2 + t.depth);
        expect(Math.abs(s - t.s) + taxi.len / 2).toBeLessThanOrEqual(t.length / 2);
        for (const o of at) expect(Math.abs(o - s)).toBeGreaterThan(taxi.len + 0.5);
        at.push(s);
      }
    });
  });
});
