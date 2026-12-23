import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { LAYOUT, highwaySamples, surfaceHeight } from '../src/city/layout';
import type { Road } from '../src/city/types';
import {
  bridgePaths,
  groundPaths,
  highwayPath,
  pathLoop,
  pathPoint,
  serviceLane,
  vehicleStreams,
  WIDE_ROAD_M,
  type Path,
  type Vehicle,
} from '../src/neon/lanes';
import {
  CYCLE_S,
  crossingWindows,
  greenAt,
  LANE_LAG_S,
  planTraffic,
  signalGreen,
  ZONE_PAD_M,
  type Junction,
} from '../src/neon/signals';
import { carModel, CAR_MODELS, modelSize } from '../src/neon/vehicleModels';
import { FLEET } from '../src/neon/traffic';
import { roadLanes } from '../src/buildings/roads';
import {
  HEAD_H,
  NEAR_POLES,
  POLE_R,
  nearPoleFinder,
  signalHeads,
  signalPoles,
} from '../src/neon/trafficLights';
import { carPosition, schedU } from '../src/neon/vehicleLod';
import { WAIT, crossingAt, crossingPlan, planWalkers } from '../src/neon/walkers';

const base: Path[] = [
  ...groundPaths(LAYOUT.roads, (x, z) => surfaceHeight(x, z)),
  ...bridgePaths(LAYOUT.bridges),
  ...LAYOUT.highways.map((h) => highwayPath(h.id, highwaySamples(h, 6), h.closed)),
];
const streams = vehicleStreams(base, LAYOUT.highways, { fleet: FLEET });
const busStops = LAYOUT.slots.filter((q) => q.kind === 'busStop');
const plan = planTraffic(LAYOUT.roads, base, streams, busStops);
const paths = plan.paths; // 도는 차의 경로까지
const index = new Map(paths.map((p, i) => [p.id, i]));
const roads = new Map(LAYOUT.roads.map((r) => [r.id, r]));
const lenOf = (r: Road): number => Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
const carLen = (v: Vehicle): number => modelSize(CAR_MODELS[carModel(v.seed)]!).len;

const SIM_S = 600;
const STEP_S = 0.25;
const STEPS = SIM_S / STEP_S;

// 경로마다 보이는 차의 경로 위 거리(m)를 시각마다 미리 계산한다. 숨은 차는 NaN
const sim = new Map<number, { cars: Vehicle[]; s: Float32Array }>();
for (const v of plan.vehicles) {
  if (!v.sched) continue;
  const g = sim.get(v.path);
  if (g) g.cars.push(v);
  else sim.set(v.path, { cars: [v], s: new Float32Array(0) });
}
for (const [pi, g] of sim) {
  const L = (paths[pi] as Path).length;
  g.s = new Float32Array(g.cars.length * STEPS);
  g.cars.forEach((v, k) => {
    for (let i = 0; i < STEPS; i++) {
      const u = schedU(plan.sched, v.sched as NonNullable<Vehicle['sched']>, i * STEP_S);
      g.s[k * STEPS + i] = u < 0 || u > 1 ? NaN : (v.dir > 0 ? u : 1 - u) * L;
    }
  });
}

describe('신호 교차로', () => {
  it('같은 입력은 같은 신호와 궤적을 낸다', () => {
    const again = planTraffic(LAYOUT.roads, base, streams, busStops);
    expect(again.junctions).toEqual(plan.junctions);
    expect(again.sched).toEqual(plan.sched);
    expect(again.vehicles.length).toBe(plan.vehicles.length);
  });

  it('교차하는 두 길은 다른 단계이고 단계의 초록은 한 주기 안에서 겹치지 않는다', () => {
    expect(plan.junctions.length).toBeGreaterThan(500);
    for (const J of plan.junctions) {
      expect(new Set(J.phase).size).toBeGreaterThan(1);
      const last = J.green[J.green.length - 1] as readonly [number, number];
      expect(last[1]).toBeLessThanOrEqual(CYCLE_S);
      J.green.forEach(([g0, g1], i) => {
        expect(g1).toBeGreaterThanOrEqual(g0);
        const next = J.green[i + 1];
        if (next) expect(next[0]).toBeGreaterThan(g1);
      });
      for (let t = 0; t < CYCLE_S; t += 0.5)
        expect(J.green.filter((_, c) => signalGreen(J, c, J.offset + t)).length).toBeLessThan(2);
    }
  });

  it('지상 차가 신호에 서고 대부분의 지상 길에 차가 다닌다', () => {
    const ground = base.filter((p) => p.kind === 'ground').length;
    const served = new Set(plan.rows.map((r) => (paths[r.path] as Path).id));
    for (const t of plan.turns) for (const l of t.legs) served.add(`road-${l.road}`);
    expect(ground - served.size).toBeLessThanOrEqual(11); // 남은 것은 대로가 낀 비스듬한 교차와 T자
    let stopped = 0;
    for (const g of sim.values())
      for (let k = 0; k < g.cars.length; k++)
        for (let i = 1; i < STEPS; i++) {
          const a = g.s[k * STEPS + i - 1] as number;
          const b = g.s[k * STEPS + i] as number;
          if (Math.abs(a - b) < 1e-3) stopped++;
        }
    expect(stopped).toBeGreaterThan(STEPS * 50);
  });

  it('600 s 동안 지상 교차로마다 두 길의 차가 함께 교차로에 있는 시간이 0.5% 이하', () => {
    let checked = 0;
    let worst = 0;
    const live = [...roads.values()].filter((r) => sim.has(index.get(`road-${r.id}`) ?? -1));
    for (let i = 0; i < live.length; i++)
      for (let k = i + 1; k < live.length; k++) {
        const r = live[i] as Road;
        const o = live[k] as Road;
        const rx = r.b.x - r.a.x;
        const rz = r.b.z - r.a.z;
        const sx = o.b.x - o.a.x;
        const sz = o.b.z - o.a.z;
        const den = rx * sz - rz * sx;
        if (Math.abs(den) < 1e-9) continue;
        const t = ((o.a.x - r.a.x) * sz - (o.a.z - r.a.z) * sx) / den;
        const u = ((o.a.x - r.a.x) * rz - (o.a.z - r.a.z) * rx) / den;
        if (t < -0.02 || t > 1.02 || u < -0.02 || u > 1.02) continue;
        const sin = Math.abs(den) / (lenOf(r) * lenOf(o));
        const gr = sim.get(index.get(`road-${r.id}`) as number);
        const go = sim.get(index.get(`road-${o.id}`) as number);
        if (!gr || !go) continue;
        const inBox = (g: typeof gr, s: number, half: number, step: number): boolean =>
          g.cars.some((v, c) => {
            const x = g.s[c * STEPS + step] as number;
            return Math.abs(x - s) < half / sin + carLen(v) / 2;
          });
        let both = 0;
        for (let step = 0; step < STEPS; step++)
          if (
            inBox(gr, t * lenOf(r), o.width / 2, step) &&
            inBox(go, u * lenOf(o), r.width / 2, step)
          )
            both++;
        worst = Math.max(worst, both / STEPS);
        checked++;
      }
    expect(checked).toBeGreaterThan(1000);
    expect(worst).toBeLessThanOrEqual(0.005);
  });

  it('600 s 동안 지상 차의 바닥 사각형(길이 × 폭, 방향 포함)이 다른 차와 겹치는 몫이 0.5% 이하', () => {
    const cars = [...sim.values()].flatMap((g) => g.cars.map((v, k) => ({ v, g, k })));
    const dims = cars.map(({ v }) => {
      const h = modelSize(CAR_MODELS[carModel(v.seed)]!);
      return [h.len, h.wid] as const;
    });
    type Box = { x: number; z: number; fx: number; fz: number };
    const boxAt = (i: number, step: number): Box | null => {
      const { v, g, k } = cars[i] as (typeof cars)[number];
      const s = g.s[k * STEPS + step] as number;
      if (Number.isNaN(s)) return null;
      const p = paths[v.path] as Path;
      const a = pathPoint(p, s / p.length - 0.5 / p.length);
      const b = pathPoint(p, s / p.length + 0.5 / p.length);
      const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const fx = ((b.x - a.x) / l) * v.dir;
      const fz = ((b.z - a.z) / l) * v.dir;
      const q = pathPoint(p, s / p.length);
      return { x: q.x - fz * v.lane, z: q.z + fx * v.lane, fx, fz };
    };
    const reach = (h: Box, d: readonly [number, number], ax: number, az: number): number =>
      (Math.abs(h.fx * ax + h.fz * az) * d[0]) / 2 + (Math.abs(-h.fz * ax + h.fx * az) * d[1]) / 2;
    const hits = (A: Box, da: readonly [number, number], B: Box, db: readonly [number, number]) =>
      [
        [A.fx, A.fz],
        [-A.fz, A.fx],
        [B.fx, B.fz],
        [-B.fz, B.fx],
      ].every(
        ([ax, az]) =>
          Math.abs((B.x - A.x) * (ax as number) + (B.z - A.z) * (az as number)) <
          reach(A, da, ax as number, az as number) + reach(B, db, ax as number, az as number),
      );
    let seen = 0;
    let bad = 0;
    let samePath = 0;
    for (let step = 0; step < STEPS; step += 2) {
      const grid = new Map<string, number[]>();
      const boxes = cars.map((_, i) => boxAt(i, step));
      boxes.forEach((q, i) => {
        if (!q) return;
        seen++;
        const key = `${Math.floor(q.x / 20)},${Math.floor(q.z / 20)}`;
        grid.set(key, [...(grid.get(key) ?? []), i]);
      });
      const hit = new Set<number>();
      boxes.forEach((A, i) => {
        if (!A) return;
        const gx = Math.floor(A.x / 20);
        const gz = Math.floor(A.z / 20);
        for (let dx = -1; dx <= 1; dx++)
          for (let dz = -1; dz <= 1; dz++)
            for (const j of grid.get(`${gx + dx},${gz + dz}`) ?? []) {
              const B = boxes[j];
              if (j <= i || !B || !hits(A, dims[i] as never, B, dims[j] as never)) continue;
              hit.add(i).add(j);
              if (cars[i]?.v.path === cars[j]?.v.path) samePath++;
            }
      });
      bad += hit.size;
    }
    expect(seen).toBeGreaterThan(100_000);
    expect(samePath).toBe(0); // 같은 길의 옆 차로, 긴 차, 정지 줄
    expect(bad / seen).toBeLessThanOrEqual(0.005);
  });

  it('지상 차는 순간이동하지 않고 뒤로 가지 않으며 길 가운데서 사라지지 않는다', () => {
    const vmax = 50 / 3.6; // m/s, SPEED_KMH ground 상한
    let moves = 0;
    const bad = { back: 0, jump: 0, vanish: 0 };
    const where: string[] = [];
    for (const [pi, g] of sim) {
      const p = paths[pi] as Path;
      const edge = p.fade + 1; // 끝에서는 줄어들며 숨는다
      g.cars.forEach((v, k) => {
        for (let i = 1; i < STEPS; i++) {
          const a = g.s[k * STEPS + i - 1] as number;
          const b = g.s[k * STEPS + i] as number;
          const aOn = !Number.isNaN(a);
          const bOn = !Number.isNaN(b);
          if (aOn && bOn) {
            moves++;
            const ds = (b - a) * v.dir; // s는 경로 좌표라 역방향 차는 줄어든다
            if (ds < -0.01) bad.back++;
            else if (ds > vmax * STEP_S * 1.2 + 0.05) bad.jump++;
            else continue;
            if (where.length < 8) where.push(`${p.id}@${a.toFixed(1)}→${b.toFixed(1)}`);
          } else if (aOn !== bOn) {
            const at = aOn ? a : b;
            if (at > edge && at < p.length - edge) {
              bad.vanish++;
              if (where.length < 8) where.push(`${p.id} vanish@${at.toFixed(1)}`);
            }
          }
        }
      });
    }
    expect(moves).toBeGreaterThan(100_000);
    expect(bad, where.join(' ')).toEqual({ back: 0, jump: 0, vanish: 0 });
  });

  it('지상 차는 칠한 차로 가운데에만 서고 가장 넓은 차도 옆 차와 0.6 m, 연석과 0.25 m 넘게 떨어진다', () => {
    const widest = Math.max(...CAR_MODELS.map((m) => modelSize(m).wid));
    let n = 0;
    for (const v of plan.vehicles) {
      const p = paths[v.path] as Path;
      if (p.kind !== 'ground' || v.path >= base.length) continue;
      const lanes = roadLanes(p.width ?? 0, !!p.arterial);
      expect(
        lanes.some((c) => Math.abs(c - v.lane) < 1e-9),
        p.id,
      ).toBe(true);
      n++;
    }
    expect(n).toBeGreaterThan(1000);
    for (const r of LAYOUT.roads) {
      const lanes = roadLanes(r.width, r.kind === 'arterial');
      for (let k = 1; k < lanes.length; k++)
        expect((lanes[k] as number) - (lanes[k - 1] as number) - widest).toBeGreaterThanOrEqual(
          0.6,
        );
      if (lanes.length > 1)
        expect(r.width / 2 - (lanes.at(-1) as number) - widest / 2).toBeGreaterThanOrEqual(0.25);
      else expect(lanes[0]).toBeGreaterThanOrEqual(1.6); // 좁은 길은 맞은편 차와 3.2 m
    }
  });

  it('같은 길의 차는 앞뒤 1.5 m, 옆 0.6 m 넘게 떨어져 있다', () => {
    const cars = [...sim.values()].flatMap((g) => g.cars.map((v, k) => ({ v, g, k })));
    let close = 0;
    let pairs = 0;
    const where: string[] = [];
    for (let step = 0; step < STEPS; step += 4) {
      const byPath = new Map<number, { v: Vehicle; s: number }[]>();
      for (const { v, g, k } of cars) {
        const s = g.s[k * STEPS + step] as number;
        if (Number.isNaN(s)) continue;
        const list = byPath.get(v.path) ?? [];
        list.push({ v, s });
        byPath.set(v.path, list);
      }
      for (const [pi, list] of byPath) {
        for (let i = 0; i < list.length; i++)
          for (let j = i + 1; j < list.length; j++) {
            const A = list[i] as { v: Vehicle; s: number };
            const B = list[j] as { v: Vehicle; s: number };
            if (A.v.dir !== B.v.dir) continue;
            const ha = CAR_MODELS[carModel(A.v.seed)]?.hulls[0];
            const hb = CAR_MODELS[carModel(B.v.seed)]?.hulls[0];
            const along = Math.abs(A.s - B.s) - ((ha?.len ?? 0) + (hb?.len ?? 0)) / 2;
            const side = Math.abs(A.v.lane - B.v.lane) - ((ha?.wid ?? 0) + (hb?.wid ?? 0)) / 2;
            if (along >= 1.5 || side >= 0.6) continue;
            pairs++;
            if (along > -1e-6 || side > -1e-6) close++;
            if (where.length < 8)
              where.push(
                `${(paths[pi] as Path).id} along=${along.toFixed(2)} side=${side.toFixed(2)}`,
              );
          }
      }
    }
    expect(pairs, where.join(' ')).toBe(0);
    expect(close).toBe(0);
  });

  // 그 길을 그 방향으로 달리는 차의 자리(길의 a에서 m). 교차로에서 돌아 드나드는 차도 센다
  const onRoad = (roadId: number, dir: 1 | -1): ((step: number) => number)[] => {
    const L = lenOf(roads.get(roadId) as Road);
    const g = sim.get(index.get(`road-${roadId}`) as number);
    const out = (g?.cars ?? []).flatMap((v, k) =>
      v.dir === dir ? [(step: number): number => g?.s[k * STEPS + step] as number] : [],
    );
    plan.turns.forEach((t, i) => {
      const h = sim.get(base.length + i);
      for (const leg of t.legs)
        if (leg.road === roadId && leg.dir === dir)
          h?.cars.forEach((_, k) =>
            out.push((step) => {
              const x = h.s[k * STEPS + step] as number;
              if (!(x >= leg.x0 && x <= leg.x1)) return NaN;
              return dir > 0 ? x + leg.shift : L - x - leg.shift;
            }),
          );
    });
    return out;
  };

  // 움직이는 차가 없는 몫: 그 방향의 보이는 차가 0.25 s에 0.1 m 넘게 가는 일이 하나도 없는 시간
  const idleShare = (roadId: number, dir: 1 | -1): number => {
    const cars = onRoad(roadId, dir);
    let idle = 0;
    for (let i = 1; i < STEPS; i++)
      if (!cars.some((at) => Math.abs(at(i - 1) - at(i)) > 0.1)) idle++;
    return idle / STEPS;
  };

  const teheran = LAYOUT.roads.find(
    (r) => Math.hypot(r.a.x - 559, r.a.z - 592) < 5 && Math.hypot(r.b.x - 1073, r.b.z - 389) < 5,
  ) as Road;

  it('테헤란로는 두 방향 모두 움직이는 차가 없는 때가 8% 이하', () => {
    for (const dir of [1, -1] as const)
      expect(idleShare(teheran.id, dir), `dir ${dir}`).toBeLessThan(0.08);
  });

  it('400 m가 넘는 대로는 모두 움직이는 차가 없는 때가 20% 이하', () => {
    const long = LAYOUT.roads.filter((r) => r.width >= WIDE_ROAD_M && lenOf(r) >= 400);
    expect(long.length).toBeGreaterThanOrEqual(6); // 종로, 한강대로, 강남대로, 테헤란로, 영동대로, 올림픽로
    for (const r of long)
      for (const dir of [1, -1] as const)
        expect(idleShare(r.id, dir), `road-${r.id} dir ${dir}`).toBeLessThanOrEqual(0.2);
  });

  it('300 m가 넘는 대로는 200 m 구간에 차가 한 대도 없는 때가 드물고 테헤란로는 더 드물다', () => {
    const emptyShare = (r: Road, dir: 1 | -1): number => {
      const L = lenOf(r);
      const cars = onRoad(r.id, dir);
      const windows = Math.ceil((L - 200) / 50) + 1; // 길 전체를 50 m쯤 간격으로 덮는다
      const gap = (L - 200) / (windows - 1);
      let empty = 0;
      let n = 0;
      for (let step = 0; step < STEPS; step += 8) {
        const at = cars.map((q) => q(step)).filter((x) => !Number.isNaN(x));
        for (let w = 0; w < windows; w++, n++)
          if (!at.some((s) => s >= w * gap && s < w * gap + 200)) empty++;
      }
      return empty / n;
    };
    const long = LAYOUT.roads.filter((r) => r.width >= WIDE_ROAD_M && lenOf(r) >= 300);
    const shares = long.flatMap((r) => ([1, -1] as const).map((dir) => emptyShare(r, dir)));
    expect(shares.reduce((a, b) => a + b, 0) / shares.length).toBeLessThan(0.15);
    const [a, b] = ([1, -1] as const).map((dir) => emptyShare(teheran, dir)) as [number, number];
    expect(Math.max(a, b)).toBeLessThan(0.1);
  });

  it('지상 차가 드물고 로봇 차로(serviceLane)에는 정류장 쪽을 빼고 차가 없다', () => {
    let shown = 0;
    for (const g of sim.values()) for (const s of g.s) if (!Number.isNaN(s)) shown++;
    expect(shown / STEPS).toBeGreaterThan(300);
    expect(shown / STEPS).toBeLessThan(500); // 2088년에는 개인 승용차가 드물다. 절반으로 줄이기 전에는 966대
    const bus = new Set(plan.rows.filter((r) => r.dwell).map((r) => `${r.path}:${r.dir}`));
    let free = 0;
    for (const r of LAYOUT.roads) {
      const lane = serviceLane(r);
      const pi = index.get(`road-${r.id}`);
      if (lane === undefined || pi === undefined) continue;
      for (const dir of [1, -1] as const) {
        if (bus.has(`${pi}:${dir}`)) continue;
        free++;
        expect(
          plan.vehicles.some((v) => v.path === pi && v.dir === dir && v.lane === lane),
          `road-${r.id}`,
        ).toBe(false);
      }
    }
    expect(free).toBeGreaterThan(20);
  });

  it('줄의 맨 앞 차는 정지선에서 초록이 켜질 때 1 s 안에 출발한다', () => {
    expect(LANE_LAG_S).toBeLessThan(1);
    let checked = 0;
    for (const row of plan.rows) {
      const p = paths[row.path] as Path;
      const roadId = Number(p.id.slice('road-'.length));
      const zones = plan.zones.get(roadId) ?? [];
      const segs = row.built.leader.segs;
      segs.forEach((q, i) => {
        if (q.v !== 0 || q.a !== 0 || q.x < 0) return;
        if (row.dwell && Math.abs(q.x - row.dwell.x) < 1e-3) return;
        const end = segs[i + 1]?.t ?? row.built.leader.t;
        const z = zones.find(
          (zz) => Math.abs((row.dir > 0 ? zz.s0 : p.length - zz.s1) - q.x) < 1e-3,
        );
        expect(z).toBeDefined();
        if (!z) return;
        const G = greenAt(plan.junctions[z.j] as Junction, z.c, end + 1e-3);
        expect(G).not.toBeNull();
        expect(end - (G as [number, number])[0]).toBeLessThan(1e-3);
        checked++;
      });
    }
    expect(checked).toBeGreaterThan(300);
  });

  it('고가와 대교의 같은 차로 차는 앞차와 겹치지 않는다', () => {
    const lanes = new Map<string, Vehicle[]>();
    for (const v of plan.vehicles) {
      const p = paths[v.path] as Path;
      if (p.kind !== 'bridge' && p.kind !== 'highway') continue;
      const key = `${v.path}:${v.dir}:${v.lane}`;
      lanes.set(key, [...(lanes.get(key) ?? []), v]);
    }
    expect(lanes.size).toBeGreaterThan(20);
    for (const cars of lanes.values()) {
      const p = paths[(cars[0] as Vehicle).path] as Path;
      const loop = p.length * pathLoop(p);
      const us = cars.map((v) => ({ u: v.u0 * loop, len: carLen(v) })).sort((a, b) => a.u - b.u);
      us.forEach((q, i) => {
        const n = us[(i + 1) % us.length] as { u: number; len: number };
        const next = i + 1 < us.length ? n.u : n.u + loop;
        if (us.length > 1) expect(next - q.u - (q.len + n.len) / 2).toBeGreaterThan(1.2);
      });
    }
  });

  it('고가와 대교에 자율주행 군집과 화물 포드 열차가 촘촘히 붙어 달린다', () => {
    const lanes = new Map<string, Vehicle[]>();
    for (const v of plan.vehicles) {
      const p = paths[v.path] as Path;
      if (p.kind !== 'bridge' && p.kind !== 'highway') continue;
      const key = `${v.path}:${v.dir}:${v.lane}`;
      lanes.set(key, [...(lanes.get(key) ?? []), v]);
    }
    const runs = { pod: 0, cargo: 0 };
    for (const cars of lanes.values()) {
      const p = paths[(cars[0] as Vehicle).path] as Path;
      const loop = p.length * pathLoop(p);
      const sorted = [...cars].sort((a, b) => a.u0 - b.u0);
      let run = 1;
      sorted.forEach((v, i) => {
        const n = sorted[i + 1];
        const name = CAR_MODELS[carModel(v.seed)]!.name;
        const same = n && CAR_MODELS[carModel(n.seed)]!.name === name;
        const gap = n ? (n.u0 - v.u0) * loop - (carLen(v) + carLen(n)) / 2 : Infinity;
        if (same && gap < 3) run++;
        else {
          if (run >= 3 && (name === 'pod' || name === 'cargo')) runs[name]++;
          run = 1;
        }
      });
    }
    expect(runs.pod).toBeGreaterThan(10);
    expect(runs.cargo).toBeGreaterThan(5);
  });

  it('고가와 대교의 옆 차로에 나란히 선 두 차는 0.6 m 넘게 떨어진다', () => {
    const wid = (v: Vehicle): number => modelSize(CAR_MODELS[carModel(v.seed)]!).wid;
    let checked = 0;
    paths.forEach((p, pi) => {
      if (p.kind !== 'bridge' && p.kind !== 'highway') return;
      for (const dir of [1, -1] as const) {
        const widest = new Map<number, number>();
        for (const v of streams)
          if (v.path === pi && v.dir === dir)
            widest.set(v.lane, Math.max(widest.get(v.lane) ?? 0, wid(v)));
        const lanes = [...widest.keys()].sort((a, b) => a - b);
        for (let i = 1; i < lanes.length; i++) {
          const a = lanes[i - 1] as number;
          const b = lanes[i] as number;
          expect(
            b - a - ((widest.get(a) as number) + (widest.get(b) as number)) / 2,
            p.id,
          ).toBeGreaterThanOrEqual(0.6 - 1e-9);
          checked++;
        }
      }
    });
    expect(checked).toBeGreaterThan(20);
  });

  it('버스 정류장이 있는 길의 바깥 차로는 무리 맨 앞이 버스고 정류장에 서다 떠난다', () => {
    const bus = plan.rows.filter((r) => r.dwell);
    expect(bus.length).toBeGreaterThan(busStops.length * 0.9);
    for (const row of bus) {
      const cars = plan.vehicles.filter((v) => v.sched?.base === row.base);
      expect(cars.length).toBeGreaterThan(0);
      for (const v of cars)
        if (v.sched!.back === 0) expect(CAR_MODELS[carModel(v.seed)]!.name).toBe('bus');
      const d = row.dwell!;
      const stop = row.built.leader.segs.find((q) => q.v === 0 && Math.abs(q.x - d.x) < 1e-3);
      expect(stop).toBeDefined();
      const p = paths[row.path] as Path;
      const at = pathPoint(p, row.dir > 0 ? d.x / p.length : 1 - d.x / p.length);
      const shelter = busStops.map((q) => Math.hypot(q.x - at.x, q.z - at.z));
      expect(Math.min(...shelter)).toBeLessThan((p.width ?? 0) / 2 + 4 + 30); // 슬롯이 교차로 안이면 그 앞뒤에 선다
    }
  });

  it('대로의 정류장 차로에는 버스 뒤로 셔틀이나 배송 밴이 간격을 두고 따라온다', () => {
    let pairs = 0;
    let rows = 0;
    for (const row of plan.rows.filter((r) => r.dwell)) {
      const r = LAYOUT.roads.find((q) => `road-${q.id}` === (paths[row.path] as Path).id)!;
      const cars = plan.vehicles.filter((v) => v.sched?.base === row.base);
      if (serviceLane(r) === undefined || Math.abs(cars[0]!.lane) !== serviceLane(r)) continue;
      rows++;
      const names = cars.map((v) => CAR_MODELS[carModel(v.seed)]!.name);
      for (const [i, v] of cars.entries())
        expect(v.sched!.back === 0 ? ['bus'] : ['shuttle', 'van']).toContain(names[i]);
      if (row.built.n === 2) pairs++;
    }
    expect(rows).toBeGreaterThan(5);
    expect(pairs / rows).toBeGreaterThan(0.6);
  });

  describe('교차로에서 도는 차', () => {
    const crossing = plan.turns.filter((t) => t.busy); // 나머지는 막다른 끝에서 돌아 나온다
    const shownOf = (turning: boolean): number => {
      let n = 0;
      for (const [pi, g] of sim)
        if ((pi >= base.length && !!plan.turns[pi - base.length]!.busy) === turning)
          for (const s of g.s) if (!Number.isNaN(s)) n++;
      return n / STEPS;
    };
    const boxes = LAYOUT.roads
      .filter((r) => r.kind !== 'stair')
      .map((r) => {
        const L = lenOf(r);
        return { r, L, dx: (r.b.x - r.a.x) / L, dz: (r.b.z - r.a.z) / L };
      });
    const onRoad = (x: number, z: number): boolean =>
      boxes.some(({ r, L, dx, dz }) => {
        const s = (x - r.a.x) * dx + (z - r.a.z) * dz;
        const l = (z - r.a.z) * dx - (x - r.a.x) * dz;
        return s > -0.6 && s < L + 0.6 && Math.abs(l) < r.width / 2;
      });

    it('보이는 지상 차의 15~25%가 돌고 우회전과 좌회전이 모두 있다', () => {
      const share = shownOf(true) / (shownOf(true) + shownOf(false));
      expect(share).toBeGreaterThan(0.15);
      expect(share).toBeLessThan(0.25);
      const right = crossing.filter((t) => t.side > 0).length;
      expect(right).toBeGreaterThan(20);
      expect(crossing.length - right).toBeGreaterThan(20);
    });

    it('도는 동안 차체 네 모서리가 차도 안에 있다', () => {
      const off: string[] = [];
      for (const t of plan.turns) {
        const m = modelSize(CAR_MODELS[carModel(t.seed)]!);
        for (let x = t.slow.x0 - 4; x <= t.slow.x1 + 4; x += 0.5) {
          const c = pathPoint(t.path, x / t.path.length);
          const a = pathPoint(t.path, (x - 2) / t.path.length);
          const b = pathPoint(t.path, (x + 2) / t.path.length);
          const l = Math.hypot(b.x - a.x, b.z - a.z);
          const fx = (b.x - a.x) / l;
          const fz = (b.z - a.z) / l;
          for (const [f, w] of [
            [0.5, 0.5],
            [0.5, -0.5],
            [-0.5, 0.5],
            [-0.5, -0.5],
          ] as const) {
            const px = c.x + fx * f * m.len - fz * w * m.wid;
            const pz = c.z + fz * f * m.len + fx * w * m.wid;
            if (!onRoad(px, pz)) off.push(`${t.path.id}@${x.toFixed(1)}`);
          }
        }
      }
      expect(off.slice(0, 8)).toEqual([]);
    });

    it('호에서는 5 m/s 아래로 줄이고 방향지시등 자리가 호 가운데다', () => {
      for (const t of plan.turns) {
        const segs = t.built.leader.segs;
        for (const q of segs)
          if (q.x >= t.slow.x0 - 1e-6 && q.x < t.slow.x1 - 0.5) expect(q.v).toBeLessThan(5);
      }
      for (const v of plan.vehicles.filter((q) => q.path >= base.length)) {
        const t = plan.turns[v.path - base.length]!;
        expect(Math.sign(v.speed)).toBe(t.side);
        const at = Math.abs(v.speed) * t.path.length;
        expect(at).toBeGreaterThan(t.slow.x0);
        expect(at).toBeLessThan(t.slow.x1);
      }
    });

    it('막다른 길의 차는 끝에서 맞은편 차로로 돌아 나온다', () => {
      const loops = plan.turns.filter((t) => !t.busy);
      expect(loops.length).toBeGreaterThan(80);
      for (const t of loops) {
        const [A, B] = t.legs;
        expect(B.road).toBe(A.road);
        expect(B.dir).toBe(-A.dir);
        const r = roads.get(A.road)!;
        const end = A.dir > 0 ? r.b : r.a;
        const at = pathPoint(t.path, t.mid / t.path.length);
        const gap = Math.hypot(at.x - end.x, at.z - end.z);
        expect(gap, t.path.id).toBeGreaterThan(1);
        expect(gap, t.path.id).toBeLessThan(3);
      }
    });

    it('도는 차가 횡단보도를 지나는 때에는 보행 시간이 열리지 않는다', () => {
      const table = crossingWindows(plan, paths);
      const inner = ZONE_PAD_M - 3.5;
      const opens = (road: number, s: number, t: number): boolean => {
        const w = table(road, s);
        const k = (((t - w.open[0]) % CYCLE_S) + CYCLE_S) % CYCLE_S;
        return w.period === 0 || k < w.open[1] - w.open[0] - 1e-6;
      };
      const zoned = (road: number, s: number): boolean =>
        !!plan.zones.get(road)?.some((q) => s >= q.s0 + inner && s <= q.s1 - inner);
      const bad: string[] = [];
      let cuts = 0;
      let passes = 0;
      for (const t of plan.turns) {
        const b = t.busy;
        if (b && zoned(b.road, (b.s0 + b.s1) / 2)) {
          cuts++;
          if (opens(b.road, (b.s0 + b.s1) / 2, b.t0 + b.dt / 2)) bad.push(`${t.path.id} 교차로`);
        }
        for (const leg of t.legs) {
          const x = (leg.x0 + leg.x1) / 2;
          const along = x + leg.shift;
          const s = leg.dir > 0 ? along : paths[index.get(`road-${leg.road}`)!]!.length - along;
          if (zoned(leg.road, s)) continue;
          passes++;
          if (opens(leg.road, s, t.built.leader.tin(x))) bad.push(`${t.path.id} 길 ${leg.road}`);
        }
      }
      expect(cuts).toBeGreaterThan(50);
      expect(passes).toBeGreaterThan(50);
      expect(bad).toEqual([]);
    });

    it('교차로는 나오는 길의 초록에만 지난다', () => {
      for (const t of crossing) {
        const [A, B] = t.legs;
        const L = lenOf(roads.get(A.road)!);
        const s = A.dir > 0 ? t.slow.x0 : L - t.slow.x0;
        const z = plan.zones.get(A.road)!.find((q) => s > q.s0 && s < q.s1)!;
        const J = plan.junctions[z.j]!;
        const zb = plan.zones.get(B.road)!.find((q) => q.j === z.j)!;
        expect(zb.c).not.toBe(z.c);
        for (const x of [t.slow.x0, t.slow.x1]) {
          const tt = t.built.leader.tin(x);
          expect(signalGreen(J, z.c, tt) || signalGreen(J, z.c, tt - 3)).toBe(true); // 전적색 3 s 안에는 비운다
        }
      }
    });
  });

  it('CPU 위치는 숨은 차를 빼고 경로 위에 있다', () => {
    const v = plan.vehicles.find((q) => q.sched) as Vehicle;
    let shown = 0;
    for (let t = 0; t < 200; t += 1) {
      const q = carPosition(v, paths[v.path] as Path, t, plan.sched);
      if (q) shown++;
    }
    expect(shown).toBeGreaterThan(0);
    expect(shown).toBeLessThan(200);
  });
});

describe('보행 신호', () => {
  const table = crossingWindows(plan, paths);
  const waits = planWalkers(LAYOUT).filter((w) => w.kind === WAIT);
  const plans = waits.map((w) => crossingPlan(w, table(w.road, w.s), w.delay / 6.28));

  it('대기 보행자는 모두 건널 기회를 얻는다', () => {
    expect(waits.length).toBeGreaterThan(500);
    expect(plans.filter((p) => p.period <= 0).length).toBe(0);
  });

  it('신호 교차로의 횡단보도는 그 길의 빨간불에만 열린다', () => {
    let checked = 0;
    for (const w of waits) {
      const z = plan.zones.get(w.road)?.find((q) => w.s >= q.s0 + 6.5 && w.s <= q.s1 - 6.5);
      if (!z) continue;
      const J = plan.junctions[z.j];
      const win = table(w.road, w.s);
      if (!J) continue;
      for (let t = 0; t < CYCLE_S; t += 1)
        if (signalGreen(J, z.c, win.open[0] + t))
          expect(t).toBeGreaterThanOrEqual(win.open[1] - win.open[0] - 1e-6);
      checked++;
    }
    expect(checked).toBeGreaterThan(300);
  });

  it('600 s 동안 차도 위 보행자가 그 길의 차와 겹치는 시간이 0.1% 이하', () => {
    let onRoad = 0;
    let hit = 0;
    let turnHit = 0;
    const turnsOn = new Map<number, { path: Path; s: Float32Array; n: number; len: number }[]>();
    plan.turns.forEach((t, k) => {
      const g = sim.get(base.length + k)!;
      for (const leg of t.legs) {
        const list = turnsOn.get(leg.road) ?? [];
        list.push({ path: t.path, s: g.s, n: g.cars.length, len: carLen(g.cars[0]!) });
        turnsOn.set(leg.road, list);
      }
    });
    waits.forEach((w, i) => {
      const p = plans[i];
      const r = roads.get(w.road);
      const g = sim.get(index.get(`road-${w.road}`) ?? -1);
      if (!p || p.period <= 0 || !r || !g || i % 3 !== 0) return;
      const L = lenOf(r);
      const dx = (r.b.x - r.a.x) / L;
      const dz = (r.b.z - r.a.z) / L;
      for (let step = 0; step < STEPS; step++) {
        const q = crossingAt(w, p, step * STEP_S);
        const x = w.a[0] + (w.b[0] - w.a[0]) * q;
        const z = w.a[2] + (w.b[2] - w.a[2]) * q;
        if (Math.abs((x - r.a.x) * -dz + (z - r.a.z) * dx) > r.width / 2) continue;
        onRoad++;
        const along = (x - r.a.x) * dx + (z - r.a.z) * dz;
        if (
          g.cars.some(
            (v, c) => Math.abs((g.s[c * STEPS + step] as number) - along) < carLen(v) / 2 + 0.5,
          )
        )
          hit++;
        for (const q of turnsOn.get(w.road) ?? [])
          for (let c = 0; c < q.n; c++) {
            const at = q.s[c * STEPS + step] as number;
            if (Number.isNaN(at)) continue;
            const u = at / q.path.length;
            const p0 = pathPoint(q.path, u);
            if (Math.hypot(p0.x - x, p0.z - z) > 5) continue;
            const p1 = pathPoint(q.path, u + 1 / q.path.length);
            const l = Math.hypot(p1.x - p0.x, p1.z - p0.z) || 1;
            const f = ((x - p0.x) * (p1.x - p0.x) + (z - p0.z) * (p1.z - p0.z)) / l;
            const side = ((z - p0.z) * (p1.x - p0.x) - (x - p0.x) * (p1.z - p0.z)) / l;
            if (Math.abs(f) < q.len / 2 + 0.5 && Math.abs(side) < 1.3) turnHit++;
          }
      }
    });
    expect(turnHit / onRoad).toBeLessThanOrEqual(0.001);
    expect(onRoad).toBeGreaterThan(5000);
    expect(hit / onRoad).toBeLessThanOrEqual(0.001);
  });
});

describe('신호등', () => {
  const heads = signalHeads(plan, LAYOUT.roads, (x, z) => surfaceHeight(x, z));

  it('교차로로 다가오는 쪽마다 차로 위에 등이 걸리고 그 길의 신호를 보인다', () => {
    const near = (x: number, z: number) =>
      heads.filter((h) => Math.abs(h.x - x) < 1e-6 && Math.abs(h.z - z) < 1e-6);
    let expected = 0;
    for (const [roadId, zones] of plan.zones) {
      const r = roads.get(roadId) as Road;
      const L = lenOf(r);
      const dx = (r.b.x - r.a.x) / L;
      const dz = (r.b.z - r.a.z) / L;
      const side = r.width / 2 - 1.5;
      for (const z of zones) {
        const J = plan.junctions[z.j] as Junction;
        for (const dir of [1, -1]) {
          const s = dir > 0 ? z.s0 + ZONE_PAD_M - 2 : z.s1 - ZONE_PAD_M + 2;
          if (s < 0 || s > L) continue;
          expected++;
          const mine = near(r.a.x + dx * s - dz * side * dir, r.a.z + dz * s + dx * side * dir);
          expect(mine.length).toBeGreaterThan(0);
          const h = mine.find(
            (m) => Math.abs(m.fx + dx * dir) < 1e-6 && Math.abs(m.fz + dz * dir) < 1e-6,
          );
          expect(h).toBeDefined();
          if (!h) continue;
          for (let t = 0; t < CYCLE_S; t += 2.5) {
            const on = (t - h.green0 + CYCLE_S) % CYCLE_S < h.green;
            expect(on).toBe(signalGreen(J, z.c, t));
          }
        }
      }
    }
    expect(expected).toBeGreaterThan(1000);
    expect(heads.length).toBe(expected);
  });

  it('등마다 보도 위 기둥 하나와 등 위로 뻗은 팔 하나가 있다', () => {
    const poles = signalPoles(heads);
    expect(poles.length).toBe(heads.length * 2);
    const p = new THREE.Vector3();
    const tip = new THREE.Vector3();
    heads.forEach((h, i) => {
      p.setFromMatrixPosition(poles[i * 2] as THREE.Matrix4);
      expect(Math.hypot(p.x - h.x, p.z - h.z)).toBeGreaterThan(1.5);
      expect(p.y).toBeCloseTo(h.y - HEAD_H, 5);
      tip.set(0, 1, 0).applyMatrix4(poles[i * 2 + 1] as THREE.Matrix4);
      expect(Math.hypot(tip.x - h.x, tip.z - h.z)).toBeLessThan(0.5);
      expect(tip.y).toBeGreaterThan(h.y);
    });
  });

  it('기둥은 카메라 가까운 등만 정해진 수까지 그린다', () => {
    const poles = signalPoles(heads);
    const find = nearPoleFinder(heads, poles);
    const nearest = (x: number, z: number): number[] =>
      heads
        .map((q, i) => ({ i, d: (q.x - x) ** 2 + (q.z - z) ** 2 }))
        .filter((q) => q.d < POLE_R ** 2)
        .sort((p, q) => p.d - q.d)
        .slice(0, NEAR_POLES)
        .map((q) => q.i)
        .sort((p, q) => p - q);
    let full = 0;
    for (let k = 0; k < heads.length; k += 211) {
      const h = heads[k] as (typeof heads)[number];
      const want = nearest(h.x + 3.1, h.z - 7.3).flatMap((i) => [poles[i * 2], poles[i * 2 + 1]]);
      const got = find(h.x + 3.1, h.z - 7.3);
      expect(got).toHaveLength(want.length);
      expect(new Set(got)).toEqual(new Set(want));
      if (want.length === NEAR_POLES * 2) full++;
      expect(find(h.x + 3.1, h.z - 7.3)).toBeNull();
    }
    expect(full).toBeGreaterThan(0);
    expect(find(1e6, 1e6)).toHaveLength(0);
  });
});
