import {
  EMBANK_SLOPE,
  RIVER,
  riverCenterDistance,
  surfaceHeight,
  type Layout,
} from '../city/layout';
import { planRiverPark, type ParkItem } from '../infra/riverPark';

// 한강공원 벤치와 제방 계단의 자리. neon(앉은 사람)도 읽으므로 형태(riverNear.ts)와 나눈다
const PARK = RIVER.parkY;
export const WALK_HALF = 1.1; // m, infra/riverPark.ts의 WALK_W 절반
const BENCH_EVERY = 5; // 산책로 점(8 m)
const STAIR_EVERY = 14;
const CLEAR: Record<ParkItem['kind'], number> = { lamp: 1.7, mat: 2.6, tent: 3, kiosk: 7, gym: 6 }; // m

export type At = { x: number; z: number };
export interface Turn {
  p: At;
  out: At; // 물 쪽 수평 단위 벡터
}

export interface ParkBench {
  x: number;
  y: number; // 둔치 바닥
  z: number;
  yaw: number; // 로컬 -z가 바라보는 쪽(물)
  seat: number; // m, 바닥에서 앉는 면까지
  half: number; // m, 로컬 x로 앉을 수 있는 폭의 절반
  bins: boolean;
}

export interface ParkStair {
  x: number; // 경사 아래 끝
  z: number;
  yaw: number; // 로컬 +z가 제방 위
  walk: number; // m, 산책로 제방 쪽 가장자리까지
}

export const facing = (o: At): number => Math.atan2(-o.x, -o.z); // 로컬 -z가 o를 보는 yaw

export function turns(pts: readonly (readonly [number, number, number])[]): Turn[] {
  const out: Turn[] = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const [a, b] = [pts[i], pts[i + 1]];
    if (!a || !b) continue;
    const l = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1;
    const n = { x: -(b[2] - a[2]) / l, z: (b[0] - a[0]) / l };
    const p = { x: a[0], z: a[2] };
    const near = (k: number): number => Math.abs(riverCenterDistance(p.x + n.x * k, p.z + n.z * k));
    const s = near(1) < near(-1) ? 1 : -1;
    out.push({ p, out: { x: n.x * s, z: n.z * s } });
  }
  return out;
}

const inland = ({ p, out: o }: Turn, d: number): At => ({ x: p.x - o.x * d, z: p.z - o.z * d });

function walkTurns(L: Layout, every: number, from: number): { t: Turn; i: number }[] {
  return planRiverPark(L)
    .paths.filter((p) => p.kind === 'walk')
    .flatMap((p) => turns(p.pts).map((t, i) => ({ t, i })))
    .filter(({ i }) => i % every === from);
}

const clearOf = (L: Layout, p: At, r: number): boolean =>
  planRiverPark(L).items.every((i) => Math.hypot(i.p[0] - p.x, i.p[2] - p.z) > CLEAR[i.kind] + r);

export function parkBenches(L: Layout): ParkBench[] {
  return walkTurns(L, BENCH_EVERY, 2).flatMap(({ t, i }) => {
    const at = inland(t, WALK_HALF + 0.9);
    if (!clearOf(L, at, 0.6)) return [];
    const bins = i % (2 * BENCH_EVERY) === 2;
    return { ...at, y: PARK, yaw: facing(t.out), seat: 0.465, half: 0.8, bins };
  });
}

export function parkStairs(L: Layout): ParkStair[] {
  const levee = planRiverPark(L).levees.flat();
  return walkTurns(L, STAIR_EVERY, 6).flatMap(({ t }) => {
    const h = (d: number): number => {
      const q = inland(t, d);
      return surfaceHeight(q.x, q.z);
    };
    let lo = WALK_HALF;
    let hi = 60;
    if (h(lo) > PARK + 0.02 || h(hi) < PARK + 0.02) return [];
    while (hi - lo > 0.05) {
      const mid = (lo + hi) / 2;
      if (h(mid) < PARK + 0.02) lo = mid;
      else hi = mid;
    }
    const top = inland(t, lo + EMBANK_SLOPE + 0.3);
    if (Math.abs(surfaceHeight(top.x, top.z)) > 0.1 || !clearOf(L, inland(t, lo), 1.5)) return [];
    if (!levee.some((q) => Math.hypot(q[0] - top.x, q[2] - top.z) < 6)) return [];
    return { ...inland(t, lo - 0.05), yaw: facing(t.out), walk: lo - 0.05 - WALK_HALF };
  });
}
