import type { V3 } from './sidewalks';
import type { CrossingWindow } from './signals';

export const WALK = 0; // 인도 트랙을 돈다(sidewalks.ts)
export const WAIT = 1; // 횡단보도 끝에서 기다리다 그 자리의 차량 빈틈 창(crossing.ts)에만 건넌다
export const STAND = 2; // 정류장, 가게 앞에 서 있거나 벤치에 앉아 있다

export interface Walker {
  kind: typeof WALK | typeof WAIT | typeof STAND;
  a: V3; // WALK: 트랙 시작
  b: V3;
  speed: number; // m/s
  phase: number; // WALK: 트랙 위상 0..1
  delay: number; // WAIT: 몸을 흔드는 위상
  act: number; // 0..1, 시간대 혼잡도보다 작으면 보인다
  color: number;
  umbrella: number;
  side: number; // WALK: 트랙(sidewalks.ts Loop)
  shift: number;
  bow?: number; // WALK: 트랙의 휨(sidewalks.ts Loop)
  road: number; // WAIT: 건너는 도로 id, WALK는 -1
  s: number; // m, WAIT: 그 도로 a에서 건너는 자리까지
  yaw: number; // STAND: 바라보는 방향(rotation.y)
  stairs?: number; // m, WALK: a에서 이만큼이 내려가는 계단(지하철 입구)
  sit: number; // m, STAND: 앉으면 엉덩이를 내리는 높이, 서 있으면 0
}

const CROWD: readonly (readonly [number, number])[] = [
  [0, 0.88],
  [1.5, 0.5],
  [3, 0.1],
  [5, 0.1],
  [6.5, 0.4],
  [8, 0.8],
  [12, 0.9],
  [15, 0.8],
  [18, 0.95],
  [20, 1],
  [22, 0.95],
  [24, 0.88],
];

// 0 = 자정, 0.5 = 정오. 저녁(18~22시)이 가장 붐비고 새벽이 가장 한산하다
export function crowdAt(t: number): number {
  const h = (((t % 1) + 1) % 1) * 24;
  for (let i = 1; i < CROWD.length; i++) {
    const [h1, v1] = CROWD[i] as readonly [number, number];
    const [h0, v0] = CROWD[i - 1] as readonly [number, number];
    if (h <= h1) return v0 + ((v1 - v0) * (h - h0)) / (h1 - h0);
  }
  return 0.88;
}

// 비 세기에 따라 우산을 쓰는 사람의 비율. 흐림의 약한 비(0.35)에서 절반
export function umbrellaShare(rain: number): number {
  const r = Math.min(Math.max(rain, 0), 1);
  return r < 0.35 ? (r / 0.35) * 0.5 : 0.5 + ((r - 0.35) / 0.65) * 0.42;
}

export const CROSS_MAX_MS = 2.0; // m/s, 빈틈이 짧으면 이 속도까지 서둘러 건넌다

export interface CrossPlan {
  period: number; // s, 0이면 건너지 않고 서 있기만 한다
  t0: number; // s, uTime 기준 창이 열리는 때
  start: number; // s, 창이 열리고 출발까지. start + 건너는 시간 <= 창 길이
  speed: number; // m/s
}

// 주기마다 한 번, 창 안에서만 건너고 다음 주기에 되돌아온다. rnd는 0..1
export function crossingPlan(
  w: Pick<Walker, 'kind' | 'a' | 'b' | 'speed'>,
  win: CrossingWindow,
  rnd: number,
): CrossPlan {
  const none: CrossPlan = { period: 0, t0: 0, start: 0, speed: w.speed };
  if (w.kind !== WAIT) return none;
  const len = Math.hypot(w.b[0] - w.a[0], w.b[2] - w.a[2]);
  if (win.period <= 0) {
    const period = len / w.speed + 4 + rnd * 10; // 차가 없는 길은 제 주기로 오간다
    return { period, t0: rnd * 7.3, start: 0, speed: w.speed };
  }
  const gap = win.open[1] - win.open[0];
  const speed = Math.max(w.speed, len / Math.max(gap, 1e-6));
  if (speed > CROSS_MAX_MS) return none;
  return { period: win.period, t0: win.open[0], start: (gap - len / speed) * rnd, speed };
}

// pedestrians.ts 셰이더의 WAIT 분기와 같은 계산: a에서 b 쪽으로 간 비율 0..1
export function crossingAt(w: Pick<Walker, 'a' | 'b'>, plan: CrossPlan, t: number): number {
  if (plan.period <= 0) return 0;
  const walk = Math.hypot(w.b[0] - w.a[0], w.b[2] - w.a[2]) / plan.speed;
  const x = t - plan.t0;
  const k = Math.floor(x / plan.period);
  const q = Math.min(Math.max((x - k * plan.period - plan.start) / walk, 0), 1);
  return k % 2 === 0 ? q : 1 - q;
}

// 카메라가 칸을 옮길 때만 가까운 순서로 다시 고른다. 프레임마다 돌리지 않는다
export class WalkerIndex {
  private readonly spot: Float32Array; // x, z, 트랙 반길이
  private readonly gap: Float32Array; // 고르는 동안 쓰는 거리

  constructor(readonly walkers: readonly Pick<Walker, 'a' | 'b' | 'shift'>[]) {
    this.spot = new Float32Array(walkers.length * 3);
    this.gap = new Float32Array(walkers.length);
    walkers.forEach(({ a, b }, i) => {
      this.spot[i * 3] = (a[0] + b[0]) / 2;
      this.spot[i * 3 + 1] = (a[2] + b[2]) / 2;
      this.spot[i * 3 + 2] = Math.hypot(b[0] - a[0], b[2] - a[2]) / 2;
    });
  }

  // 마지막 near에서 구한, 그 걷는 이가 올 수 있는 가장 가까운 거리
  gapOf(id: number | undefined): number {
    return id === undefined ? 0 : Math.max(this.gap[id] ?? 0, 0);
  }

  // skip은 번호, 중심에서 본 방향(dx, dz), 거리, 트랙 반길이를 받아 뺄 것을 정한다. 정렬하기 전에 거른다
  near(
    x: number,
    z: number,
    radius: number,
    max: number,
    skip?: (id: number, dx: number, dz: number, d: number, half: number) => boolean,
  ): number[] {
    const { spot, gap } = this;
    const hits: number[] = [];
    for (let i = 0, o = 0; i < gap.length; i++, o += 3) {
      const dx = (spot[o] ?? 0) - x;
      const dz = (spot[o + 1] ?? 0) - z;
      const half = spot[o + 2] ?? 0;
      const reach = radius + half;
      const d2 = dx * dx + dz * dz;
      if (d2 > reach * reach) continue;
      const d = Math.sqrt(d2);
      if (skip?.(i, dx, dz, d, half)) continue;
      gap[i] = d - half;
      hits.push(i);
    }
    hits.sort((p, q) => (gap[p] ?? 0) - (gap[q] ?? 0) || p - q);
    if (hits.length > max) hits.length = max;
    return hits;
  }
}
