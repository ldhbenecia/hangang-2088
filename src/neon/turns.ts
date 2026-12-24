import { crossingHalf } from '../buildings/roads';
import type { Road } from '../city/types';
import { createRng } from '../core/random';
import {
  Cover,
  eachSecond,
  ALL_RED_S,
  CYCLE_S,
  build,
  hiddenStops,
  lenOf,
  mod,
  travelZones,
  type Built,
  type Junction,
  type Slow,
  type TravelZone,
  type Zone,
} from './leader';
import { laneSlots, pathPoint, serviceLane, type Path, type Vehicle } from './lanes';
import { CAR_MODELS, carModel, modelSize } from './vehicleModels';

const TURN_MS = 4.5; // 회전하는 동안의 빠르기
const RADII = [14, 12, 10, 8, 6.5, 5.5, 4.5]; // m, 차 중심이 그리는 호. 큰 것부터 맞춰 본다
const CURB_M = 0.3; // 도는 차 모서리와 차도 가장자리 사이
const HALF_LEN = 2.75; // m, 도는 차종(포드, 로보택시, 밴, 셔틀, 순찰차, 청소차)의 가장 긴 반길이
const HALF_WID = 1.15;
const PATH_STEP_M = 2;
const PATH_MAX_M = 1000; // 경로 텍스처 폭 512점
const LEAD_M = 25; // 호 앞뒤로 남아야 하는 직선
const PHASES = 16;
const TRY_PER_MEET = 2;
const FILL_LEAST = 8; // 구간·초, 이만큼은 메워야 먼저 놓는다
const FILL_GAIN = 100; // 10 구간·초가 정지 한 번과 같다
const AHEAD_M = 1.5; // 다른 차와 앞뒤 틈
const BESIDE_M = 0.6;
const WALK_M = 7; // 횡단보도 가운데에서 이 안에 차 중심이 있으면 보행자를 막는다
const STEP_S = 0.5;
const BINS = CYCLE_S / STEP_S;
const U_STRIDE_MAX = 6;

export interface TurnRoad {
  road: Road;
  path: number;
  V: number; // m/s
}

export interface TurnBusy {
  road: number; // 들어가는 길 id
  s0: number; // m, 그 길 a에서. 이 구간의 횡단보도를 차가 가로지른다
  s1: number;
  t0: number; // s, uTime mod CYCLE_S
  dt: number;
}

export interface TurnLeg {
  road: number;
  dir: 1 | -1;
  x0: number; // m, 경로 위 이 구간은 그 길 위에 있다
  x1: number;
  shift: number; // 진행 방향 거리 = x + shift
}

export interface TurnRow {
  path: Path;
  built: Built;
  side: 1 | -1; // 1이면 우회전
  mid: number; // m, 호 가운데
  slow: Slow;
  legs: readonly [TurnLeg, TurnLeg];
  busy?: TurnBusy; // 막다른 끝에서 도는 차는 없다
  seed: number;
}

// 막다른 끝에서 돌아 나오는 줄
export interface UTurn {
  road: number;
  dir: 1 | -1; // 끝으로 가는 방향
  lane: number;
  want: number; // 길 위에 보일 차 수(평균)
}

export interface LaneCars {
  path: number;
  dir: 1 | -1;
  lane: number;
  built: Built;
  cars: readonly Vehicle[];
}

interface Vec {
  x: number;
  z: number;
}

interface Way {
  o: Vec; // 진행 방향 시작점
  d: Vec;
  n: Vec; // 진행 방향 오른쪽
  len: number;
  dir: 1 | -1;
}

function wayOf(r: Road, dir: 1 | -1): Way {
  const len = lenOf(r);
  const d = { x: ((r.b.x - r.a.x) / len) * dir, z: ((r.b.z - r.a.z) / len) * dir };
  const from = dir > 0 ? r.a : r.b;
  return { o: { x: from.x, z: from.z }, d, n: { x: -d.z, z: d.x }, len, dir };
}

const along = (w: Way, x: number, z: number): number => (x - w.o.x) * w.d.x + (z - w.o.z) * w.d.z;
const across = (w: Way, x: number, z: number): number => (x - w.o.x) * w.n.x + (z - w.o.z) * w.n.z;

const inRoad = (w: Way, half: number, x: number, z: number): boolean => {
  const s = along(w, x, z);
  return s > -0.5 && s < w.len + 0.5 && Math.abs(across(w, x, z)) <= half;
};

// 그 길 차가 타는 면의 높이: 가운데선 높이에 가로 기울기를 더한다(l은 a → b 오른쪽 +)
function faceY(p: Path, w: Way, x: number, z: number): number {
  const u = along(w, x, z) / w.len;
  const uu = w.dir > 0 ? u : 1 - u;
  const l = across(w, x, z) * w.dir;
  const b = p.bank;
  let bank = 0;
  if (b && b.length > 1) {
    const f = Math.min(Math.max(uu, 0), 1) * (b.length - 1);
    const k = Math.min(Math.floor(f), b.length - 2);
    bank = (b[k] as number) + ((b[k + 1] as number) - (b[k] as number)) * (f - k);
  }
  return pathPoint(p, uu).y + bank * l;
}

export interface TurnShape {
  points: Vec[]; // 등간격
  length: number;
  arc0: number; // m, 호가 시작하는 자리
  arc1: number;
  exit: number; // m, 호가 끝나는 자리의 들어가는 길 진행 거리
}

// 두 차로 가운데선을 원호로 잇는다. 차 네 모서리가 두 차도 안에 남는 가장 큰 반지름을 쓴다
export function turnShape(
  A: Way,
  la: number,
  halfA: number,
  B: Way,
  lb: number,
  halfB: number,
): TurnShape | null {
  const cross = A.d.x * B.d.z - A.d.z * B.d.x;
  const theta = Math.acos(Math.max(-1, Math.min(1, A.d.x * B.d.x + A.d.z * B.d.z)));
  if (theta < 0.8 || theta > 2.3) return null;
  const side = cross > 0 ? 1 : -1;
  const pa = { x: A.o.x + A.n.x * la, z: A.o.z + A.n.z * la };
  const pb = { x: B.o.x + B.n.x * lb, z: B.o.z + B.n.z * lb };
  const ta = ((pb.x - pa.x) * B.d.z - (pb.z - pa.z) * B.d.x) / cross;
  const tb = ((pb.x - pa.x) * A.d.z - (pb.z - pa.z) * A.d.x) / cross;
  for (const r of RADII) {
    const T = r * Math.tan(theta / 2);
    const from = ta - T;
    const exit = tb + T;
    if (from < LEAD_M || exit > B.len - LEAD_M) continue;
    const arc = r * theta;
    const cx = pa.x + A.d.x * from + A.n.x * r * side;
    const cz = pa.z + A.d.z * from + A.n.z * r * side;
    const at = (x: number): Vec => {
      if (x <= from) return { x: pa.x + A.d.x * x, z: pa.z + A.d.z * x };
      if (x >= from + arc) {
        const k = exit + x - from - arc;
        return { x: pb.x + B.d.x * k, z: pb.z + B.d.z * k };
      }
      const c = Math.cos((x - from) / r) * r;
      const k = Math.sin((x - from) / r) * r;
      return {
        x: cx - A.n.x * side * c + A.d.x * k,
        z: cz - A.n.z * side * c + A.d.z * k,
      };
    };
    let ok = true;
    for (let x = from - 4; x <= from + arc + 4 && ok; x += 0.5) {
      const p = at(x);
      const q0 = at(x - PATH_STEP_M); // 셰이더는 이웃 두 점으로 방향을 잡아 호 앞뒤에서 미리 돈다
      const q1 = at(x + PATH_STEP_M);
      const l = Math.hypot(q1.x - q0.x, q1.z - q0.z) || 1;
      const hx = (q1.x - q0.x) / l;
      const hz = (q1.z - q0.z) / l;
      for (const [f, s] of [
        [HALF_LEN, HALF_WID],
        [HALF_LEN, -HALF_WID],
        [-HALF_LEN, HALF_WID],
        [-HALF_LEN, -HALF_WID],
        [0, HALF_WID],
        [0, -HALF_WID],
      ] as const) {
        const qx = p.x + hx * f - hz * s;
        const qz = p.z + hz * f + hx * s;
        if (!inRoad(A, halfA - CURB_M, qx, qz) && !inRoad(B, halfB - CURB_M, qx, qz)) ok = false;
      }
    }
    if (!ok) continue;
    const length = from + arc + B.len - exit;
    if (length > PATH_MAX_M) return null;
    const n = Math.ceil(length / PATH_STEP_M);
    return {
      points: Array.from({ length: n + 1 }, (_, i) => {
        const p = at((length * i) / n);
        return { x: p.x, z: p.z };
      }),
      length,
      arc0: from,
      arc1: from + arc,
      exit,
    };
  }
  return null;
}

const U_MS = 3;
const U_END_M = HALF_WID + 0.6; // 가장 멀리 나간 차 옆과 길 끝 사이

// 자기 길의 맞은편 차로로 돌아 나온다
export function uShape(A: Way, lane: number, half: number): TurnShape | null {
  const arc0 = A.len - lane - U_END_M;
  if (arc0 < LEAD_M || Math.hypot(lane + HALF_WID, HALF_LEN) > half - CURB_M) return null;
  const arc = Math.PI * lane;
  const length = 2 * arc0 + arc;
  if (length > PATH_MAX_M) return null;
  const n = Math.ceil(length / Math.min(PATH_STEP_M, Math.max(1, length / 500)));
  const at = (x: number): Vec => {
    const s =
      x <= arc0 ? x : x >= arc0 + arc ? length - x : arc0 + lane * Math.sin((x - arc0) / lane);
    const l = x <= arc0 ? lane : x >= arc0 + arc ? -lane : lane * Math.cos((x - arc0) / lane);
    return { x: A.o.x + A.d.x * s + A.n.x * l, z: A.o.z + A.d.z * s + A.n.z * l };
  };
  return {
    points: Array.from({ length: n + 1 }, (_, i) => at((length * i) / n)),
    length,
    arc0,
    arc1: arc0 + arc,
    exit: A.len - arc0,
  };
}

function liftPath(
  shape: TurnShape,
  A: Way,
  pA: Path,
  B: Way,
  pB: Path,
): Pick<Path, 'points' | 'bank'> {
  const hA = (pA.width ?? 0) / 2;
  const hB = (pB.width ?? 0) / 2;
  const n = shape.points.length;
  const y = (x: number, z: number): number => {
    const a = inRoad(A, hA, x, z) ? faceY(pA, A, x, z) : -Infinity;
    const b = inRoad(B, hB, x, z) ? faceY(pB, B, x, z) : -Infinity;
    const m = Math.max(a, b);
    return m > -Infinity ? m : faceY(pA, A, x, z);
  };
  const bank: number[] = [];
  const points = shape.points.map((p, i) => {
    const q0 = shape.points[Math.max(0, i - 1)] as Vec;
    const q1 = shape.points[Math.min(n - 1, i + 1)] as Vec;
    const l = Math.hypot(q1.x - q0.x, q1.z - q0.z) || 1;
    const nx = -(q1.z - q0.z) / l;
    const nz = (q1.x - q0.x) / l;
    const yr = y(p.x + nx * 0.8, p.z + nz * 0.8);
    const yl = y(p.x - nx * 0.8, p.z - nz * 0.8);
    bank.push((yr - yl) / 1.6);
    return { x: p.x, y: Math.max(y(p.x, p.z), (yr + yl) / 2), z: p.z };
  });
  return { points, ...(bank.every((b) => Math.abs(b) < 1e-6) ? {} : { bank }) };
}

// 한 바퀴를 STEP_S마다 뽑은 선두 거리. 차마다 위상과 물러선 거리만 다르다
class Track {
  private xs: Float32Array;
  constructor(private b: Built) {
    const segs = b.leader.segs;
    this.xs = new Float32Array(Math.round(b.P / STEP_S) + 1);
    let k = 0;
    for (let i = 0; i < this.xs.length; i++) {
      const t = b.phase + i * STEP_S;
      while (k + 1 < segs.length && (segs[k + 1]?.t ?? Infinity) <= t) k++;
      const q = segs[k];
      if (!q) continue;
      const dt = t - q.t;
      this.xs[i] = q.x + (q.v + (q.a * dt) / 2) * dt;
    }
  }
  at(t: number, phase: number, back: number): number {
    const f = mod(t - phase, this.b.P) / STEP_S;
    const i = Math.min(Math.floor(f), this.xs.length - 2);
    const a = this.xs[i] as number;
    const x = a + ((this.xs[i + 1] as number) - a) * (f - i) - back;
    return x < -this.b.B ? x + this.b.lam : x;
  }
}

const HULLS = CAR_MODELS.map(modelSize);
const hullOf = (seed: number): { len: number; wid: number } =>
  HULLS[carModel(seed)] as (typeof HULLS)[number];

type Pose = Vec & { hx: number; hz: number };

const poseAt = (p: Path, x: number): Pose => {
  const c = pathPoint(p, x / p.length);
  const a = pathPoint(p, (x - 1) / p.length);
  const b = pathPoint(p, (x + 1) / p.length);
  const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  return { x: c.x, z: c.z, hx: (b.x - a.x) / l, hz: (b.z - a.z) / l };
};

const CLEAR_LAPS = 8; // 부딪히는 후보를 일찍 거르려고 성기게 여러 번 훑는다
const PED_MS = 1.5; // 보행 신호 길이를 정하는 보행 속도(walkers는 2 m/s까지 서두른다)
export const pedNeed = (width: number): number => (width + 3.2) / PED_MS + 2;

// 창 [w0, w0 + W]에서 막힌 구간을 뺀 가장 긴 틈(주기 위)
export function longestGap(
  w0: number,
  W: number,
  busy: readonly { t0: number; dt: number }[],
): [number, number] {
  const cuts = busy
    .flatMap(({ t0, dt }) => {
      const a = mod(t0 - w0, CYCLE_S);
      return [
        [a, a + dt],
        [a - CYCLE_S, a - CYCLE_S + dt],
      ] as const;
    })
    .filter(([a, b]) => b > 0 && a < W)
    .sort((p, q) => p[0] - q[0]);
  let best: [number, number] = [0, 0];
  let end = 0;
  for (const [a, b] of [...cuts, [W, W] as const]) {
    if (a - end > best[1] - best[0]) best = [end, a];
    end = Math.max(end, b);
  }
  return [w0 + best[0], w0 + best[1]];
}

// 신호 교차로에서 우회전, 좌회전해 다른 길로 이어 달리는 차. 직진 차의 궤적은 그대로 두고 빈틈에만 넣는다
export function* planTurns(
  meets: readonly { r: Road; o: Road; tee: Road | undefined }[],
  roadOf: ReadonlyMap<number, TurnRoad>,
  paths: readonly Path[],
  zones: ReadonlyMap<number, Zone[]>,
  junctions: readonly Junction[],
  rows: readonly LaneCars[],
  want: number, // 길 위에 보일 도는 차 수(평균)
  uturns: readonly UTurn[],
  covers: ReadonlyMap<string, Cover>, // 긴 대로의 `길:방향`마다 보이는 차
): Generator<void, TurnRow[]> {
  const rng = createRng(0x70c2);
  // 주기 위 칸마다 길 위에 있는 차: 도는 차 후보를 여러 위상으로 재므로 한 번만 편다
  const bins = <T>(): T[][] => Array.from({ length: BINS }, () => []);
  const lanesAt = new Map<LaneCars, { y: number; half: number }[][]>();
  const laneAt = (q: LaneCars): { y: number; half: number }[][] => {
    const got = lanesAt.get(q);
    if (got) return got;
    const out = bins<{ y: number; half: number }>();
    const T = new Track(q.built);
    for (const v of q.cars) {
      const sc = v.sched as NonNullable<Vehicle['sched']>;
      const half = hullOf(v.seed).len / 2;
      for (let k = 0; k < BINS * q.built.stride; k++) {
        const y = T.at(k * STEP_S, sc.phase, sc.back * q.built.L);
        if (y > -2 && y < q.built.L + 2) out[k % BINS]?.push({ y, half });
      }
    }
    lanesAt.set(q, out);
    return out;
  };
  const placedOn = new Map<number, Pose[][][]>(); // road id → 도는 차마다 칸별 자세
  const byPath = new Map<number, LaneCars[]>();
  for (const q of rows) {
    const g = byPath.get(q.path);
    if (g) g.push(q);
    else byPath.set(q.path, [q]);
  }
  const placed: TurnRow[] = [];
  const busy = new Map<number, TurnBusy[]>();
  let shown = 0;

  const clear = (p: Path, b: Built, legs: TurnRow['legs'], arc: Slow): boolean => {
    const me = new Track(b);
    const t0 = b.leader.tin(0);
    const t1 = b.leader.tin(p.length);
    const sides = legs.map((leg) => {
      const tr = roadOf.get(leg.road) as TurnRoad;
      return {
        leg,
        rows: byPath.get(tr.path) ?? [],
        ways: [wayOf(tr.road, 1), wayOf(tr.road, -1)],
      };
    });
    const others = [...new Set(legs.flatMap((l) => placedOn.get(l.road) ?? []))];
    for (let lap = 0; lap < CLEAR_LAPS; lap++)
      for (let k = Math.ceil(t0 / STEP_S) + lap; k * STEP_S <= t1; k += CLEAR_LAPS) {
        const t = k * STEP_S;
        const x = me.at(t, b.phase, 0);
        if (x < 0 || x > p.length) continue;
        const h = poseAt(p, x);
        const turning = x > arc.x0 - 12 && x < arc.x1 + 12;
        for (const { leg, rows: list, ways } of sides) {
          if (!turning && (x < leg.x0 || x > leg.x1)) continue;
          for (const q of list) {
            if (!turning && q.dir !== leg.dir) continue;
            const w = ways[q.dir > 0 ? 0 : 1] as Way;
            const c = Math.abs(h.hx * w.d.x + h.hz * w.d.z);
            const s = Math.sqrt(Math.max(0, 1 - c * c));
            const beside =
              Math.abs(across(w, h.x, h.z) - q.lane) - (s * HALF_LEN + c * HALF_WID) - 1.3;
            if (beside >= BESIDE_M) continue;
            const at = along(w, h.x, h.z);
            const reach = c * HALF_LEN + s * HALF_WID;
            for (const o of laneAt(q)[k % BINS] ?? [])
              if (Math.abs(o.y - at) < reach + o.half + AHEAD_M) return false;
          }
        }
        for (const row of others)
          for (const o of row[k % BINS] ?? []) {
            const dx = o.x - h.x;
            const dz = o.z - h.z;
            const d2 = dx * dx + dz * dz;
            if (d2 > 64) continue;
            if (Math.abs(h.hx * o.hx + h.hz * o.hz) <= 0.97) {
              if (d2 < 49) return false;
            } else if (
              Math.abs(dx * h.hx + dz * h.hz) < 2 * HALF_LEN + AHEAD_M &&
              Math.abs(-dx * h.hz + dz * h.hx) < 2 * HALF_WID + BESIDE_M
            )
              return false;
          }
        for (let m = b.stride; m < b.P / CYCLE_S; m += b.stride) {
          const y = me.at(t + m * CYCLE_S, b.phase, 0);
          if (y < 0 || y > p.length) continue;
          if (Math.abs(y - x) < 2 * HALF_LEN + AHEAD_M) return false;
          const o = poseAt(p, y);
          const near = Math.abs(h.hx * o.hx + h.hz * o.hz) > 0.97 ? 0 : 7;
          if (Math.hypot(o.x - h.x, o.z - h.z) < near) return false;
        }
      }
    return true;
  };

  // 긴 대로의 빈 200 m 구간을 메우는 정도(구간·초)
  const fill = (b: Built, legs: TurnRow['legs'], put: boolean): number => {
    const on = legs.flatMap((l) => {
      const cover = covers.get(`${l.road}:${l.dir}`);
      return cover ? [{ l, cover }] : [];
    });
    let sum = 0;
    if (on.length)
      eachSecond(b, (t, x) => {
        for (const { l, cover } of on) {
          if (x < l.x0 || x > l.x1) continue;
          if (put) cover.mark(t, x + l.shift);
          else sum += cover.fills(t, x + l.shift);
        }
      });
    return sum;
  };

  const place = (
    A: TurnRoad,
    dA: 1 | -1,
    B: TurnRoad,
    dB: 1 | -1,
    least: number,
  ): TurnRow | null => {
    const pA = paths[A.path] as Path;
    const pB = paths[B.path] as Path;
    const wA = wayOf(A.road, dA);
    const wB = wayOf(B.road, dB);
    const right = wA.d.x * wB.d.z - wA.d.z * wB.d.x > 0;
    const lanesOf = (p: Path, r: Road): number[] => {
      const free = serviceLane(r);
      return laneSlots(p, new Map())
        .filter((q) => q.dir === 1 && q.lane !== free)
        .map((q) => q.lane);
    };
    const pick = right ? Math.max : Math.min;
    const shape = turnShape(
      wA,
      pick(...lanesOf(pA, A.road)),
      A.road.width / 2,
      wB,
      pick(...lanesOf(pB, B.road)),
      B.road.width / 2,
    );
    if (!shape) return null;
    const za = travelZones(zones.get(A.road.id) ?? [], dA, pA.length, junctions);
    const zb = travelZones(zones.get(B.road.id) ?? [], dB, pB.length, junctions);
    const iA = za.find((z) => z.x0 < shape.arc0 && z.x1 > shape.arc0);
    const iB = zb.find((z) => z.x0 < shape.exit && z.x1 > shape.exit);
    if (!iA || !iB || iA.J !== iB.J || iA.c === iB.c) return null;
    const half = crossingHalf(B.road, A.road);
    if (iB.x1 - iB.x0 > 2 * half + 22) return null; // 들어가는 길 구역에 다른 교차로가 묶여 있으면 그 길의 빨강에 갇힌다
    const shift = shape.exit - shape.arc1;
    const tz: TravelZone[] = [
      ...za.filter((z) => z.x1 < iA.x0 + 1e-6 && z !== iA),
      { ...iA, x1: iB.x1 - shift },
      ...zb
        .filter((z) => z.x0 > iB.x1 - 1e-6 && z !== iB)
        .map((z) => ({
          ...z,
          x0: z.x0 - shift,
          x1: z.x1 - shift,
        })),
    ];
    let made: Path | undefined;
    const pathOf = (): Path =>
      // 높이를 읽는 값이 커서 위상이 맞을 때만 만든다
      (made ??= {
        id: `turn-${A.road.id}${dA > 0 ? 'f' : 'r'}-${B.road.id}${dB > 0 ? 'f' : 'r'}`,
        ...liftPath(shape, wA, pA, wB, pB),
        length: shape.length,
        closed: false,
        kind: 'ground',
        fade: 10,
        oneWay: 1,
      });
    const slow: Slow = { x0: shape.arc0, x1: shape.arc1, v: TURN_MS };
    const legs: TurnRow['legs'] = [
      { road: A.road.id, dir: dA, x0: 0, x1: shape.arc0, shift: 0 },
      { road: B.road.id, dir: dB, x0: shape.arc1, x1: shape.length, shift },
    ];
    // 들어가는 쪽 횡단보도: 교차로 가장자리(crossingHalf) 바로 바깥
    const mid = (iB.x0 + iB.x1) / 2;
    const walk = mid + half;
    const [g0, g1] = iB.J.green[iB.c] as readonly [number, number];
    const w0 = iB.J.offset + g1 + ALL_RED_S;
    const W = CYCLE_S - (g1 - g0) - ALL_RED_S;
    const taken = busy.get(B.road.id) ?? [];
    const from = rng.int(0, PHASES - 1);
    const V = Math.min(A.V, B.V);
    let best: TurnRow | null = null;
    let bestScore = Infinity;
    for (let k = 0; k < PHASES; k++) {
      const phase = (((from + k) % PHASES) * CYCLE_S) / PHASES;
      const b = build(tz, phase, 1, V, shape.length, 1, undefined, slow);
      if (!b || hiddenStops(b.leader)) continue;
      const filled = fill(b, legs, false);
      if (filled < least) continue;
      const score =
        b.leader.stops() * 1000 +
        (b.leader.tin(shape.length) - b.leader.tin(0)) -
        filled * FILL_GAIN;
      if (score >= bestScore) continue;
      const t0 = b.leader.tin(walk - WALK_M - shift);
      const t1 = b.leader.tin(walk + WALK_M - shift);
      const s = [walk - WALK_M, iB.x1].map((x) => (dB > 0 ? x : pB.length - x));
      const mine: TurnBusy = {
        road: B.road.id,
        s0: Math.min(...s),
        s1: Math.max(...s),
        t0: mod(t0, CYCLE_S),
        dt: t1 - t0,
      };
      const near = taken.filter((q) => q.s0 < mine.s1 && q.s1 > mine.s0);
      const gap = longestGap(w0, W, [...near, mine]);
      if (gap[1] - gap[0] < pedNeed(B.road.width)) continue;
      if (!clear(pathOf(), b, legs, slow)) continue;
      best = {
        path: pathOf(),
        built: b,
        side: right ? 1 : -1,
        mid: (shape.arc0 + shape.arc1) / 2,
        slow,
        legs,
        busy: mine,
        seed: 0,
      };
      bestScore = score;
    }
    return best;
  };

  const loop = ({ road, dir, lane, want: few }: UTurn): TurnRow | null => {
    const R = roadOf.get(road) as TurnRoad;
    const p = paths[R.path] as Path;
    const way = wayOf(R.road, dir);
    const back = wayOf(R.road, dir > 0 ? -1 : 1);
    const shape = uShape(way, lane, R.road.width / 2);
    if (!shape) return null;
    const out = travelZones(zones.get(road) ?? [], dir, p.length, junctions);
    if (out.some((z) => z.x1 > shape.arc0 - 2)) return null;
    const shift = shape.exit - shape.arc1;
    const tz = [
      ...out,
      ...travelZones(zones.get(road) ?? [], back.dir, p.length, junctions).map((z) => ({
        ...z,
        x0: z.x0 - shift,
        x1: z.x1 - shift,
      })),
    ];
    let made: Path | undefined;
    const pathOf = (): Path =>
      // 높이를 읽는 값이 커서 위상이 맞을 때만 만든다
      (made ??= {
        id: `uturn-${road}${dir > 0 ? 'f' : 'r'}`,
        ...liftPath(shape, way, p, back, p),
        length: shape.length,
        closed: false,
        kind: 'ground',
        fade: 10,
        oneWay: 1,
      });
    const slow: Slow = { x0: shape.arc0, x1: shape.arc1, v: U_MS };
    const legs: TurnRow['legs'] = [
      { road, dir, x0: 0, x1: shape.arc0, shift: 0 },
      { road, dir: back.dir, x0: shape.arc1, x1: shape.length, shift },
    ];
    const from = rng.int(0, PHASES - 1);
    let best: TurnRow | null = null;
    let bestScore = Infinity;
    for (let k = 0; k < PHASES; k++) {
      const phase = (((from + k) % PHASES) * CYCLE_S) / PHASES;
      const one = build(tz, phase, 1, R.V, shape.length, 1, undefined, slow);
      if (!one || hiddenStops(one.leader)) continue;
      const time = one.leader.tin(shape.length) - one.leader.tin(0);
      const score = one.leader.stops() * 1000 + time;
      if (score >= bestScore) continue;
      const stride = Math.min(U_STRIDE_MAX, Math.max(1, Math.round(time / CYCLE_S / few)));
      const b = stride > 1 ? build(tz, phase, 1, R.V, shape.length, stride, undefined, slow) : one;
      if (!b || !clear(pathOf(), b, legs, slow)) continue;
      best = {
        path: pathOf(),
        built: b,
        side: -1,
        mid: (shape.arc0 + shape.arc1) / 2,
        slow,
        legs,
        seed: 0,
      };
      bestScore = score;
    }
    return best;
  };
  const paint = (row: TurnRow): void => {
    let seed = rng.int(0, 1e6);
    while (hullOf(seed).len / 2 > HALF_LEN + 0.06) seed = rng.int(0, 1e6);
    row.seed = seed;
    placed.push(row);
    fill(row.built, row.legs, true);
    const at = bins<Pose>();
    const T = new Track(row.built);
    for (let k = 0; k < Math.round(row.built.P / STEP_S); k++) {
      const x = T.at(k * STEP_S, row.built.phase, 0);
      if (x >= 0 && x <= row.path.length) at[k % BINS]?.push(poseAt(row.path, x));
    }
    for (const road of new Set(row.legs.map((l) => l.road)))
      placedOn.set(road, [...(placedOn.get(road) ?? []), at]);
  };
  for (const u of uturns) {
    yield;
    const row = loop(u);
    if (row) paint(row);
  }

  const order = meets
    .filter((m) => !m.tee && roadOf.has(m.r.id) && roadOf.has(m.o.id))
    .map((m) => ({ m, k: rng.next() * (120 / Math.max(m.r.width + m.o.width, 1)) }))
    .sort((a, b) => a.k - b.k);
  const onLong = (r: Road): boolean => covers.has(`${r.id}:1`);
  // 먼저 긴 대로가 비는 때를 메우는 차, 그다음 나머지
  for (const { m, least } of [
    ...order
      .filter((q) => onLong(q.m.r) || onLong(q.m.o))
      .map((q) => ({ ...q, least: FILL_LEAST })),
    ...order.map((q) => ({ ...q, least: 0 })),
  ]) {
    if (shown >= want) break;
    const combos = ([1, -1] as const)
      .flatMap((dA) =>
        ([1, -1] as const).flatMap((dB) => [
          [m.r, dA, m.o, dB] as const,
          [m.o, dA, m.r, dB] as const,
        ]),
      )
      .map((c) => ({ c, k: rng.next() }))
      .sort((a, b) => a.k - b.k);
    let n = 0;
    for (const { c } of combos) {
      if (n >= (least ? 4 : TRY_PER_MEET) || shown >= want) break;
      yield;
      const row = place(
        roadOf.get(c[0].id) as TurnRoad,
        c[1],
        roadOf.get(c[2].id) as TurnRoad,
        c[3],
        least,
      );
      if (!row) continue;
      paint(row);
      if (row.busy) busy.set(row.busy.road, [...(busy.get(row.busy.road) ?? []), row.busy]);
      shown += (row.built.leader.tin(row.path.length) - row.built.leader.tin(0)) / CYCLE_S;
      n++;
    }
  }
  return placed;
}

export function uTurnFits(r: Road, zs: readonly Zone[], u: Pick<UTurn, 'dir' | 'lane'>): boolean {
  const shape = uShape(wayOf(r, u.dir), u.lane, r.width / 2);
  const L = lenOf(r);
  return !!shape && zs.every((z) => (u.dir > 0 ? z.s1 : L - z.s0) <= shape.arc0 - 2);
}
