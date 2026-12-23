import { crossingHalf } from '../buildings/roads';
import type { Road } from '../city/types';
import { createRng } from '../core/random';
import {
  groundDensity,
  later,
  laneSlots,
  serviceLane,
  WIDE_ROAD_M,
  type Path,
  type Vehicle,
} from './lanes';
import { SCHED_W } from './glsl';
import {
  longestGap,
  planTurns,
  uTurnFits,
  type LaneCars,
  type UTurn,
  type TurnRoad,
  type TurnBusy,
  type TurnRow,
} from './turns';
import {
  ALL_RED_S,
  CYCLE_S,
  HEADWAY_S,
  LANE_LAG_S,
  LEN_MAX,
  EXIT_MARGIN_S,
  MOVE_BINS,
  STAND_GAP_M,
  Cover,
  WINDOW_CELL_M,
  eachSecond,
  build,
  hiddenStops,
  lenOf,
  mod,
  movingBins,
  restTime,
  travelZones,
  type Built,
  type Dwell,
  type Junction,
  type TravelZone,
  type Zone,
} from './leader';
import { CAR_MODELS, carModel, modelSize, type CarModel } from './vehicleModels';

export { parkedCars } from './stands';
export {
  ALL_RED_S,
  CYCLE_S,
  HEADWAY_S,
  LANE_LAG_S,
  STAND_GAP_M,
  greenAt,
  signalGreen,
} from './leader';
export type { Junction, Zone } from './leader';

export interface CrossingWindow {
  period: number; // s, 0이면 차가 없어 늘 열려 있다
  open: readonly [t0: number, t1: number]; // s, uTime 기준. (uTime - t0) mod period < t1 - t0이면 건넌다
}

export const ZONE_PAD_M = 10; // 횡단보도 바깥에 선 보행자(최대 3 m)에서 차 중심까지: 버스 반 길이 5.5 + 여유
export const CROSS_CLEAR_M = 7.5; // 신호 없는 횡단보도에서 보행자와 차 중심 사이(보행자는 건너며 0.6 m 비껴간다)
const MERGE_GAP_M = 6; // 두 교차로 구역 사이가 이보다 좁으면 신호 하나로 묶는다
const PED_MS = 1.5; // 보행 신호 길이를 정하는 보행 속도(walkers는 2 m/s까지 서두른다)
const LANE_SPREAD = 0.5; // 차로 위상을 흩는 주기 몫. 나머지는 신호 없는 횡단보도에 보행자가 건널 틈으로 남긴다
const PHASE_TRIES = 16; // 한 주기에 고르게 둔 출발 위상 후보
const SHOWN_WIDE = 0.28; // 대로 차로마다 보일 차 수 / vehicleStreams가 준 차 수
const SHOWN_MAIN = 0.22;
const SHOWN_SIDE = 0.14;
const TURN_SHARE = 0.25; // 도는 차 / 직진 차(보이는 수)
const STRIDE_MAX = 6; // 드문 길은 이 주기마다 차 하나까지 비운다
const WAVE_CARS = [5, 4, 3, 2] as const; // 긴 대로에서 차로마다 한 주기에 보내는 차
const HEADS_S = [4, 3, 2, 1.2] as const; // 긴 대로는 무리를 길게 편다
const STILL_WIDE = 3; // 긴 대로는 멎는 칸을 더 무겁게 본다
const SHORT_COST = 3000; // 200 m 구간에 모자라는 차 한 대
const STILL_COST = 150; // 움직이는 차가 없는 칸 하나. 7칸(3.5 s)쯤이 정지 한 번과 같다
const MAX_SEGS = 255; // 셰이더 이진 탐색 8회

// 두 길이 만나는 자리: r 위 비율 t, o 위 비율 u. 평행이면 없다
function meet(r: Road, o: Road): [t: number, u: number] | undefined {
  const rx = r.b.x - r.a.x;
  const rz = r.b.z - r.a.z;
  const sx = o.b.x - o.a.x;
  const sz = o.b.z - o.a.z;
  const den = rx * sz - rz * sx;
  if (Math.abs(den) < 1e-9) return undefined;
  return [
    ((o.a.x - r.a.x) * sz - (o.a.z - r.a.z) * sx) / den,
    ((o.a.x - r.a.x) * rz - (o.a.z - r.a.z) * rx) / den,
  ];
}

const pedNeed = (r: Road): number => (r.width + 3.2) / PED_MS + 2;

const T_INSET_M = 10; // 길 끝이 상대 차도 가장자리에서 이보다 깊이 들어오면 T자 교차로 본다(얕으면 끝에서 사라지는 차라 둔다)

interface Meet {
  r: Road;
  o: Road;
  sr: number;
  so: number;
  hr: number;
  ho: number;
  sin: number;
  tee: Road | undefined; // 끝이 상대 차도 안 깊이 들어와 멈춘 길
}

export function findMeets(live: readonly Road[]): Meet[] {
  const box = live.map((r) => {
    const pad = Math.max(0.03 * lenOf(r), r.width / 2); // t, u 여유(T자 포함)를 덮는다
    return [
      Math.min(r.a.x, r.b.x) - pad,
      Math.max(r.a.x, r.b.x) + pad,
      Math.min(r.a.z, r.b.z) - pad,
      Math.max(r.a.z, r.b.z) + pad,
    ] as const;
  });
  const meets: Meet[] = [];
  for (let i = 0; i < live.length; i++) {
    const r = live[i] as Road;
    const [ax0, ax1, az0, az1] = box[i] as readonly [number, number, number, number];
    for (let k = i + 1; k < live.length; k++) {
      const [bx0, bx1, bz0, bz1] = box[k] as readonly [number, number, number, number];
      if (bx0 > ax1 || bx1 < ax0 || bz0 > az1 || bz1 < az0) continue;
      const o = live[k] as Road;
      const tu = meet(r, o);
      if (!tu) continue;
      const [t, u] = tu;
      const lr = lenOf(r);
      const lo = lenOf(o);
      const tr = Math.max(0.02, (o.width / 2 - T_INSET_M) / lr);
      const to = Math.max(0.02, (r.width / 2 - T_INSET_M) / lo);
      if (t < -tr || t > 1 + tr || u < -to || u > 1 + to) continue;
      const tee = t < -0.02 || t > 1.02 ? r : u < -0.02 || u > 1.02 ? o : undefined;
      const sin =
        Math.abs((r.b.x - r.a.x) * (o.b.z - o.a.z) - (r.b.z - r.a.z) * (o.b.x - o.a.x)) / (lr * lo);
      meets.push({
        r,
        o,
        sr: t * lr,
        so: u * lo,
        hr: crossingHalf(r, o) + ZONE_PAD_M,
        ho: crossingHalf(o, r) + ZONE_PAD_M,
        sin,
        tee,
      });
    }
  }
  return meets;
}

export function planJunctions(
  roads: readonly Road[],
  pathOf: ReadonlyMap<number, Path>,
): { junctions: Junction[]; zones: Map<number, Zone[]> } {
  const meets = findMeets(roads.filter((r) => pathOf.has(r.id)));
  const parent = meets.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i] as number] as number;
    return i;
  };
  const onRoad = new Map<number, { s0: number; s1: number; m: number }[]>();
  meets.forEach((m, i) => {
    for (const [road, s, h] of [
      [m.r, m.sr, m.hr],
      [m.o, m.so, m.ho],
    ] as const) {
      const list = onRoad.get(road.id) ?? [];
      list.push({ s0: s - h, s1: s + h, m: i });
      onRoad.set(road.id, list);
    }
  });
  for (const list of onRoad.values()) {
    list.sort((a, b) => a.s0 - b.s0);
    let reach = -Infinity;
    let last = -1;
    for (const z of list) {
      if (last >= 0 && z.s0 - reach < MERGE_GAP_M) parent[find(z.m)] = find(last);
      if (z.s1 > reach) {
        reach = z.s1;
        last = z.m;
      }
    }
  }
  const clusters = new Map<number, number[]>();
  meets.forEach((_, i) => {
    const root = find(i);
    const g = clusters.get(root);
    if (g) g.push(i);
    else clusters.set(root, [i]);
  });
  const spans = new Map<number, Map<number, [number, number]>>(); // 묶음 → 길 → 그 길 위 구역을 모두 덮는 구간
  for (const [roadId, list] of onRoad)
    for (const z of list) {
      const root = find(z.m);
      const m = spans.get(root) ?? new Map<number, [number, number]>();
      const cur = m.get(roadId);
      m.set(roadId, cur ? [Math.min(cur[0], z.s0), Math.max(cur[1], z.s1)] : [z.s0, z.s1]);
      spans.set(root, m);
    }
  const junctions: Junction[] = [];
  const junctionOf = new Map<number, number>();
  for (const [root, list] of clusters) {
    const ids = new Map<number, Road>();
    const conflict = new Map<number, Set<number>>();
    let cx = 0;
    let cz = 0;
    for (const i of list) {
      const m = meets[i] as Meet;
      ids.set(m.r.id, m.r);
      ids.set(m.o.id, m.o);
      for (const [a, b] of [
        [m.r.id, m.o.id],
        [m.o.id, m.r.id],
      ] as const) {
        const s = conflict.get(a) ?? new Set<number>();
        s.add(b);
        conflict.set(a, s);
      }
      const L = lenOf(m.r);
      cx += m.r.a.x + ((m.r.b.x - m.r.a.x) * m.sr) / L;
      cz += m.r.a.z + ((m.r.b.z - m.r.a.z) * m.sr) / L;
    }
    const order = [...ids.values()].sort((a, b) => b.width - a.width || a.id - b.id);
    const phaseOf = new Map<number, number>();
    for (const r of order) {
      const used = new Set([...(conflict.get(r.id) ?? [])].map((o) => phaseOf.get(o)));
      let c = 0;
      while (used.has(c)) c++;
      phaseOf.set(r.id, c);
    }
    const k = Math.max(...phaseOf.values()) + 1;
    const weight = Array.from({ length: k }, () => 0);
    const lo = Array.from({ length: k }, () => 0);
    const cap = Array.from({ length: k }, () => CYCLE_S);
    const span = spans.get(root);
    for (const r of order) {
      const c = phaseOf.get(r.id) as number;
      const [s0, s1] = span?.get(r.id) ?? [0, 0];
      weight[c] = Math.max(weight[c] as number, r.width);
      lo[c] = Math.max(lo[c] as number, minGreen(s1 - s0));
      cap[c] = Math.min(cap[c] as number, CYCLE_S - ALL_RED_S - pedNeed(r)); // 이 길을 건너는 보행자에게 빨간불이 충분히 길게
    }
    junctionOf.set(root, junctions.length);
    junctions.push({
      x: cx / list.length,
      z: cz / list.length,
      offset: 0,
      green: splitGreen(weight, lo, cap),
      roads: order.map((r) => r.id),
      phase: order.map((r) => phaseOf.get(r.id) as number),
    });
  }
  const zones = new Map<number, Zone[]>();
  for (const [roadId, list] of onRoad) {
    const out: Zone[] = [];
    for (const z of list) {
      const j = junctionOf.get(find(z.m)) as number;
      const J = junctions[j] as Junction;
      const c = J.phase[J.roads.indexOf(roadId)] as number;
      const prev = out.find((q) => q.j === j && z.s0 <= q.s1 && z.s1 >= q.s0);
      if (prev) {
        prev.s0 = Math.min(prev.s0, z.s0);
        prev.s1 = Math.max(prev.s1, z.s1);
      } else out.push({ s0: z.s0, s1: z.s1, j, c });
    }
    zones.set(
      roadId,
      out.sort((a, b) => a.s0 - b.s0),
    );
  }
  return { junctions, zones };
}

const SLOW_MS = 30 / 3.6; // 지상 차 속도의 아래쪽

// 두 대 무리가 멈춘 자리에서 출발해 구역을 빠져나갈 시간
const minGreen = (zone: number): number =>
  restTime(zone + LEN_MAX + STAND_GAP_M, SLOW_MS) +
  HEADWAY_S +
  LANE_LAG_S +
  EXIT_MARGIN_S -
  ALL_RED_S;

// 단계마다 최소(lo) 위에 폭에 비례한 초록. 보행자 몫(cap)을 넘는 만큼은 다른 단계로 돌리고 남으면 전적색으로 둔다
function splitGreen(
  weight: readonly number[],
  lo: readonly number[],
  cap: readonly number[],
): [number, number][] {
  const k = weight.length;
  const g = lo.map((x, i) => Math.min(x, cap[i] as number));
  let free = CYCLE_S - k * ALL_RED_S - g.reduce((a, b) => a + b, 0);
  let open = weight.map((_, i) => i);
  while (open.length && free > 1e-6) {
    const w = open.reduce((a, i) => a + (weight[i] as number), 0);
    const next: number[] = [];
    let spent = 0;
    for (const i of open) {
      const want = (free * (weight[i] as number)) / w;
      const room = (cap[i] as number) - (g[i] as number);
      const add = Math.min(want, room);
      g[i] = (g[i] as number) + add;
      spent += add;
      if (room > want) next.push(i);
    }
    free -= spent;
    if (next.length === open.length) break;
    open = next;
  }
  const sum = g.reduce((a, b) => a + b, 0);
  const fit = Math.min(1, (CYCLE_S - k * ALL_RED_S) / Math.max(sum, 1e-6)); // 최소가 주기를 넘으면 줄인다(그 길은 차를 못 받는다)
  const out: [number, number][] = [];
  let t = 0;
  for (const gi0 of g) {
    const gi = gi0 * fit;
    out.push([t, t + Math.max(0, gi)]);
    t += Math.max(0, gi) + ALL_RED_S;
  }
  return out;
}

const WAVE_N = 3; // 물결을 맞출 때 가정하는 무리 크기

// 구간 [s, s + T]가 창 [w, w + gl] 밖으로 나간 길이(주기 위)
function overflow(s: number, T: number, w: number, gl: number): number {
  const d = mod(s - w, CYCLE_S);
  return Math.min(Math.max(0, d + T - gl), CYCLE_S - d + Math.max(0, T - (CYCLE_S - d) - gl));
}

// 한 길의 교차로 오프셋: 두 방향 무리가 모두 초록에 지나가게 맞은편 물결의 시차(c2)를 고르고, 아직 정하지 않은 교차로는 두 무리 사이 가운데에 초록을 둔다
function waveOffsets(
  zs: readonly Zone[],
  L: number,
  V: number,
  junctions: readonly Junction[],
  timed: Set<number>,
): void {
  const seen = new Set<number>();
  const list = zs.filter((z) => !seen.has(z.j) && seen.add(z.j));
  if (!list.length) return;
  const back = (WAVE_N - 1) * (LEN_MAX + STAND_GAP_M);
  const lag = (WAVE_N - 1) * HEADWAY_S + LANE_LAG_S;
  const pass = (z: Zone): number => (z.s1 - z.s0 + back) / V + lag;
  const win = (z: Zone): [g0: number, gl: number] => {
    const [g0, g1] = (junctions[z.j] as Junction).green[z.c] as readonly [number, number];
    return [g0, g1 - g0 + ALL_RED_S - EXIT_MARGIN_S];
  };
  const fixed = list.some((z) => timed.has(z.j));
  const step = fixed ? 2 : 1;
  let best = { c1: 0, c2: 0, cost: Infinity };
  const shifts = Array.from({ length: CYCLE_S / step }, (_, i) => i * step);
  const each = list.map((z) => {
    const T = pass(z);
    const a = z.s0 / V;
    const b = (L - z.s1) / V;
    const [g0, gl] = win(z);
    const w = (junctions[z.j] as Junction).offset + g0;
    const over = (s: number): number[] => shifts.map((c) => overflow(s + c, T, w, gl));
    return { T, a, b, gl, over: timed.has(z.j) ? ([over(a), over(b)] as const) : undefined };
  });
  for (let i = 0; i < (fixed ? shifts.length : 1) && best.cost > 0; i++)
    for (let k = 0; k < shifts.length && best.cost > 0; k++) {
      const c1 = i * step;
      const c2 = k * step;
      let cost = 0;
      for (const { T, a, b, gl, over } of each) {
        cost += over
          ? (over[0][i] as number) + (over[1][k] as number)
          : Math.max(0, cover(a + c1, b + c2, T)[1] - gl);
        if (cost >= best.cost) break;
      }
      if (cost < best.cost - 1e-9) best = { c1, c2, cost };
    }
  for (const z of list) {
    if (timed.has(z.j)) continue;
    timed.add(z.j);
    const T = pass(z);
    const [g0, gl] = win(z);
    const [start, len] = cover(z.s0 / V + best.c1, (L - z.s1) / V + best.c2, T);
    const J = junctions[z.j] as Junction;
    J.offset = mod(start - Math.max(1, (gl - len) / 2) - g0, CYCLE_S);
  }
}

// 길이 T인 두 구간을 덮는 가장 짧은 호: 시작과 길이
function cover(a: number, b: number, T: number): [start: number, len: number] {
  const fromA = Math.max(T, mod(b - a, CYCLE_S) + T);
  const fromB = Math.max(T, mod(a - b, CYCLE_S) + T);
  return fromA <= fromB ? [a, fromA] : [b, fromB];
}

const LONG_M = 300; // m, 이보다 긴 대로는 늘 어딘가에서 차가 움직이게 오프셋을 고친다
const FLOW_PHASES = 10;
const FLOW_STEPS_S = [
  [10, 20, 30, 40, 50, 60, 70],
  [10, 20, 30, 40, 50, 60, 70],
  [-5, 5],
] as const; // 훑을 때마다 교차로를 미는 후보
const FLOW_CARS = 4;
const FLOW_HEAD_S = 3;
const BARE_COST = 100; // 늘 비는 길. 늘 멎는 길은 MOVE_BINS

// 길 하나의 두 방향에서 차로 수만큼 출발 위상을 골랐을 때 멎는 칸과 비는 200 m 구간
function stillCost({ tzs, V, length, lanes }: Avenue): number {
  let cost = 0;
  const cells = Math.max(2, Math.round(length / WINDOW_CELL_M));
  for (const tz of tzs) {
    const list: { moves: Uint8Array; held: Uint8Array; stops: number }[] = [];
    for (let k = 0; k < FLOW_PHASES; k++) {
      const phase = (k * CYCLE_S) / FLOW_PHASES;
      const b =
        build(tz, phase, FLOW_CARS, V, length, 1, undefined, undefined, FLOW_HEAD_S) ??
        build(tz, phase, 1, V, length);
      if (!b || hiddenStops(b.leader)) continue;
      const held = new Uint8Array(cells * CYCLE_S);
      eachSecond(b, (t, x) => {
        const c = Math.min(cells - 1, Math.floor((x / length) * cells));
        for (let j = 0; j < b.n; j++) held[mod(t + j * b.head, CYCLE_S) * cells + c] = 1;
      });
      list.push({ moves: movingBins(b), held, stops: b.leader.stops() });
    }
    const moves = new Uint8Array(MOVE_BINS);
    const held = new Uint8Array(cells * CYCLE_S);
    let stops = 0;
    let least = MOVE_BINS + BARE_COST;
    for (let l = 0; l < lanes; l++) {
      let pick: (typeof list)[number] | undefined;
      for (const q of list) {
        let still = 0;
        for (let i = 0; i < MOVE_BINS; i++) if (!moves[i] && !q.moves[i]) still++;
        let bare = 0;
        let prev = 1;
        for (let i = 0; i < held.length; i++) {
          const has = (held[i] as number) | (q.held[i] as number);
          if (i % cells && !has && !prev) bare++;
          prev = has;
        }
        const c = still + (bare / (CYCLE_S * (cells - 1))) * BARE_COST;
        if (c >= least) continue;
        least = c;
        pick = q;
      }
      if (!pick) break;
      const { moves: m, held: h } = pick;
      m.forEach((v, i) => (moves[i] = (moves[i] as number) | v));
      h.forEach((v, i) => (held[i] = (held[i] as number) | v));
      stops += pick.stops;
    }
    cost += least + least * least * 0.05 + stops * 0.25; // 한 방향만 나빠지지 않게
  }
  return cost;
}

interface Avenue {
  tzs: readonly (readonly TravelZone[])[]; // 두 방향
  js: readonly number[];
  lanes: number; // 한 방향 차 차로 수
  V: number;
  length: number;
}

// 초록 물결만 맞추면 교차로가 한꺼번에 빨강이 되어 길 전체가 선다: 긴 대로를 모두 놓고 교차로를 하나씩 밀어 보며 멎거나 비는 때를 줄인다
function* spreadOffsets(
  list: readonly Avenue[],
  junctions: readonly Junction[],
): Generator<void, void> {
  const cost = list.map(stillCost);
  const ids = [...new Set(list.flatMap((q) => q.js))];
  const moved = list.map(() => 0);
  const seen = new Map<number, { step: readonly number[]; clock: number }>();
  let clock = 0;
  for (const step of FLOW_STEPS_S) {
    for (const j of ids) {
      const J = junctions[j] as Junction;
      const on = list.flatMap((q, i) => (q.js.includes(j) ? [i] : []));
      const was = seen.get(j);
      if (was?.step.length === step.length && on.every((i) => (moved[i] as number) <= was.clock))
        continue; // 그 뒤로 이 대로들이 그대로면 답도 같다
      const from = J.offset;
      let pick = from;
      let best = on.reduce((a, i) => a + (cost[i] as number), 0);
      for (const d of step) {
        yield;
        J.offset = mod(from + d, CYCLE_S);
        const c: number[] = [];
        let sum = 0;
        for (const i of on) {
          if (sum >= best) break;
          c.push(stillCost(list[i] as Avenue));
          sum += c[c.length - 1] as number;
        }
        if (sum >= best - 1e-9) continue;
        best = sum;
        pick = J.offset;
        on.forEach((i, k) => (cost[i] = c[k] as number));
      }
      J.offset = pick;
      if (pick !== from) for (const i of on) moved[i] = ++clock;
      seen.set(j, { step, clock });
    }
  }
}

export interface Row {
  path: number;
  dir: 1 | -1;
  base: number;
  built: Built;
  dwell?: Dwell; // 버스 정류장에 서는 버스 차로
}

export interface TrafficPlan {
  junctions: Junction[];
  zones: Map<number, Zone[]>; // road id
  vehicles: Vehicle[]; // 지상 차는 궤적 차로 바뀐다
  sched: Float32Array; // RGBA 텍셀, 폭 SCHED_W
  rows: Row[];
  paths: Path[]; // 받은 경로 뒤에 도는 차의 경로를 붙인 것. vehicles의 path는 이 번호다
  turns: TurnRow[];
}

const SHALLOW_SIN = 0.45;
const ZONE_MAX_M = 150;

// 비스듬히 만나는 두 길은 차도와 횡단보도 사이가 길어 한 신호 단계에 지나갈 수 없다: 구역이 길거나 대로가 끼면 좁은(같으면 짧은) 길의 차를 뺀다. 상대 차도 안에서 끝나는 T자 길도 뺀다
function dropShallow(pathOf: Map<number, Path>, roads: readonly Road[]): void {
  for (const { r, o, hr, ho, sin, tee } of findMeets(roads.filter((q) => pathOf.has(q.id)))) {
    if (!pathOf.has(r.id) || !pathOf.has(o.id)) continue;
    if (tee) {
      pathOf.delete(tee.id); // 차가 상대 차도 안에 비스듬히 줄을 선다. 신호로 묶으면 이웃 교차로가 합쳐져 초록이 모자란다
      continue;
    }
    const narrow = Math.max(r.width, o.width) < WIDE_ROAD_M; // 좁은 길끼리는 비스듬해도 구역이 짧으면 신호로 묶는다. 대로는 단계가 늘어 이웃 대로의 초록을 깎는다
    if ((sin >= SHALLOW_SIN || narrow) && Math.max(hr, ho) <= ZONE_MAX_M / 2) continue;
    const loser = r.width !== o.width ? (r.width < o.width ? r : o) : lenOf(r) < lenOf(o) ? r : o;
    pathOf.delete(loser.id);
  }
}

const modelLen = (seed: number): number => modelSize(CAR_MODELS[carModel(seed)] as CarModel).len;

const END_GAP_M = 3;
const BRIDGE_JOIN_M = 30;

// 다른 도로에 닿지 않는 끝이 있으면 그 끝으로 가는 방향
function freeEnd(r: Road, roads: readonly Road[], paths: readonly Path[]): 1 | -1 | undefined {
  const touched = (e: { x: number; z: number }): boolean =>
    paths.some(
      (p) =>
        p.kind === 'bridge' && // 대교로 이어지는 끝
        [p.points[0], p.points[p.points.length - 1]].some(
          (q) => q && Math.hypot(q.x - e.x, q.z - e.z) < BRIDGE_JOIN_M,
        ),
    ) ||
    roads.some((o) => {
      if (o === r || o.kind === 'stair') return false;
      const l = lenOf(o);
      const dx = (o.b.x - o.a.x) / l;
      const dz = (o.b.z - o.a.z) / l;
      const s = (e.x - o.a.x) * dx + (e.z - o.a.z) * dz;
      const d = Math.abs((e.z - o.a.z) * dx - (e.x - o.a.x) * dz);
      const pad = o.width / 2 + END_GAP_M;
      return s > -pad && s < l + pad && d < pad;
    });
  return !touched(r.b) ? 1 : !touched(r.a) ? -1 : undefined;
}

export interface BusStopAt {
  x: number;
  z: number;
}

const DWELL_S = 14; // 버스가 정류장에 서는 시간
const STOP_CLEAR_M = 8; // 버스 중심과 교차로 구역 사이(반길이 5.5 + 여유)
const STOP_REACH_M = 30; // 정류장 슬롯이 교차로 안이면 이만큼 안의 구역 앞이나 뒤에 선다

function stopSpot(s: number, tz: readonly TravelZone[], length: number): number | undefined {
  const clear = (x: number): boolean =>
    x > STOP_CLEAR_M &&
    x < length - STOP_CLEAR_M &&
    tz.every((z) => x < z.x0 - STOP_CLEAR_M || x > z.x1 + STOP_CLEAR_M);
  const cands = [s, ...tz.flatMap((z) => [z.x0 - STOP_CLEAR_M - 0.5, z.x1 + STOP_CLEAR_M + 0.5])]
    .filter((x) => Math.abs(x - s) <= STOP_REACH_M && clear(x))
    .sort((a, b) => Math.abs(a - s) - Math.abs(b - s));
  return cands[0];
}
const seedOf = (name: CarModel['name']): ((q: number) => number) => {
  const i = CAR_MODELS.findIndex((m) => m.name === name);
  const start = CAR_MODELS.slice(0, i).reduce((a, m) => a + m.share, 0);
  const share = (CAR_MODELS[i] as CarModel).share;
  return (q) => q * 100 + start + (q % share); // carModel은 seed % 1000 % 100을 몫에 나눠 읽는다
};
const BUS_SEED = seedOf('bus');
const SERVICE_SEEDS = [seedOf('shuttle'), seedOf('van')] as const; // 정류장 차로에서 버스를 뒤따르는 차
const SERVICE_HEADS_S = [16, 12, 8, 5] as const; // 버스와 뒤따르는 차 사이
const SERVICE_PACE = 0.75; // 정류장 차로는 다른 차로보다 천천히 달린다

// 정류장 슬롯은 차도 가장자리 보도에 있다: dir 방향으로 달리는 차의 오른쪽 보도면 그 방향 진행 거리
function stopOnRoad(r: Road, stops: readonly BusStopAt[], dir: 1 | -1): number | undefined {
  const len = lenOf(r);
  const ux = (r.b.x - r.a.x) / len;
  const uz = (r.b.z - r.a.z) / len;
  for (const p of stops) {
    const s = (p.x - r.a.x) * ux + (p.z - r.a.z) * uz;
    const l = (-(p.x - r.a.x) * uz + (p.z - r.a.z) * ux) * dir;
    if (s > 0 && s < len && l > r.width / 2 && l < r.width / 2 + 4) return dir > 0 ? s : len - s;
  }
  return undefined;
}

export function planTraffic(
  roads: readonly Road[],
  paths: readonly Path[],
  vehicles: readonly Vehicle[],
  stops: readonly BusStopAt[] = [],
): TrafficPlan {
  const steps = planSteps(roads, paths, vehicles, stops);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

// 한 번에 sliceMs씩 나눠 계산해 프레임을 막지 않는다
export async function planTrafficLater(
  roads: readonly Road[],
  paths: readonly Path[],
  vehicles: readonly Vehicle[],
  stops: readonly BusStopAt[] = [],
  sliceMs = 6,
): Promise<TrafficPlan> {
  return later(planSteps(roads, paths, vehicles, stops), sliceMs);
}

// 지상 경로마다 방향별로 선두 차 궤적 하나를 계산하고, 차는 무리(주기마다 하나)와 자리 번호에 따라 시간과 거리를 밀어 읽는다
function* planSteps(
  roads: readonly Road[],
  paths: readonly Path[],
  vehicles: readonly Vehicle[],
  stops: readonly BusStopAt[],
): Generator<void, TrafficPlan> {
  const rng = createRng(0x5197);
  const pathIndex = new Map(paths.map((p, i) => [p.id, i]));
  const byPath = new Map<number, Vehicle[]>();
  for (const v of vehicles) {
    if (paths[v.path]?.kind !== 'ground') continue;
    const g = byPath.get(v.path);
    if (g) g.push(v);
    else byPath.set(v.path, [v]);
  }
  const pathOf = new Map<number, Path>();
  const roadOfPath = new Map<number, Road>();
  for (const r of roads) {
    const pi = pathIndex.get(`road-${r.id}`);
    if (pi === undefined || !byPath.get(pi)?.length) continue;
    pathOf.set(r.id, paths[pi] as Path);
    roadOfPath.set(pi, r);
  }
  dropShallow(pathOf, roads);
  for (const pi of [...roadOfPath.keys()])
    if (!pathOf.has((roadOfPath.get(pi) as Road).id)) roadOfPath.delete(pi);
  const { junctions, zones } = planJunctions(roads, pathOf);
  yield;
  const speedOf = (pi: number): number => {
    const v = (byPath.get(pi) as Vehicle[])[0] as Vehicle;
    return v.speed * (paths[pi] as Path).length; // m/s, 원래 경로는 숨은 구간이 없다
  };
  const order = [...roadOfPath.keys()].sort(
    (a, b) => (byPath.get(b)?.length ?? 0) - (byPath.get(a)?.length ?? 0) || a - b,
  );
  const timed = new Set<number>();
  const isLong = (pi: number): boolean =>
    !!(paths[pi] as Path).lanes && (paths[pi] as Path).length >= LONG_M;
  const wave = (pi: number): void =>
    waveOffsets(
      zones.get((roadOfPath.get(pi) as Road).id) ?? [],
      (paths[pi] as Path).length,
      speedOf(pi),
      junctions,
      timed,
    );
  const avenues = order.filter(isLong); // 긴 대로와 차가 많은 길부터 초록 물결
  avenues.forEach(wave);
  yield* spreadOffsets(
    avenues.map((pi) => {
      const zs = zones.get((roadOfPath.get(pi) as Road).id) ?? [];
      const length = (paths[pi] as Path).length;
      return {
        tzs: ([1, -1] as const).map((dir) => travelZones(zs, dir, length, junctions)),
        js: zs.map((z) => z.j),
        lanes: laneSlots(paths[pi] as Path, new Map()).length / 2 - 1,
        V: speedOf(pi),
        length,
      };
    }),
    junctions,
  );
  for (const pi of order) {
    if (isLong(pi)) continue;
    yield;
    wave(pi);
  }
  const texels: number[] = [];
  const rows: Row[] = [];
  const out: Vehicle[] = vehicles.filter((v) => paths[v.path]?.kind !== 'ground');
  const laneCars: LaneCars[] = [];
  const uturns: UTurn[] = [];
  const covers = new Map<string, Cover>();
  const pack = (b: Built): number => {
    const base = texels.length / 4;
    texels.push(b.P, b.lam / b.L, b.leader.segs.length, b.B / b.L);
    for (const q of b.leader.segs)
      texels.push(q.t - b.phase, (q.x + b.B) / b.L, q.v / b.L, q.a / b.L);
    return base;
  };
  for (const pi of order) {
    yield;
    const p = paths[pi] as Path;
    const r = roadOfPath.get(pi) as Road;
    const raw = byPath.get(pi) as Vehicle[];
    const V = speedOf(pi);
    const slots = laneSlots(p, new Map());
    const perLane = raw.length / slots.length;
    const share = p.lanes ? SHOWN_WIDE : p.arterial ? SHOWN_MAIN : SHOWN_SIDE;
    const target = Math.max(1, Math.round((perLane * share * V * CYCLE_S) / p.length));
    const flowCap = Math.max(1, Math.round((groundDensity(p) / 1000) * V * CYCLE_S));
    const nWant = Math.min(target, flowCap);
    const service = serviceLane(r);
    const long = isLong(pi) && service !== undefined;
    const uLane = Math.min(...slots.map((q) => q.lane));
    const uDir = freeEnd(r, roads, paths);
    const busOnly =
      slots.length <= 2 && ([1, -1] as const).some((d) => stopOnRoad(r, stops, d) !== undefined);
    const u: UTurn | undefined =
      uDir && !busOnly
        ? { road: r.id, dir: uDir, lane: uLane, want: 2 * perLane * share }
        : undefined;
    const looped = !!u && uTurnFits(r, zones.get(r.id) ?? [], u);
    if (looped) uturns.push(u);
    for (const dir of [1, -1] as const) {
      const tz = travelZones(zones.get(r.id) ?? [], dir, p.length, junctions);
      const stopS = stopOnRoad(r, stops, dir);
      const spot = stopS === undefined ? undefined : stopSpot(stopS, tz, p.length);
      const dwell: Dwell | undefined = spot === undefined ? undefined : { x: spot, t: DWELL_S };
      const all = slots.filter((q) => q.dir === dir).map((q) => q.lane);
      const free = dwell ? undefined : service;
      const lanes = all.filter((q) => q !== free && !(looped && q === uLane)); // 막다른 끝에서 돌아 나오는 차로는 planTurns가 채운다
      const busLane = dwell ? Math.max(...lanes) : NaN; // 정류장 쪽 바깥 차로는 무리 맨 앞이 버스고 뒤차는 버스 뒤에 함께 선다
      // 차로마다 자기 궤적과 무리 크기: 차로가 한 덩어리로 움직이지 않게 위상을 흩는다
      const chosen: (Built | null)[] = lanes.map(() => null);
      const built = new Map<string, Built | null>(); // 두 번째로 고를 때 다시 만들지 않는다
      const choose = (lane: number, li: number): Built | null => {
        const dw = lane === busLane ? dwell : undefined;
        const covered = new Uint8Array(MOVE_BINS);
        const cover = long ? new Cover(p.length) : undefined;
        for (const [i, b] of chosen.entries()) {
          if (!b || i === li) continue;
          movingBins(b).forEach((m, k) => (covered[k] = (covered[k] as number) | m));
          cover?.add(b);
        }
        const spread = ((li + (dir < 0 ? 0.5 : 0)) / lanes.length) * LANE_SPREAD;
        const still = (b: Built): number =>
          movingBins(b).reduce((a, m, i) => a + (m || covered[i] ? 0 : 1), 0);
        const known = new Map<Built, number>();
        const worth = (b: Built): number => {
          let w = known.get(b);
          if (w === undefined) {
            w =
              still(b) * STILL_COST * (cover ? STILL_WIDE : 1) +
              (cover ? cover.short(b) * SHORT_COST : 0);
            known.set(b, w);
          }
          return w;
        };
        const pick = (from: number, stride = 1, head = HEADWAY_S): Built | null => {
          let best: Built | null = null;
          let bestScore = Infinity;
          for (let n = from; n >= 1 && !best; n = n > 4 ? Math.floor(n * 0.75) : n - 1)
            for (let k = 0; k < PHASE_TRIES; k++) {
              const off = k / PHASE_TRIES;
              const key = `${li},${n},${stride},${head},${k}`;
              let b = built.get(key);
              if (b === undefined) {
                const phase = (spread + off) * CYCLE_S;
                const pace = lane === service ? V * SERVICE_PACE : V;
                b = build(tz, phase, n, pace, p.length, stride, dw, undefined, head);
                built.set(key, b);
              }
              if (!b) continue;
              const near = Math.min(off, 1 - off) * CYCLE_S;
              const base =
                b.leader.stops() * (cover ? 200 : 1000) +
                hiddenStops(b.leader) * 600 +
                near * 4 +
                b.P;
              if (base >= bestScore) continue;
              const score = base + worth(b);
              if (score < bestScore) {
                best = b;
                bestScore = score;
              }
            }
          return best;
        };
        const pair = (head: number): Built | null => {
          const b = pick(2, 1, head);
          return b?.n === 2 ? b : null;
        };
        const nLane = Math.max(
          1,
          Math.round(nWant * (0.6 + 0.4 * ((li * 0.618 + (dir < 0 ? 0.31 : 0)) % 1))),
        );
        const alone = lane === service; // 정류장 차로에는 버스와 셔틀, 배송 밴만 다닌다
        let best: Built | null = null;
        if (alone) {
          for (const head of SERVICE_HEADS_S) best ??= pair(head);
          best ??= pick(1);
        }
        if (cover && !alone)
          for (const n of WAVE_CARS)
            for (const head of HEADS_S) {
              const b = pick(n, 1, head);
              if (b && (!best || worth(b) < worth(best) - 60)) best = b;
            }
        const fixed = !!best;
        best ??= pick(nLane);
        const want = perLane * share;
        const shown = (b: Built): number =>
          (b.n * (b.leader.tin(p.length) - b.leader.tin(0))) / (CYCLE_S * b.stride); // 길 위에 보이는 차 수(평균)
        if (!fixed && best && best.n > 1 && shown(best) > want * 1.1)
          best = pick(Math.max(1, Math.floor((best.n * want) / shown(best)))) ?? best; // 신호에 선 차가 오래 보이는 만큼 줄인다
        if (!fixed && best && best.n === 1 && shown(best) > want * 1.5)
          best = pick(1, Math.min(STRIDE_MAX, Math.floor(shown(best) / want))) ?? best;
        return best && best.leader.segs.length <= MAX_SEGS ? best : null;
      };
      // 긴 대로는 먼저 고른 차로를 나머지에 맞춰 한 번 더 고른다
      for (let round = 0; round < (long ? 2 : 1); round++)
        lanes.forEach((lane, li) => (chosen[li] = choose(lane, li)));
      if (long) {
        const cover = new Cover(p.length);
        for (const b of chosen) if (b) cover.add(b);
        covers.set(`${r.id}:${dir}`, cover);
      }
      lanes.forEach((lane, li) => {
        const b = chosen[li];
        if (!b) return;
        const dw = lane === busLane ? dwell : undefined;
        const base = pack(b);
        const Lm = p.length;
        const cars: Vehicle[] = [];
        laneCars.push({ path: pi, dir, lane, built: b, cars });
        rows.push({ path: pi, dir, base, built: b, ...(dw ? { dwell: dw } : {}) });
        const lag = ((li * 0.618) % 1) * LANE_LAG_S;
        for (let c = 0; c < Math.round(b.P / CYCLE_S / b.stride); c++) {
          let backM = 0;
          let prevLen = 0;
          for (let j = 0; j < b.n; j++) {
            const seedV =
              dw && j === 0
                ? BUS_SEED(rng.int(0, 9999))
                : lane === service
                  ? (SERVICE_SEEDS[r.id % 2] as (q: number) => number)(rng.int(0, 9999))
                  : rng.int(0, 1e6);
            const len = modelLen(seedV);
            if (j > 0) backM += (prevLen + len) / 2 + STAND_GAP_M;
            prevLen = len;
            cars.push({
              path: pi,
              u0: 0,
              speed: 0,
              dir,
              lane,
              lift: 0,
              seed: seedV,
              sched: {
                base,
                phase: b.phase + c * b.stride * CYCLE_S + j * b.head + lag,
                back: backM / Lm,
              },
            });
          }
        }
      });
    }
  }
  for (const q of laneCars) out.push(...q.cars);
  yield;
  const all = [...paths];
  const straight = laneCars.reduce(
    (a, q) =>
      a +
      (q.built.n * (q.built.leader.tin(q.built.L) - q.built.leader.tin(0))) /
        (CYCLE_S * q.built.stride),
    0,
  );
  const live = new Map<number, TurnRoad>();
  for (const [pi, r] of roadOfPath) live.set(r.id, { road: r, path: pi, V: speedOf(pi) });
  const turns = yield* planTurns(
    findMeets([...roadOfPath.values()]),
    live,
    paths,
    zones,
    junctions,
    laneCars,
    straight * TURN_SHARE,
    uturns,
    covers,
  );
  for (const q of turns) {
    const base = pack(q.built);
    for (let c = 0; c < q.built.P / CYCLE_S; c += q.built.stride)
      out.push({
        path: all.length,
        u0: 0,
        speed: (q.side * q.mid) / q.path.length,
        dir: 1,
        lane: 0,
        lift: 0,
        seed: q.seed,
        sched: { base, phase: q.built.phase + c * CYCLE_S, back: 0 },
      });
    all.push(q.path);
  }
  const sched = new Float32Array(Math.max(1, Math.ceil(texels.length / 4 / SCHED_W)) * SCHED_W * 4);
  sched.set(texels);
  return { junctions, zones, vehicles: out, sched, rows, paths: all, turns };
}

function busyWindow(busy: [number, number][], period: number): CrossingWindow {
  if (!busy.length) return { period: 0, open: [0, 0] };
  busy.sort((p, q) => p[0] - q[0]);
  const start = (busy[0] as [number, number])[0];
  let best: [number, number] = [0, 0];
  let end = start;
  for (const [b0, b1] of busy) {
    if (b0 - end > best[1] - best[0]) best = [end, b0];
    end = Math.max(end, b1);
  }
  if (start + period - end > best[1] - best[0]) best = [end, start + period];
  return { period, open: best };
}

// 보행자 창: 신호 교차로의 횡단보도는 그 길의 빨간불 동안, 신호 없는 횡단보도는 차가 비는 가장 긴 틈
export function crossingWindows(
  plan: TrafficPlan,
  paths: readonly Path[],
): (roadId: number, s: number) => CrossingWindow {
  const pathIndex = new Map(paths.map((p, i) => [p.id, i]));
  const rowsOf = new Map<number, Row[]>();
  for (const row of plan.rows) rowsOf.set(row.path, [...(rowsOf.get(row.path) ?? []), row]);
  const carsOf = new Map<number, Vehicle[]>();
  for (const v of plan.vehicles) {
    if (!v.sched) continue;
    const g = carsOf.get(v.sched.base);
    if (g) g.push(v);
    else carsOf.set(v.sched.base, [v]);
  }
  const turningOf = new Map<number, TurnRow[]>();
  const cutsOf = new Map<number, TurnBusy[]>();
  for (const q of plan.turns) {
    for (const road of new Set(q.legs.map((l) => l.road)))
      turningOf.set(road, [...(turningOf.get(road) ?? []), q]);
    if (q.busy) cutsOf.set(q.busy.road, [...(cutsOf.get(q.busy.road) ?? []), q.busy]);
  }
  return (roadId, s) => {
    const pi = pathIndex.get(`road-${roadId}`);
    const p = pi === undefined ? undefined : paths[pi];
    const rows = pi === undefined ? [] : (rowsOf.get(pi) ?? []);
    const turning = turningOf.get(roadId) ?? [];
    if (!p || (!rows.length && !turning.length)) return { period: 0, open: [0, 0] };
    const inner = ZONE_PAD_M - 3.5; // 교차로 횡단보도 바깥으로 3.5 m까지만 신호를 따른다. 구역 끝의 다른 횡단보도는 정지선에 선 차와 붙는다
    const z = plan.zones.get(roadId)?.find((q) => s >= q.s0 + inner && s <= q.s1 - inner);
    if (z) {
      const J = plan.junctions[z.j] as Junction;
      const [g0, g1] = J.green[z.c] as readonly [number, number];
      const cut = (cutsOf.get(roadId) ?? []).filter((q) => s >= q.s0 && s <= q.s1); // 도는 차는 들어가는 길의 빨간불에 이 횡단보도를 가로지른다
      const open = longestGap(J.offset + g1 + ALL_RED_S, CYCLE_S - (g1 - g0) - ALL_RED_S, cut);
      return { period: CYCLE_S, open };
    }
    const busy: [number, number][] = [];
    for (const row of rows) {
      const b = row.built;
      const x = row.dir > 0 ? s : b.L - s;
      for (const v of carsOf.get(row.base) ?? []) {
        const sc = v.sched as NonNullable<Vehicle['sched']>;
        const back = sc.back * b.L;
        const lo = x - CROSS_CLEAR_M + back;
        const t0 = b.leader.tin(lo) - b.phase;
        const t1 = b.leader.tin(x + CROSS_CLEAR_M + back + 1e-3) - b.phase;
        const a = mod(t0 + sc.phase, CYCLE_S);
        const len = t1 - t0;
        if (len >= CYCLE_S) return { period: CYCLE_S, open: [0, 0] };
        if (a + len > CYCLE_S) busy.push([a, CYCLE_S], [0, a + len - CYCLE_S]);
        else busy.push([a, a + len]);
      }
    }
    for (const q of turning)
      for (const leg of q.legs) {
        if (leg.road !== roadId) continue;
        const x = (leg.dir > 0 ? s : p.length - s) - leg.shift;
        if (x < leg.x0 || x > leg.x1) continue;
        const t0 = q.built.leader.tin(x - CROSS_CLEAR_M);
        const len = q.built.leader.tin(x + CROSS_CLEAR_M) - t0;
        const a = mod(t0, CYCLE_S);
        if (a + len > CYCLE_S) busy.push([a, CYCLE_S], [0, a + len - CYCLE_S]);
        else busy.push([a, a + len]);
      }
    return busyWindow(busy, CYCLE_S);
  };
}
