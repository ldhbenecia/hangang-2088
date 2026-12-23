import type { Road } from '../city/types';
import { CAR_MODELS, modelSize } from './vehicleModels';

export const CYCLE_S = 80; // 모든 교차로가 같은 주기라 경로의 궤적이 주기의 정수배로 돌아온다
export const ALL_RED_S = 3;
export const HEADWAY_S = 0.6; // 뒤차는 앞차가 지난 자리를 이만큼 늦게 지난다(Newell 추종)
export const LANE_LAG_S = 0.8; // 차로마다 무리 전체를 늦추는 최대 시간
export const STAND_GAP_M = 2.5; // 멈춘 차 사이
export const EXIT_MARGIN_S = 0.5;
const TAIL_S = 5; // 줄 끝 차가 떠난 뒤 다음 무리가 그 자리에 닿기까지
export const ACC = 1.8; // m/s²
export const DEC = 3;
export const MOVE_BIN_S = 0.5;
export const MOVE_BINS = CYCLE_S / MOVE_BIN_S;
export const LEN_MAX = Math.max(...CAR_MODELS.map((m) => modelSize(m).len));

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

export interface Seg {
  t: number;
  x: number;
  v: number;
  a: number;
}

// 회전: 이 구간은 v로만 지난다. 구역 경계 뒤, 다음 구역 앞에 있다
export interface Slow {
  x0: number; // m, 진행 방향 거리
  x1: number;
  v: number; // m/s
}

export class Leader {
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

  clone(): Leader {
    const L = new Leader(this.t, this.x, this.v);
    L.segs = [...this.segs];
    return L;
  }

  // X에 빠르기 ve 이하로 닿는다
  private ease(X: number, V: number, ve: number): void {
    const D = X - this.x;
    const v = this.v;
    if (D <= 1e-9) return;
    if (Math.sqrt(v * v + 2 * ACC * D) <= ve || ve >= V) return this.go(X, V);
    if (v > ve && (v * v - ve * ve) / (2 * DEC) >= D) {
      const b = (v * v - ve * ve) / (2 * D);
      this.push((v - ve) / b, -b);
    } else {
      const k = 1 / (2 * ACC) + 1 / (2 * DEC);
      const vp = Math.min(V, Math.sqrt((D + (v * v) / (2 * ACC) + (ve * ve) / (2 * DEC)) / k));
      if (vp > v) this.push((vp - v) / ACC, ACC);
      const cruise = D - (vp * vp - v * v) / (2 * ACC) - (vp * vp - ve * ve) / (2 * DEC);
      if (cruise > 1e-6) this.push(cruise / vp, 0);
      this.push((vp - ve) / DEC, -DEC);
    }
    this.x = X;
    this.v = ve;
  }

  pass(X: number, V: number, slow?: Slow): void {
    if (!slow || this.x >= slow.x1) return this.go(X, V);
    if (this.x < slow.x0) {
      const to = Math.min(X, slow.x0);
      this.ease(to, V, Math.sqrt(slow.v * slow.v + 2 * DEC * (slow.x0 - to)));
    }
    if (X > slow.x0) this.go(Math.min(X, slow.x1), slow.v);
    if (X > slow.x1) this.go(X, V);
  }

  halt(X: number, V: number, slow?: Slow): void {
    if (slow && X > slow.x1) this.pass(slow.x1, V, slow);
    this.stop(X, V);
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
export const hiddenStops = (L: Leader): number =>
  L.segs.filter((s) => s.v === 0 && s.a === 0 && s.x < 0).length;

export const restTime = (D: number, V: number): number => goTime(0, D, V);

// 속도 v에서 V까지 가속한 뒤 등속으로 D를 가는 시간
export function goTime(v: number, D: number, V: number): number {
  if (D <= 0) return 0;
  const da = (V * V - v * v) / (2 * ACC);
  if (v >= V) return D / V;
  if (D <= da) return (Math.sqrt(v * v + 2 * ACC * D) - v) / ACC;
  return (V - v) / ACC + (D - da) / V;
}

export const mod = (x: number, m: number): number => x - m * Math.floor(x / m);

export function greenAt(J: Junction, c: number, t: number): [number, number] | null {
  const [g0, g1] = J.green[c] as readonly [number, number];
  const start = t - mod(t - J.offset - g0, CYCLE_S);
  return t - start < g1 - g0 ? [start, start + g1 - g0] : null;
}

export function signalGreen(J: Junction, c: number, t: number): boolean {
  return greenAt(J, c, t) !== null;
}

export const lenOf = (r: Road): number => Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);

export interface TravelZone {
  x0: number; // m, 진행 방향 거리
  x1: number;
  J: Junction;
  c: number;
}

export interface Dwell {
  x: number; // m, 진행 방향 거리. 차 중심이 여기 선다
  t: number; // s
}

export interface Built {
  leader: Leader;
  phase: number;
  P: number;
  B: number;
  L: number;
  lam: number;
  n: number;
  stride: number;
  head: number; // s, 앞뒤 차가 같은 자리를 지나는 간격
}

export function zoneOk(L: Leader, z: TravelZone, back: number, lag: number): boolean {
  const enter = L.tin(z.x0 + 1e-3);
  const G = greenAt(z.J, z.c, enter);
  if (!G) return false;
  return L.tin(z.x1 + back + 1e-3) + lag <= G[1] + ALL_RED_S - EXIT_MARGIN_S;
}

export function build(
  zones: readonly TravelZone[],
  phase: number,
  n: number,
  V: number,
  length: number,
  stride = 1, // 무리를 이 주기마다 하나씩
  dwell?: Dwell,
  slow?: Slow,
  head = HEADWAY_S,
): Built | null {
  const back = (n - 1) * (LEN_MAX + STAND_GAP_M);
  const lag = (n - 1) * head + LANE_LAG_S;
  const brake = (V * V) / (2 * DEC) + 5;
  const B = Math.max(0, -(zones[0]?.x0 ?? 0)) + brake;
  const xEnd = Math.max(length, zones[zones.length - 1]?.x1 ?? 0) + back + V * lag + 10;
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
        const probe = slow ? L.clone() : undefined;
        probe?.pass(z.x0 + 1e-3, V, slow);
        const enter = probe?.t ?? L.t + goTime(L.v, z.x0 + 1e-3 - L.x, V);
        const G = greenAt(z.J, z.c, enter);
        probe?.pass(z.x1 + back + 1e-3, V, slow);
        const tail = (probe?.t ?? L.t + goTime(L.v, z.x1 + back + 1e-3 - L.x, V)) + lag;
        if (G && tail <= G[1] + ALL_RED_S - EXIT_MARGIN_S) {
          L.pass(z.x0, V, slow);
          continue;
        }
      }
      L.halt(z.x0, V, slow);
      const rest = slow ? new Leader(0, z.x0, 0) : undefined;
      rest?.pass(z.x1 + back, V, slow);
      const need = (rest?.t ?? restTime(z.x1 + back - z.x0, V)) + lag;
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
    L.pass(xEnd, V, slow);
    const bad = zones.findIndex((z) => !zoneOk(L, z, back, lag));
    if (bad < 0) {
      const most = stride * CYCLE_S - lag - back / V - TAIL_S;
      const stuck = L.segs.some(
        (q, i) => q.v === 0 && q.a === 0 && (L.segs[i + 1]?.t ?? L.t) - q.t > most,
      );
      if (n > 1 && stuck) return null; // 줄 끝 차가 떠나기 전에 다음 주기의 맨 앞 차가 닿는다
      const T = L.t - phase;
      const P = stride * CYCLE_S * Math.max(1, Math.ceil((T + 0.5) / (stride * CYCLE_S)));
      L.go(xEnd + V * (P - T), V);
      return { leader: L, phase, P, B, L: length, lam: L.x + B, n, stride, head };
    }
    if (forced.has(bad)) return null;
    forced.add(bad);
  }
  return null;
}

export function travelZones(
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

// 주기의 칸마다 이 무리의 차가 길 위에서 움직이는가
const moving = new WeakMap<Built, Uint8Array>(); // 차로를 고를 때 같은 궤적을 여러 번 묻는다
export function movingBins(b: Built): Uint8Array {
  const known = moving.get(b);
  if (known) return known;
  const out = new Uint8Array(MOVE_BINS);
  moving.set(b, out);
  if (b.stride > 1) return out; // 거르는 주기가 있어 늘 메우지 못한다
  const segs = b.leader.segs;
  segs.forEach((q, i) => {
    if (q.v === 0 && q.a === 0) return;
    const end = segs[i + 1]?.t ?? b.leader.t;
    const t0 = Math.max(q.t, b.leader.tin(0));
    const t1 = Math.min(end, b.leader.tin(b.L));
    for (let j = 0; j < b.n; j++)
      for (let k = Math.ceil((t0 + j * b.head) / MOVE_BIN_S); k * MOVE_BIN_S < t1; k++)
        out[mod(k, MOVE_BINS)] = 1;
  });
  return out;
}

export const WINDOW_CELL_M = 100; // 두 칸(200 m)이 한 화면에 드는 구간
const WINDOW_CARS = 3;
const WINDOW_MANY = 4;
const EMPTY_COST = 5; // 한 대도 없는 구간
const MANY_COST = 0.3;

// 맨 앞 차가 길 위에 있는 동안 초마다 자리를 준다
export function eachSecond(b: Built, at: (t: number, x: number) => void): void {
  const segs = b.leader.segs;
  let i = 0;
  for (let t = Math.ceil(b.leader.tin(0)); t < b.leader.t; t++) {
    while (i + 1 < segs.length && (segs[i + 1] as Seg).t <= t) i++;
    const q = segs[i] as Seg;
    const dt = Math.max(0, t - q.t);
    const x = q.x + (q.v + (q.a * dt) / 2) * dt;
    if (x > b.L) return;
    if (x >= 0) at(t, x);
  }
}

// 길을 100 m 칸으로 나눠 주기의 초마다 보이는 차 수를 센다
export class Cover {
  private cells: number;
  private have: Uint8Array;
  private mine: Uint8Array;
  private static marks = new WeakMap<Built, readonly number[]>(); // 차로를 고를 때 같은 궤적을 여러 번 묻는다
  constructor(private L: number) {
    this.cells = Math.max(2, Math.round(L / WINDOW_CELL_M));
    this.have = new Uint8Array(this.cells * CYCLE_S);
    this.mine = new Uint8Array(this.cells * CYCLE_S);
  }

  private spread(b: Built, out: Uint8Array): void {
    let at = Cover.marks.get(b);
    if (!at) Cover.marks.set(b, (at = this.trace(b)));
    for (const o of at) out[o] = (out[o] as number) + 1;
  }

  // b는 늘 이 길의 궤적이다(b.L === L)
  private trace(b: Built): number[] {
    const out: number[] = [];
    const segs = b.leader.segs;
    const step = (LEN_MAX + STAND_GAP_M) * 0.6; // 차 길이 평균쯤
    const from = Math.floor(b.leader.tin(0));
    let i = 0;
    for (let t = from; t < b.leader.t; t++) {
      while (i + 1 < segs.length && (segs[i + 1] as Seg).t <= t) i++;
      const q = segs[i] as Seg;
      const dt = Math.max(0, t - q.t);
      const x = q.x + (q.v + (q.a * dt) / 2) * dt;
      if (x - (b.n - 1) * step > this.L) break;
      for (let j = 0; j < b.n; j++) {
        const y = x - j * step;
        if (y < 0 || y >= this.L) continue;
        const k = mod(Math.round(t + j * b.head), CYCLE_S);
        out.push(k * this.cells + Math.floor((y / this.L) * this.cells));
      }
    }
    return out;
  }

  // 200 m 구간마다 모자라거나 넘치는 차 수의 평균
  short(b: Built): number {
    this.mine.set(this.have);
    this.spread(b, this.mine);
    let sum = 0;
    for (let k = 0; k < CYCLE_S; k++)
      for (let c = 0; c + 1 < this.cells; c++) {
        const o = k * this.cells + c;
        const n = (this.mine[o] as number) + (this.mine[o + 1] as number);
        sum +=
          n < WINDOW_CARS
            ? n
              ? WINDOW_CARS - n
              : EMPTY_COST
            : Math.max(0, n - WINDOW_MANY) * MANY_COST;
      }
    return sum / (CYCLE_S * (this.cells - 1));
  }

  add(b: Built): void {
    this.spread(b, this.have);
  }

  private cell(t: number, s: number): number {
    const c = Math.min(this.cells - 1, Math.floor((s / this.L) * this.cells));
    return mod(t, CYCLE_S) * this.cells + c;
  }

  // 이때 이 자리의 차가 채우는 빈 200 m 구간 수
  fills(t: number, s: number): number {
    if (s < 0 || s >= this.L) return 0;
    const o = this.cell(t, s);
    if (this.have[o]) return 0;
    const c = o % this.cells;
    return (c > 0 && !this.have[o - 1] ? 1 : 0) + (c + 1 < this.cells && !this.have[o + 1] ? 1 : 0);
  }

  mark(t: number, s: number): void {
    if (s < 0 || s >= this.L) return;
    const o = this.cell(t, s);
    this.have[o] = (this.have[o] as number) + 1;
  }
}
