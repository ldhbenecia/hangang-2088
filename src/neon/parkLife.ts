import { createRng } from '../core/random';
import { surfaceHeight, type Layout } from '../city/layout';
import { parkBenches } from '../buildings/riverPlan';
import { onGreen, planRiverPark, type ParkItem } from '../infra/riverPark';
import type { Loop, V3 } from './sidewalks';

export const JOG_MS = 2.8; // m/s
export const RIDE_MS = 4.2; // m/s, 자전거와 킥보드가 같은 속도라 서로 뚫지 않는다
export const FLOOR_SIT = 0.8; // m, 돗자리에 앉으면 엉덩이를 내리는 높이
const BENCH_SIT = 0.365; // m, riverPlan.ts 벤치 윗면 0.465
const CHORD_MAX = 160; // m, 더 길면 먼 사람까지 가까운 줄로 세어 상한을 먹는다
const CHORD_MIN = 32;
const SEAT_GAP = 0.62; // m, 앉은 몸 사이
const JOG_LANE = [0.5, 0.5] as const; // m, 산책로 중심에서 물 쪽으로 첫 차선과 두 차선 사이. 제방 쪽은 배달 로봇이 쓴다
const RIDE_LANE = 0.8; // m, 자전거 도로 중심에서 양쪽
const DOCK = 5.5; // m, 매점 중심에서 강 방향
const LAND_R = 3; // m, 드론이 내려앉는 빈 잔디

export interface ParkSeat {
  p: V3;
  yaw: number;
  sit: number;
}
export interface ParkTrack {
  loop: Loop;
  speed: number;
  phases: number[];
}
export interface ParkRide extends ParkTrack {
  kick: boolean[]; // phases마다 킥보드인지
}
export interface ParkLife {
  seats: ParkSeat[];
  walks: ParkTrack[];
  rides: ParkRide[];
  waiting: { p: V3; yaw: number }[]; // 매점 옆에서 기다리는 배달 로봇
  errands: { a: V3; b: V3 }[]; // 산책로 물 쪽 잔디와 돗자리를 오가는 배달 로봇
  pads: V3[]; // 배송 드론이 내려앉는 자리
}

const flat = (a: V3, b: V3): number => Math.hypot(a[0] - b[0], a[2] - b[2]);

export interface Chord {
  a: V3;
  b: V3;
  bow: number; // m, 가운데가 a→b의 왼쪽 법선(-uz, ux)으로 휜 만큼
}

// 굽은 길을 활 모양 토막으로 자른다. 토막에서 길 중심선까지 off m를 넘지 않는다
export function chords(pts: readonly V3[], off: number): Chord[] {
  const out: Chord[] = [];
  const fit = (i: number, j: number): number | null => {
    if (j >= pts.length) return null;
    const [a, b] = [pts[i] as V3, pts[j] as V3];
    const l = flat(a, b);
    if (l > CHORD_MAX || l < 1e-3) return null;
    const [ux, uz] = [(b[0] - a[0]) / l, (b[2] - a[2]) / l];
    const rows: [number, number][] = []; // 활 모양의 계수와 벗어난 거리
    let run = 0;
    for (let k = i; k < j; k++) {
      const [p, q] = [pts[k] as V3, pts[k + 1] as V3];
      run += flat(p, q);
      const [x, z] = [p[0] - a[0], p[2] - a[2]];
      const t = (x * ux + z * uz) / l;
      rows.push([4 * t * (1 - t), -x * uz + z * ux]);
    }
    if (run > l * 1.05) return null; // 되접힌 길은 자른다
    const den = rows.reduce((m, [k]) => m + k * k, 0);
    const bow = den > 0 ? rows.reduce((m, [k, d]) => m + k * d, 0) / den : 0;
    return rows.every(([k, d]) => Math.abs(d - k * bow) <= off) ? bow : null;
  };
  for (let i = 0; i + 1 < pts.length;) {
    let j = i + 1;
    let bow = 0;
    for (let next = fit(i, j + 1); next !== null; next = fit(i, j + 1)) {
      bow = next;
      j++;
    }
    const [a, b] = [pts[i] as V3, pts[j] as V3];
    if (flat(a, b) >= CHORD_MIN) out.push({ a, b, bow });
    i = j;
  }
  return out;
}

// 두 차선 고리. first는 첫 차선이 중심에서 물 쪽으로 떨어진 거리, 두 번째는 거기서 shift만큼 더 물 쪽
function lane({ a, b, bow }: Chord, out: V3, first: number, shift: number): Loop {
  const l = flat(a, b) || 1;
  const [ux, uz] = [(b[0] - a[0]) / l, (b[2] - a[2]) / l];
  const side = -uz * out[0] + ux * out[2] >= 0 ? 1 : -1;
  const [nx, nz] = [-uz * side, ux * side];
  const trim = shift / 2 + 0.5; // 돌아서는 반원이 토막 끝을 넘지 않게
  const at = (p: V3, k: number): V3 => [
    p[0] + nx * first + ux * k,
    p[1],
    p[2] + nz * first + uz * k,
  ];
  return { a: at(a, trim), b: at(b, -trim), side, shift, bow };
}

export function planParkLife(L: Layout, seed = 0x9a7c): ParkLife {
  const rng = createRng(seed);
  const plan = planRiverPark(L);
  const life: ParkLife = { seats: [], walks: [], rides: [], waiting: [], errands: [], pads: [] };
  const { seats } = life;
  const tents = plan.items.filter((i) => i.kind === 'tent');
  const mats = plan.items.filter((i) => i.kind === 'mat');
  const solid = plan.items.filter((i) => i.kind !== 'mat' && i.kind !== 'tent');
  const spot = (i: ParkItem, a: number, d: number): V3 => [
    i.p[0] + i.along[0] * a + i.out[0] * d,
    i.p[1],
    i.p[2] + i.along[2] * a + i.out[2] * d,
  ];
  const inTent = (p: V3, r: number): boolean =>
    tents.some((t) => {
      const [x, z] = [p[0] - t.p[0], p[2] - t.p[2]];
      const h = t.size / 2 + r;
      return (
        Math.abs(x * t.along[0] + z * t.along[2]) < h && Math.abs(x * t.out[0] + z * t.out[2]) < h
      );
    });
  const dry = (p: V3): boolean => Math.abs(surfaceHeight(p[0], p[2]) - p[1]) < 0.05;
  const roomy = (p: V3): boolean =>
    dry(p) &&
    !inTent(p, 0.25) &&
    seats.every((s) => flat(s.p, p) > SEAT_GAP) &&
    solid.every((i) => flat(i.p, p) > 1);

  for (const m of mats) {
    const h = m.size / 2 - 0.3;
    const want = rng.int(2, 4);
    const turn = rng.range(0, Math.PI * 2);
    for (let k = 0; k < want; k++) {
      const q = turn + (k / want) * Math.PI * 2;
      const [ka, kd] = [Math.cos(q) * h, Math.sin(q) * h * 0.75];
      const p = spot(m, ka, kd);
      if (!roomy(p)) continue;
      const c = rng.chance(0.6) ? m.p : spot(m, ka, kd + 5); // 서로 마주 보거나 강을 본다
      seats.push({ p, yaw: Math.atan2(c[0] - p[0], c[2] - p[2]), sit: FLOOR_SIT });
    }
  }
  for (const t of tents) {
    const p = spot(t, rng.range(-0.3, 0.3), t.size / 2 + 0.6);
    if (rng.chance(0.7) && roomy(p))
      seats.push({ p, yaw: Math.atan2(t.out[0], t.out[2]), sit: FLOOR_SIT });
  }
  for (const b of parkBenches(L)) {
    const both = rng.chance(0.35);
    if (!both && !rng.chance(0.5)) continue;
    const first = rng.chance(0.5) ? 1 : -1;
    for (const k of both ? [first, -first] : [first]) {
      const x = k * b.half * 0.5;
      seats.push({
        p: [b.x + Math.cos(b.yaw) * x, b.y, b.z - Math.sin(b.yaw) * x],
        yaw: b.yaw + Math.PI,
        sit: BENCH_SIT,
      });
    }
  }

  const out = (p: V3): V3 => {
    let best = plan.items[0];
    for (const i of plan.items) if (!best || flat(i.p, p) < flat(best.p, p)) best = i;
    return best?.out ?? [0, 0, 1];
  };
  const spread = (loop: Loop, gap: number): number[] => {
    const total = 2 * flat(loop.a, loop.b) + 2 * loop.shift;
    const n = Math.max(1, Math.round(total / (gap * rng.range(0.8, 1.25))));
    const from = rng.next();
    return Array.from({ length: n }, (_, i) => (from + (i + rng.range(0, 0.6)) / n) % 1);
  };
  let turnBy = 0;
  for (const path of plan.paths) {
    if (path.kind === 'walk') {
      for (const c of chords(path.pts, 0.2)) {
        const loop = lane(c, out(c.a), JOG_LANE[0], JOG_LANE[1]);
        const jog = turnBy++ % 2 === 0;
        life.walks.push({
          loop,
          speed: jog ? JOG_MS * rng.range(0.9, 1.1) : rng.range(1.05, 1.35),
          phases: spread(loop, jog ? 42 : 24),
        });
      }
    } else {
      for (const c of chords(path.pts, 0.4)) {
        const loop = lane(c, out(c.a), -RIDE_LANE, RIDE_LANE * 2);
        const phases = spread(loop, 34);
        life.rides.push({
          loop,
          speed: RIDE_MS,
          phases,
          kick: phases.map(() => rng.chance(0.3)),
        });
      }
    }
  }

  for (const k of plan.items.filter((i) => i.kind === 'kiosk')) {
    for (const s of [-1, 1]) {
      for (let n = 0; n < 2; n++) {
        const p = spot(k, s * (DOCK + n * 1.1), 1);
        if (!dry(p) || solid.some((i) => i !== k && flat(i.p, p) < 3)) continue;
        life.waiting.push({ p, yaw: Math.atan2(k.out[0], k.out[2]) });
      }
    }
  }

  // 선분 a-b가 돗자리, 텐트, 앉은 사람을 지나지 않는지
  const open = (a: V3, b: V3, own: ParkItem): boolean => {
    const n = Math.ceil(flat(a, b) / 0.4);
    for (let i = 0; i <= n; i++) {
      const p: V3 = [a[0] + ((b[0] - a[0]) * i) / n, a[1], a[2] + ((b[2] - a[2]) * i) / n];
      if (inTent(p, 0.5) || seats.some((s) => flat(s.p, p) < 0.8)) return false;
      if (mats.some((m) => m !== own && flat(m.p, p) < m.size / 2 + 0.4)) return false;
      if (solid.some((s) => flat(s.p, p) < 1.2)) return false;
      if (onGreen(plan.greens, p, 0.4)) return false;
      if (life.errands.some((e) => flat(e.a, p) < 1.5 || flat(e.b, p) < 1.5)) return false;
    }
    return true;
  };
  const walkPts = plan.paths
    .filter((p) => p.kind === 'walk')
    .flatMap((p) => p.pts.map((q) => ({ q, o: out(q) })));
  const offWalk = (p: V3): number => {
    let d = Infinity;
    for (const { q, o } of walkPts)
      if (flat(p, q) < 8) d = Math.min(d, Math.abs((p[0] - q[0]) * o[0] + (p[2] - q[2]) * o[2]));
    return d;
  };
  for (const m of mats) {
    if (!rng.chance(0.3)) continue;
    const s = rng.chance(0.5) ? 1 : -1;
    const b = spot(m, s * (m.size / 2 + 0.7), 0);
    const a = spot(m, s * (m.size / 2 + 0.7 + rng.range(10, 16)), 0); // 산책로와 나란히 움직여 뛰는 사람을 가로막지 않는다
    if (!dry(a) || !dry(b) || offWalk(a) < 2.2 || offWalk(b) < 2.2 || !open(a, b, m)) continue;
    life.errands.push({ a, b });
  }
  for (const m of mats) {
    if (!rng.chance(0.25)) continue;
    const p = spot(m, (rng.chance(0.5) ? 1 : -1) * rng.range(6, 12), rng.range(-1, 1));
    if (!dry(p) || offWalk(p) < LAND_R + 1.5 || inTent(p, LAND_R)) continue;
    if (mats.some((q) => flat(q.p, p) < q.size / 2 + LAND_R - 0.8)) continue;
    if (solid.some((q) => flat(q.p, p) < LAND_R + 1)) continue;
    if (onGreen(plan.greens, p, LAND_R)) continue;
    if (life.pads.some((q) => flat(q, p) < 12)) continue;
    if (life.errands.some((e) => [e.a, e.b].some((q) => flat(q, p) < LAND_R))) continue;
    life.pads.push(p);
  }
  return life;
}
