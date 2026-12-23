import { describe, expect, it } from 'vitest';
import { roadHeight } from '../src/buildings/roads';
import { LAYOUT } from '../src/city/layout';
import { pathPoint } from '../src/neon/lanes';
import { findMeets } from '../src/neon/signals';
import { curbRows, parkedCars, standCars } from '../src/neon/stands';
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

describe('달리는 차가 없는 길', () => {
  const quiet = LAYOUT.roads.find(
    (r) =>
      r.kind === 'street' && r.width >= 14 && curbRows(LAYOUT.roads, new Set([r.id]), 0).length,
  )!;
  const plan = {
    paths: LAYOUT.roads.map((r) => ({ ...paths[0]!, id: `road-${r.id}` })),
    vehicles: LAYOUT.roads
      .filter((r) => r.id !== quiet.id)
      .map((r) => ({ ...vehicles[0]!, path: LAYOUT.roads.indexOf(r) })),
    turns: [],
  };
  const all = parkedCars(plan, LAYOUT.taxiStands, LAYOUT.roads, roadHeight, FLEET.seedOf);
  const curb = all.paths.slice(paths.length);

  it('그 길에만 갓길 줄이 생기고 승강장의 차는 그대로다', () => {
    expect(curb.length).toBe(curbRows(LAYOUT.roads, new Set([quiet.id]), 0).length);
    expect(all.vehicles.length).toBeGreaterThan(vehicles.length);
    expect(all.vehicles.slice(0, vehicles.length).map((v) => v.seed)).toEqual(
      vehicles.map((v) => v.seed),
    );
  });

  it('차체가 차도 안 갓길에 있고 교차로 구역에 들지 않는다', () => {
    const len = Math.hypot(quiet.b.x - quiet.a.x, quiet.b.z - quiet.a.z);
    const ux = (quiet.b.x - quiet.a.x) / len;
    const uz = (quiet.b.z - quiet.a.z) / len;
    const cuts = findMeets(LAYOUT.roads).flatMap((m) =>
      m.r === quiet ? [[m.sr, m.hr]] : m.o === quiet ? [[m.so, m.ho]] : [],
    );
    for (const v of all.vehicles.slice(vehicles.length)) {
      const size = modelSize(CAR_MODELS[carModel(v.seed)]!);
      const c = carPosition(v, all.paths[v.path - plan.paths.length]!, 0)!;
      const s = (c.x - quiet.a.x) * ux + (c.z - quiet.a.z) * uz;
      const l = Math.abs((c.z - quiet.a.z) * ux - (c.x - quiet.a.x) * uz);
      expect(l + size.wid / 2).toBeLessThan(quiet.width / 2);
      expect(l - size.wid / 2).toBeGreaterThan(quiet.width / 2 - 2.6);
      for (const [at, half] of cuts as [number, number][])
        expect(Math.abs(s - at)).toBeGreaterThan(half + size.len / 2 - 0.5);
    }
  });
});
