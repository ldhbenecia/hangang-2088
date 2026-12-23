import { crossingHalf } from '../buildings/roads';
import type { Road } from '../city/types';
import { createRng } from '../core/random';
import {
  groundDensity,
  laneSlots,
  serviceLane,
  WIDE_ROAD_M,
  type Path,
  type Vehicle,
} from './lanes';
import { SCHED_W } from './glsl';
import { CAR_MODELS, carModel, modelSize, type CarModel } from './vehicleModels';

export interface CrossingWindow {
  period: number; // s, 0이면 차가 없어 늘 열려 있다
  open: readonly [t0: number, t1: number]; // s, uTime 기준. (uTime - t0) mod period < t1 - t0이면 건넌다
}

export const CYCLE_S = 80; // 모든 교차로가 같은 주기라 경로의 궤적이 주기의 정수배로 돌아온다
export const ALL_RED_S = 3;
export const ZONE_PAD_M = 10; // 횡단보도 바깥에 선 보행자(최대 3 m)에서 차 중심까지: 버스 반 길이 5.5 + 여유
export const HEADWAY_S = 0.6; // 뒤차는 앞차가 지난 자리를 이만큼 늦게 지난다(Newell 추종)
export const LANE_LAG_S = 0.8; // 차로마다 무리 전체를 늦추는 최대 시간
export const STAND_GAP_M = 2.5; // 멈춘 차 사이
export const CROSS_CLEAR_M = 7.5; // 신호 없는 횡단보도에서 보행자와 차 중심 사이(보행자는 건너며 0.6 m 비껴간다)
const EXIT_MARGIN_S = 0.5;
const MERGE_GAP_M = 6; // 두 교차로 구역 사이가 이보다 좁으면 신호 하나로 묶는다
const ACC = 1.8; // m/s²
const DEC = 3;
const PED_MS = 1.5; // 보행 신호 길이를 정하는 보행 속도(walkers는 2 m/s까지 서두른다)
const LANE_SPREAD = 0.5; // 차로 위상을 흩는 주기 몫. 나머지는 신호 없는 횡단보도에 보행자가 건널 틈으로 남긴다
const PHASE_TRIES = 16; // 한 주기에 고르게 둔 출발 위상 후보
const SHOWN_WIDE = 0.34; // 대로 차로마다 보일 차 수 / vehicleStreams가 준 차 수
const SHOWN_MAIN = 0.32;
const SHOWN_SIDE = 0.2;
const STRIDE_MAX = 6; // 드문 길은 이 주기마다 차 하나까지 비운다
const MOVE_BIN_S = 0.5;
const MOVE_BINS = CYCLE_S / MOVE_BIN_S;
const STILL_COST = 120; // 움직이는 차가 없는 칸 하나. 8칸(4 s)쯤이 정지 한 번과 같다
const LEN_MAX = Math.max(...CAR_MODELS.map((m) => modelSize(m).len));
const MAX_SEGS = 255; // 셰이더 이진 탐색 8회

export interface Junction {
  x: number;
  z: number;
  offset: number; // s, 첫 단계 초록이 켜지는 uTime mod CYCLE_S
  green: (readonly [g0: number, g1: number])[]; // 단계마다 offset 기준 초록 구간
  roads: number[]; // road id
  phase: number[]; // roads와 같은 순서, 그 길의 단계
}

export interface Zone {
  s0: number; // m, 경로 시작에서. 이 구간에 차 중심은 자기 초록(+전적색) 동안만 있다
  s1: number;
  j: number;
  c: number; // 단계
}

interface Seg {
  t: number;
  x: number;
  v: number;
  a: number;
}

class Leader {
  segs: Seg[] = [];
  constructor(
    public t: number,
    public x: number,
    public v: number,
  ) {}

  private push(dt: number, a: number): void {
    if (dt <= 1e-9) return;
    this.segs.push({ t: this.t, x: this.x, v: this.v, a });
    this.x += (this.v + (a * dt) / 2) * dt;
    this.v = Math.max(0, this.v + a * dt);
    this.t += dt;
  }

  go(X: number, V: number): void {
    const D = X - this.x;
    if (D <= 1e-9) return;
    if (this.v < V) {
      const da = (V * V - this.v * this.v) / (2 * ACC);
      if (da >= D) {
        this.push((Math.sqrt(this.v * this.v + 2 * ACC * D) - this.v) / ACC, ACC);
        this.x = X;
        return;
      }
      this.push((V - this.v) / ACC, ACC);
      this.v = V;
    }
    this.push((X - this.x) / this.v, 0);
    this.x = X;
  }

  stop(X: number, V: number): void {
    const D = X - this.x;
    const v = this.v;
    if (D <= 1e-6) {
      this.v = 0;
      return;
    }
    if ((v * v) / (2 * DEC) >= D) {
      const b = (v * v) / (2 * D); // 제동 거리가 모자라면 세게 선다
      this.push(v / b, -b);
    } else {
      const vp = Math.min(
        V,
        Math.sqrt((D + (v * v) / (2 * ACC)) / (1 / (2 * ACC) + 1 / (2 * DEC))),
      );
      if (vp > v) this.push((vp - v) / ACC, ACC);
      const cruise = D - (vp * vp - v * v) / (2 * ACC) - (vp * vp) / (2 * DEC);
      if (cruise > 1e-6) this.push(cruise / vp, 0);
      this.push(vp / DEC, -DEC);
    }
    this.x = X;
    this.v = 0;
  }

  wait(T: number): void {
    this.v = 0;
    this.push(T - this.t, 0);
  }

  // 처음으로 X에 닿는 때. 멈춘 자리에서 떠나는 때는 tin(X + 1e-3)
  tin(X: number): number {
    const segs = this.segs;
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i] as Seg;
      const xe = segs[i + 1]?.x ?? this.x;
      if (X > xe) continue;
      const dx = X - s.x;
      if (dx <= 0) return s.t;
      if (Math.abs(s.a) < 1e-9) return s.v > 0 ? s.t + dx / s.v : (segs[i + 1]?.t ?? this.t);
      const disc = Math.max(0, s.v * s.v + 2 * s.a * dx);
      return s.t + (Math.sqrt(disc) - s.v) / s.a;
    }
    return this.t + (X - this.x) / Math.max(this.v, 1e-3);
  }

  stops(): number {
    return this.segs.filter((s) => s.v === 0 && s.a === 0).length;
  }
}

// 길 시작 앞 숨은 구간에서 서면 그 뒤 차로들이 같은 초록에 함께 풀려 한 덩어리가 된다
const hiddenStops = (L: Leader): number =>
  L.segs.filter((s) => s.v === 0 && s.a === 0 && s.x < 0).length;

const restTime = (D: number, V: number): number => goTime(0, D, V);

// 속도 v에서 V까지 가속한 뒤 등속으로 D를 가는 시간
function goTime(v: number, D: number, V: number): number {
  if (D <= 0) return 0;
  const da = (V * V - v * v) / (2 * ACC);
  if (v >= V) return D / V;
  if (D <= da) return (Math.sqrt(v * v + 2 * ACC * D) - v) / ACC;
  return (V - v) / ACC + (D - da) / V;
}

const mod = (x: number, m: number): number => ((x % m) + m) % m;

export function greenAt(J: Junction, c: number, t: number): [number, number] | null {
  const [g0, g1] = J.green[c] as readonly [number, number];
  const start = t - mod(t - J.offset - g0, CYCLE_S);
  return t - start < g1 - g0 ? [start, start + g1 - g0] : null;
}

export function signalGreen(J: Junction, c: number, t: number): boolean {
  return greenAt(J, c, t) !== null;
}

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

const lenOf = (r: Road): number => Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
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

function findMeets(live: readonly Road[]): Meet[] {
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

interface TravelZone {
  x0: number; // m, 진행 방향 거리
  x1: number;
  J: Junction;
  c: number;
}

export interface Dwell {
  x: number; // m, 진행 방향 거리. 차 중심이 여기 선다
  t: number; // s
}

interface Built {
  leader: Leader;
  phase: number;
  P: number;
  B: number;
  L: number;
  lam: number;
  n: number;
  stride: number;
}

function zoneOk(L: Leader, z: TravelZone, back: number, lag: number): boolean {
  const enter = L.tin(z.x0 + 1e-3);
  const G = greenAt(z.J, z.c, enter);
  if (!G) return false;
  return L.tin(z.x1 + back + 1e-3) + lag <= G[1] + ALL_RED_S - EXIT_MARGIN_S;
}

function build(
  zones: readonly TravelZone[],
  phase: number,
  n: number,
  V: number,
  length: number,
  stride = 1, // 무리를 이 주기마다 하나씩
  dwell?: Dwell,
): Built | null {
  const back = (n - 1) * (LEN_MAX + STAND_GAP_M);
  const lag = (n - 1) * HEADWAY_S + LANE_LAG_S;
  const brake = (V * V) / (2 * DEC) + 5;
  const B = Math.max(0, -(zones[0]?.x0 ?? 0)) + brake;
  const xEnd =
    Math.max(length, zones[zones.length - 1]?.x1 ?? 0) +
    back +
    V * ((n - 1) * HEADWAY_S + LANE_LAG_S) +
    10;
  const forced = new Set<number>();
  for (let iter = 0; iter <= zones.length + 1; iter++) {
    const L = new Leader(phase, -B, V);
    let failed = false;
    let dwelt = !dwell;
    const stopAt = (d: Dwell): void => {
      L.stop(d.x, V);
      L.wait(L.t + d.t);
      dwelt = true;
    };
    for (let k = 0; k < zones.length && !failed; k++) {
      const z = zones[k] as TravelZone;
      if (!dwelt && dwell && dwell.x < z.x0) stopAt(dwell);
      if (!forced.has(k)) {
        const enter = L.t + goTime(L.v, z.x0 + 1e-3 - L.x, V);
        const G = greenAt(z.J, z.c, enter);
        const tail = L.t + goTime(L.v, z.x1 + back + 1e-3 - L.x, V) + lag;
        if (G && tail <= G[1] + ALL_RED_S - EXIT_MARGIN_S) {
          L.go(z.x0, V);
          continue;
        }
      }
      L.stop(z.x0, V);
      const need = restTime(z.x1 + back - z.x0, V) + lag;
      let td = L.t;
      const G = greenAt(z.J, z.c, td);
      if (!G || td + need > G[1] + ALL_RED_S - EXIT_MARGIN_S) {
        const [g0, g1] = z.J.green[z.c] as readonly [number, number];
        if (g1 - g0 + ALL_RED_S - EXIT_MARGIN_S < need) failed = true;
        td = G ? G[0] + CYCLE_S : td + mod(z.J.offset + g0 - td, CYCLE_S);
      }
      L.wait(td);
    }
    if (failed) return null;
    if (!dwelt && dwell) stopAt(dwell);
    L.go(xEnd, V);
    const bad = zones.findIndex((z) => !zoneOk(L, z, back, lag));
    if (bad < 0) {
      const T = L.t - phase;
      const P = stride * CYCLE_S * Math.max(1, Math.ceil((T + 0.5) / (stride * CYCLE_S)));
      L.go(xEnd + V * (P - T), V);
      return { leader: L, phase, P, B, L: length, lam: L.x + B, n, stride };
    }
    if (forced.has(bad)) return null;
    forced.add(bad);
  }
  return null;
}

function travelZones(
  zs: readonly Zone[],
  dir: 1 | -1,
  length: number,
  junctions: readonly Junction[],
): TravelZone[] {
  return zs
    .map((z) => ({
      x0: dir > 0 ? z.s0 : length - z.s1,
      x1: dir > 0 ? z.s1 : length - z.s0,
      J: junctions[z.j] as Junction,
      c: z.c,
    }))
    .sort((a, b) => a.x0 - b.x0);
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
  for (let c1 = 0; c1 < (fixed ? CYCLE_S : 1); c1 += step)
    for (let c2 = 0; c2 < CYCLE_S; c2 += step) {
      let cost = 0;
      for (const z of list) {
        const T = pass(z);
        const a = z.s0 / V + c1;
        const b = (L - z.s1) / V + c2;
        const [g0, gl] = win(z);
        if (timed.has(z.j)) {
          const w = (junctions[z.j] as Junction).offset + g0;
          cost += overflow(a, T, w, gl) + overflow(b, T, w, gl);
        } else cost += Math.max(0, cover(a, b, T)[1] - gl);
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

// 주기의 칸마다 이 무리의 차가 길 위에서 움직이는가
function movingBins(b: Built): Uint8Array {
  const out = new Uint8Array(MOVE_BINS);
  if (b.stride > 1) return out; // 거르는 주기가 있어 늘 메우지 못한다
  const segs = b.leader.segs;
  segs.forEach((q, i) => {
    if (q.v === 0 && q.a === 0) return;
    const end = segs[i + 1]?.t ?? b.leader.t;
    const t0 = Math.max(q.t, b.leader.tin(0));
    const t1 = Math.min(end, b.leader.tin(b.L));
    for (let j = 0; j < b.n; j++)
      for (let k = Math.ceil((t0 + j * HEADWAY_S) / MOVE_BIN_S); k * MOVE_BIN_S < t1; k++)
        out[mod(k, MOVE_BINS)] = 1;
  });
  return out;
}

const LONG_M = 300; // m, 이보다 긴 대로는 늘 어딘가에서 차가 움직이게 오프셋을 고친다
const FLOW_PHASES = 10;
const FLOW_STEP_S = 10;
const FLOW_SWEEPS = 2;
const FLOW_OK = 0.04; // 한 방향이 멎는 몫이 이 아래면 더 찾지 않는다

// 길 하나의 두 방향에서, 어느 위상으로 떠나도 움직이는 차로 메울 수 없는 칸 수(정지 횟수로 동점을 가른다)
function stillCost(
  tzs: readonly (readonly TravelZone[])[],
  V: number,
  length: number,
): { cost: number; worst: number } {
  let cost = 0;
  let worst = 0;
  for (const tz of tzs) {
    const seen = new Uint8Array(MOVE_BINS);
    let stops = 0;
    for (let k = 0; k < FLOW_PHASES; k++) {
      const b = build(tz, (k * CYCLE_S) / FLOW_PHASES, 1, V, length);
      if (!b || hiddenStops(b.leader)) continue;
      stops += b.leader.stops();
      movingBins(b).forEach((m, i) => (seen[i] = (seen[i] as number) | m));
    }
    const still = seen.reduce((a, m) => a + (m ? 0 : 1), 0);
    cost += still + still * still * 0.05 + stops * 0.25;
    worst = Math.max(worst, still / MOVE_BINS);
  }
  return { cost, worst };
}

// 초록 물결만 맞추면 교차로가 한꺼번에 빨강이 되어 길 전체가 선다: 교차로를 하나씩 밀어 보며 멎는 때를 줄인다
function* spreadOffsets(
  zs: readonly Zone[],
  length: number,
  V: number,
  junctions: readonly Junction[],
  done: Set<number>,
): Generator<void, void> {
  const tzs = ([1, -1] as const).map((dir) => travelZones(zs, dir, length, junctions));
  const ids = [...new Set(zs.map((z) => z.j))].filter((j) => !done.has(j));
  let best = stillCost(tzs, V, length);
  if (best.worst <= FLOW_OK) ids.length = 0;
  for (let sweep = 0; sweep < FLOW_SWEEPS; sweep++)
    for (const j of ids) {
      const J = junctions[j] as Junction;
      const from = J.offset;
      let pick = from;
      for (let d = FLOW_STEP_S; d < CYCLE_S; d += FLOW_STEP_S) {
        yield;
        J.offset = mod(from + d, CYCLE_S);
        const c = stillCost(tzs, V, length);
        if (c.cost < best.cost - 1e-9) {
          best = c;
          pick = J.offset;
        }
      }
      J.offset = pick;
      if (best.worst <= FLOW_OK) sweep = FLOW_SWEEPS;
    }
  for (const z of zs) done.add(z.j);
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
const BUS_SEED = ((): ((q: number) => number) => {
  const i = CAR_MODELS.findIndex((m) => m.name === 'bus');
  const start = CAR_MODELS.slice(0, i).reduce((a, m) => a + m.share, 0);
  const share = (CAR_MODELS[i] as CarModel).share;
  return (q) => q * 100 + start + (q % share); // carModel은 seed % 1000 % 100을 몫에 나눠 읽는다
})();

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
  const steps = planSteps(roads, paths, vehicles, stops);
  for (;;) {
    const t0 = performance.now();
    let r = steps.next();
    while (!r.done && performance.now() - t0 < sliceMs) r = steps.next();
    if (r.done) return r.value;
    await new Promise((done) => setTimeout(done, 0));
  }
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
  const spread = new Set<number>();
  const isLong = (pi: number): boolean =>
    !!(paths[pi] as Path).lanes && (paths[pi] as Path).length >= LONG_M;
  for (const pi of [...order.filter(isLong), ...order.filter((q) => !isLong(q))]) {
    yield;
    const zs = zones.get((roadOfPath.get(pi) as Road).id) ?? [];
    const len = (paths[pi] as Path).length;
    waveOffsets(zs, len, speedOf(pi), junctions, timed); // 긴 대로와 차가 많은 길부터 초록 물결
    if (isLong(pi)) yield* spreadOffsets(zs, len, speedOf(pi), junctions, spread);
  }
  const texels: number[] = [];
  const rows: Row[] = [];
  const out: Vehicle[] = vehicles.filter((v) => paths[v.path]?.kind !== 'ground');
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
    for (const dir of [1, -1] as const) {
      const tz = travelZones(zones.get(r.id) ?? [], dir, p.length, junctions);
      const stopS = stopOnRoad(r, stops, dir);
      const spot = stopS === undefined ? undefined : stopSpot(stopS, tz, p.length);
      const dwell: Dwell | undefined = spot === undefined ? undefined : { x: spot, t: DWELL_S };
      const all = slots.filter((q) => q.dir === dir).map((q) => q.lane);
      const free = dwell ? undefined : serviceLane(r);
      const lanes = all.filter((q) => q !== free);
      const covered = new Uint8Array(MOVE_BINS);
      const busLane = dwell ? Math.max(...lanes) : NaN; // 정류장 쪽 바깥 차로는 무리 맨 앞이 버스고 뒤차는 버스 뒤에 함께 선다
      // 차로마다 자기 궤적과 무리 크기: 차로가 한 덩어리로 움직이지 않게 위상을 흩는다
      lanes.forEach((lane, li) => {
        const dw = lane === busLane ? dwell : undefined;
        const spread = ((li + (dir < 0 ? 0.5 : 0)) / lanes.length) * LANE_SPREAD;
        const still = (b: Built): number =>
          movingBins(b).reduce((a, m, i) => a + (m || covered[i] ? 0 : 1), 0);
        const pick = (from: number, stride = 1): Built | null => {
          let best: Built | null = null;
          let bestScore = Infinity;
          for (let n = from; n >= 1 && !best; n = n > 4 ? Math.floor(n * 0.75) : n - 1)
            for (let k = 0; k < PHASE_TRIES; k++) {
              const off = k / PHASE_TRIES;
              const b = build(tz, (spread + off) * CYCLE_S, n, V, p.length, stride, dw);
              if (!b) continue;
              const near = Math.min(off, 1 - off) * CYCLE_S;
              const score =
                b.leader.stops() * 1000 +
                hiddenStops(b.leader) * 600 +
                near * 4 +
                b.P +
                still(b) * STILL_COST;
              if (score < bestScore) {
                best = b;
                bestScore = score;
              }
            }
          return best;
        };
        const nLane = Math.max(
          1,
          Math.round(nWant * (0.6 + 0.4 * ((li * 0.618 + (dir < 0 ? 0.31 : 0)) % 1))),
        );
        let best = pick(nLane);
        const want = perLane * share;
        const shown = (b: Built): number =>
          (b.n * (b.leader.tin(p.length) - b.leader.tin(0))) / (CYCLE_S * b.stride); // 길 위에 보이는 차 수(평균)
        if (best && best.n > 1 && shown(best) > want * 1.1)
          best = pick(Math.max(1, Math.floor((best.n * want) / shown(best)))) ?? best; // 신호에 선 차가 오래 보이는 만큼 줄인다
        if (best && best.n === 1 && shown(best) > want * 1.5)
          best = pick(1, Math.min(STRIDE_MAX, Math.floor(shown(best) / want))) ?? best;
        if (!best || best.leader.segs.length > MAX_SEGS) return;
        const b = best;
        movingBins(b).forEach((m, i) => (covered[i] = (covered[i] as number) | m));
        const base = texels.length / 4;
        const Lm = p.length;
        texels.push(b.P, b.lam / Lm, b.leader.segs.length, b.B / Lm);
        for (const q of b.leader.segs)
          texels.push(q.t - b.phase, (q.x + b.B) / Lm, q.v / Lm, q.a / Lm);
        rows.push({ path: pi, dir, base, built: b, ...(dw ? { dwell: dw } : {}) });
        const lag = ((li * 0.618) % 1) * LANE_LAG_S;
        for (let c = 0; c < Math.round(b.P / CYCLE_S / b.stride); c++) {
          let backM = 0;
          let prevLen = 0;
          for (let j = 0; j < b.n; j++) {
            const seedV = dw && j === 0 ? BUS_SEED(rng.int(0, 9999)) : rng.int(0, 1e6);
            const len = modelLen(seedV);
            if (j > 0) backM += (prevLen + len) / 2 + STAND_GAP_M;
            prevLen = len;
            out.push({
              path: pi,
              u0: 0,
              speed: 0,
              dir,
              lane,
              lift: 0,
              seed: seedV,
              sched: {
                base,
                phase: b.phase + c * b.stride * CYCLE_S + j * HEADWAY_S + lag,
                back: backM / Lm,
              },
            });
          }
        }
      });
    }
  }
  const sched = new Float32Array(Math.max(1, Math.ceil(texels.length / 4 / SCHED_W)) * SCHED_W * 4);
  sched.set(texels);
  return { junctions, zones, vehicles: out, sched, rows };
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
  return (roadId, s) => {
    const pi = pathIndex.get(`road-${roadId}`);
    const rows = pi === undefined ? undefined : rowsOf.get(pi);
    if (pi === undefined || !rows) return { period: 0, open: [0, 0] };
    const inner = ZONE_PAD_M - 3.5; // 교차로 횡단보도 바깥으로 3.5 m까지만 신호를 따른다. 구역 끝의 다른 횡단보도는 정지선에 선 차와 붙는다
    const z = plan.zones.get(roadId)?.find((q) => s >= q.s0 + inner && s <= q.s1 - inner);
    if (z) {
      const J = plan.junctions[z.j] as Junction;
      const [g0, g1] = J.green[z.c] as readonly [number, number];
      return { period: CYCLE_S, open: [J.offset + g1 + ALL_RED_S, J.offset + g0 + CYCLE_S] };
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
    return busyWindow(busy, CYCLE_S);
  };
}
