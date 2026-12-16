import { createRng } from '../core/random';
import { mixHex } from '../core/color';
import { MATERIAL, NEON } from '../core/palette';
import { districtAt, terrainHeight, type Layout, type Road } from '../city/layout';
import type { DistrictKind } from '../city/types';
import { SIDEWALK } from '../city/constants';
import { GridHash, segmentBounds } from '../city/spatial';
import { crossingHalf } from '../buildings/roads';
import type { CrossingWindow } from './crossing';

export const WALK = 0;
export const WAIT = 1; // 횡단보도 끝에서 기다리다 그 자리의 차량 빈틈 창(crossing.ts)에만 건넌다

export interface Walker {
  kind: typeof WALK | typeof WAIT;
  a: readonly [number, number, number];
  b: readonly [number, number, number];
  speed: number; // m/s
  phase: number; // WALK: 왕복 위상 0..1
  delay: number; // WAIT: 몸을 흔드는 위상
  act: number; // 0..1, 시간대 혼잡도보다 작으면 보인다
  color: number;
  umbrella: number;
  road: number; // WAIT: 건너는 도로 id, WALK는 -1
  s: number; // m, WAIT: 그 도로 a에서 건너는 자리까지
}

const SIDEWALK_H = 0.15;

const WEIGHT: Partial<Record<DistrictKind, number>> = {
  core: 1,
  midtown: 1,
  megacore: 1,
  sangga: 1,
  nightlife: 1,
  corridor: 0.7,
  oldtown: 0.6,
  brick: 0.5,
  apartment: 0.25,
  riverside: 0.2,
  hillside: 0.08,
  industrial: 0.06,
  datacenter: 0.03,
};

const CLOTHES: readonly number[] = [
  MATERIAL.facadeDark,
  MATERIAL.facadeLight,
  MATERIAL.bracing,
  MATERIAL.retainingWall,
  mixHex(MATERIAL.facadeDark, NEON.neonRed.hex, 0.25),
  mixHex(MATERIAL.facadeDark, NEON.neonCyan.hex, 0.2),
  mixHex(MATERIAL.facadeLight, NEON.neonAmber.hex, 0.2),
  mixHex(MATERIAL.facadeLight, NEON.neonWhite.hex, 0.5),
];
const UMBRELLAS: readonly number[] = [
  mixHex(MATERIAL.facadeLight, NEON.neonWhite.hex, 0.7), // 편의점 투명 우산
  MATERIAL.facadeDark,
  mixHex(MATERIAL.facadeDark, NEON.neonMagenta.hex, 0.3),
  mixHex(MATERIAL.facadeDark, NEON.neonTeal.hex, 0.3),
];

// 0 = 자정, 0.5 = 정오. 저녁(18~22시)이 가장 붐비고 새벽이 가장 한산하다
export function crowdAt(t: number): number {
  const h = (((t % 1) + 1) % 1) * 24;
  const keys: readonly (readonly [number, number])[] = [
    [0, 0.25],
    [3, 0.08],
    [6, 0.15],
    [8, 0.6],
    [12, 0.65],
    [17, 0.75],
    [20, 1],
    [22, 0.8],
    [24, 0.25],
  ];
  for (let i = 1; i < keys.length; i++) {
    const [h1, v1] = keys[i] as readonly [number, number];
    const [h0, v0] = keys[i - 1] as readonly [number, number];
    if (h <= h1) return v0 + ((v1 - v0) * (h - h0)) / (h1 - h0);
  }
  return 0.25;
}

type P2 = { x: number; z: number };
function pointGap(p: P2, a: P2, b: P2): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const t = Math.max(
    0,
    Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz || 1)),
  );
  return Math.hypot(p.x - a.x - dx * t, p.z - a.z - dz * t);
}

function segmentGap(p: P2, q: P2, a: P2, b: P2): number {
  const side = (o: P2, u: P2, v: P2): number =>
    (u.x - o.x) * (v.z - o.z) - (u.z - o.z) * (v.x - o.x);
  if (side(p, q, a) * side(p, q, b) < 0 && side(a, b, p) * side(a, b, q) < 0) return 0;
  return Math.min(pointGap(p, a, b), pointGap(q, a, b), pointGap(a, p, q), pointGap(b, p, q));
}

function crossT(r: Road, o: Road): number | null {
  const rx = r.b.x - r.a.x;
  const rz = r.b.z - r.a.z;
  const sx = o.b.x - o.a.x;
  const sz = o.b.z - o.a.z;
  const den = rx * sz - rz * sx;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((o.a.x - r.a.x) * sz - (o.a.z - r.a.z) * sx) / den;
  const u = ((o.a.x - r.a.x) * rz - (o.a.z - r.a.z) * rx) / den;
  if (t < -0.02 || t > 1.02 || u < -0.02 || u > 1.02) return null;
  return t;
}

export function planWalkers(L: Pick<Layout, 'roads'>, seed = 0x9ed): Walker[] {
  const rng = createRng(seed);
  const all = L.roads.filter((r) => r.kind !== 'stair');
  const roads = all.filter((r) => r.kind === 'arterial' || r.kind === 'street');
  const grid = new GridHash();
  all.forEach((r, id) => grid.insert(id, segmentBounds(r.a, r.b, r.width / 2 + 2)));
  const clear = (w: Walker): boolean => {
    const p = { x: w.a[0], z: w.a[2] };
    const q = w.kind === WAIT ? p : { x: w.b[0], z: w.b[2] };
    for (const id of grid.query(segmentBounds(p, q, 0.5))) {
      const r = all[id];
      if (r && segmentGap(p, q, r.a, r.b) < r.width / 2 + 0.3) return false;
    }
    return true;
  };
  const out: Walker[] = [];
  const look = (): Pick<Walker, 'act' | 'color' | 'umbrella'> => ({
    act: rng.next(),
    color: rng.pick(CLOTHES),
    umbrella: rng.pick(UMBRELLAS),
  });
  for (const r of roads) {
    const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
    if (len < 12) continue;
    const district = districtAt((r.a.x + r.b.x) / 2, (r.a.z + r.b.z) / 2);
    const w = WEIGHT[district] ?? 0.15;
    const walk = SIDEWALK[district] ?? 2;
    const dx = (r.b.x - r.a.x) / len;
    const dz = (r.b.z - r.a.z) / len;
    const px = -dz;
    const pz = dx;
    const hw = r.width / 2;
    const P = (s: number, l: number): [number, number, number] => {
      const x = r.a.x + dx * s + px * l;
      const z = r.a.z + dz * s + pz * l;
      return [x, terrainHeight(x, z) + SIDEWALK_H, z];
    };
    const cuts: [number, number][] = [];
    for (const id of grid.query(segmentBounds(r.a, r.b, 2))) {
      const o = all[id];
      if (!o || o === r) continue;
      const t = crossT(r, o);
      if (t === null) continue;
      const h = crossingHalf(r, o);
      cuts.push([t * len - h, t * len + h]);
    }
    cuts.sort((p, q) => p[0] - q[0]);
    const free: [number, number][] = [];
    let cur = 0;
    for (const [a, b] of cuts) {
      if (a > cur) free.push([cur, a]);
      cur = Math.max(cur, b);
    }
    if (cur < len) free.push([cur, len]);
    for (const [f0, f1] of free) {
      const span = f1 - f0;
      if (span < 10) continue;
      for (const side of [-1, 1]) {
        const n = Math.floor((span / 12) * w * rng.range(0.6, 1.2));
        for (let k = 0; k < n; k++) {
          const lane = side * (hw + Math.min(walk, 4) * rng.range(0.3, 0.75) + 0.2);
          out.push({
            kind: WALK,
            a: P(f0 + 1.5, lane),
            b: P(f1 - 1.5, lane),
            speed: rng.range(1.0, 1.6),
            phase: rng.next(),
            delay: 0,
            road: -1,
            s: 0,
            ...look(),
          });
        }
      }
      for (const [edge, dir] of [
        [f0, 1],
        [f1, -1],
      ] as const) {
        if (edge <= 0.01 || edge >= len - 0.01 || w < 0.45) continue;
        const n = Math.round(rng.range(2, 5) * w);
        for (let k = 0; k < n; k++) {
          const s = edge + dir * rng.range(1.2, 3.0);
          const start = rng.chance(0.5) ? -1 : 1;
          out.push({
            kind: WAIT,
            a: P(s, start * (hw + rng.range(0.6, 1.6))),
            b: P(s + rng.range(-0.6, 0.6), -start * (hw + rng.range(0.6, 1.6))),
            speed: rng.range(1.1, 1.5),
            phase: 0,
            delay: rng.range(0, 6.28),
            road: r.id,
            s,
            ...look(),
          });
        }
      }
    }
  }
  return out.filter(clear); // 골목·T자 끝처럼 구간을 끊지 못한 곳에서 차로에 걸치는 보행자를 뺀다
}

export const CROSS_MAX_MS = 2.0; // m/s, 빈틈이 짧으면 이 속도까지 서둘러 건넌다

export interface CrossPlan {
  period: number; // s, 0이면 건너지 않고 서 있기만 한다
  t0: number; // s, uTime 기준 창이 열리는 때
  start: number; // s, 창이 열리고 출발까지. start + 건너는 시간 <= 창 길이
  speed: number; // m/s
}

// 주기마다 한 번, 창 안에서만 건너고 다음 주기에 되돌아온다. rnd는 0..1
export function crossingPlan(w: Walker, win: CrossingWindow, rnd: number): CrossPlan {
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
export function crossingAt(w: Walker, plan: CrossPlan, t: number): number {
  if (plan.period <= 0) return 0;
  const walk = Math.hypot(w.b[0] - w.a[0], w.b[2] - w.a[2]) / plan.speed;
  const x = t - plan.t0;
  const k = Math.floor(x / plan.period);
  const q = Math.min(Math.max((x - k * plan.period - plan.start) / walk, 0), 1);
  return k % 2 === 0 ? q : 1 - q;
}

// 카메라가 칸을 옮길 때만 가까운 순서로 다시 고른다. 프레임마다 돌리지 않는다
export class WalkerIndex {
  private grid = new GridHash(48);
  constructor(readonly walkers: readonly Walker[]) {
    walkers.forEach((w, i) => {
      const x = (w.a[0] + w.b[0]) / 2;
      const z = (w.a[2] + w.b[2]) / 2;
      const r = Math.hypot(w.b[0] - w.a[0], w.b[2] - w.a[2]) / 2;
      this.grid.insert(i, { minX: x - r, minZ: z - r, maxX: x + r, maxZ: z + r });
    });
  }

  near(x: number, z: number, radius: number, max: number): number[] {
    const hits = this.grid.query({
      minX: x - radius,
      minZ: z - radius,
      maxX: x + radius,
      maxZ: z + radius,
    });
    const d = new Map<number, number>();
    for (const i of hits) {
      const w = this.walkers[i];
      if (!w) continue;
      const mx = (w.a[0] + w.b[0]) / 2;
      const mz = (w.a[2] + w.b[2]) / 2;
      const dist = Math.hypot(mx - x, mz - z) - Math.hypot(w.b[0] - w.a[0], w.b[2] - w.a[2]) / 2;
      if (dist <= radius) d.set(i, dist);
    }
    return [...d.keys()].sort((p, q) => (d.get(p) ?? 0) - (d.get(q) ?? 0) || p - q).slice(0, max);
  }
}
