import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import { bridgeFrame, bridgePoint, stationPlan } from '../src/infra/bridges';
import { railTracks, trackStops } from '../src/infra/bridges';
import { STATION_LEN } from '../src/infra/maglev';
import { pathPoint } from '../src/neon/lanes';
import { schedU } from '../src/neon/vehicleLod';
import {
  CAR_PITCH,
  DWELL_S,
  TRAIN_CARS,
  TRAIN_HEADWAY_S,
  TRAIN_LEN,
  planTrains,
  railLines,
  trainRun,
} from '../src/neon/trains';

const tracks = new Map(
  LAYOUT.bridges.flatMap((b) => {
    const t = railTracks(b);
    return t.length
      ? [
          [
            b.id,
            t.map((pts) => ({
              points: pts.map((p) => ({ x: p[0], y: p[1], z: p[2] })),
              stops: trackStops(b, pts),
            })),
          ] as const,
        ]
      : [];
  }),
);
const lines = railLines(tracks);
const { cars, sched } = planTrains(lines);

describe('열차 시간표', () => {
  it('편성 길이가 승강장과 같다', () => {
    expect(TRAIN_LEN).toBe(STATION_LEN);
  });

  it('역이 있는 선로의 열차는 편성 가운데를 역 가운데에 맞춰 DWELL_S 동안 선다', () => {
    for (const id of ['br-hangang-rail', 'br-cheongdam']) {
      const b = LAYOUT.bridges.find((q) => q.id === id)!;
      const f = bridgeFrame(b);
      const s = stationPlan(b, f)!.plan.s;
      const at = bridgePoint(f, s, 0, 0);
      lines.forEach((l, i) => {
        if (!l.path.id.includes(id)) return;
        expect(l.stops).toHaveLength(1);
        const mine = cars.filter((c) => c.path === i).slice(0, TRAIN_CARS);
        const still: number[] = [];
        for (let t = 0; t < 400; t += 0.5) {
          const u = mine.map((c) => schedU(sched, c.sched!, t));
          const v = schedU(sched, mine[0]!.sched!, t + 0.01) - u[0]!;
          if (Math.abs(v) > 1e-7 || u[0]! < 0 || u[0]! > 1) continue;
          still.push(t);
          const mid = (u[0]! + u[TRAIN_CARS - 1]!) / 2;
          const p = pathPoint(l.path, l.path.oneWay === 1 ? mid : 1 - mid);
          const along = (p.x - at[0]) * f.u[0] + (p.z - at[2]) * f.u[2];
          expect(Math.abs(along), l.path.id).toBeLessThan(0.5);
        }
        expect(still.length).toBeGreaterThan(DWELL_S);
      });
    }
  });

  it('속도가 끊기지 않고 주기 끝에서 처음으로 이어진다', () => {
    for (const l of lines) {
      const r = trainRun(l.path.length, l.stops);
      r.segs.forEach((q, i) => {
        const n = r.segs[i + 1];
        const dt = (n?.t ?? r.period) - q.t;
        expect(q.x + (q.v + (q.a * dt) / 2) * dt).toBeCloseTo(n?.x ?? r.loop, 6);
        expect(q.v + q.a * dt).toBeCloseTo((n ?? r.segs[0]!).v, 6);
      });
      expect(r.loop).toBeGreaterThanOrEqual(l.path.length + 2 * TRAIN_LEN - 1e-6);
      expect(r.period % TRAIN_HEADWAY_S).toBe(0);
    }
  });

  it('같은 선로의 열차는 겹치지 않고 한 편성의 량은 늘 CAR_PITCH 간격이다', () => {
    lines.forEach((l, i) => {
      const mine = cars.filter((c) => c.path === i);
      for (let t = 0; t < 200; t += 1) {
        const x = mine.map((c) => schedU(sched, c.sched!, t) * l.path.length);
        for (let k = 0; k < x.length; k += TRAIN_CARS)
          for (let j = 1; j < TRAIN_CARS; j++) {
            if (x[k]! > l.path.length || x[k + j]! < 0) continue;
            if (x[k]! < 0 || x[k + j]! > l.path.length) continue;
            expect(x[k + j - 1]! - x[k + j]!).toBeCloseTo(CAR_PITCH, 1);
          }
        const heads = x
          .filter((_, k) => k % TRAIN_CARS === 0)
          .filter((q) => q >= 0 && q <= l.path.length)
          .sort((a, b) => a - b);
        for (let k = 1; k < heads.length; k++)
          expect(heads[k]! - heads[k - 1]!).toBeGreaterThan(TRAIN_LEN + 20);
      }
    });
  });
});
