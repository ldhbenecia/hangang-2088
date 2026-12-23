import { pathLoop, pathPoint, type Path, type Vehicle } from './lanes';

export const NEAR_R = 90; // m, 이 안의 차만 새 모델과 라이트 바로 그린다
export const LOD_BAND = 10; // m, NEAR_R 앞뒤로 두 단계가 디더로 섞이는 반폭
export const NEAR_MARGIN = 30; // m, 목록을 고르는 사이 차와 카메라가 움직이는 여유
export const NEAR_MAX = 240;

const mod = (x: number, m: number): number => x - m * Math.floor(x / m);

// 셰이더 schedU와 같은 계산: 경로 위 비율, 0..1 밖은 숨은 구간
export function schedU(
  sched: Float32Array,
  s: NonNullable<Vehicle['sched']>,
  time: number,
): number {
  const at = (k: number, c: number): number => sched[k * 4 + c] ?? 0; // 폭 SCHED_W 행 우선이라 텍셀 k는 그대로 k번째
  const P = at(s.base, 0);
  const tau = mod(time - s.phase, P);
  let lo = 0;
  let hi = Math.round(at(s.base, 2)) - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (at(s.base + 1 + mid, 0) <= tau) lo = mid;
    else hi = mid - 1;
  }
  const k = s.base + 1 + lo;
  const dt = tau - at(k, 0);
  return (
    mod(at(k, 1) + (at(k, 2) + 0.5 * at(k, 3) * dt) * dt - s.back, at(s.base, 1)) - at(s.base, 3)
  );
}

// 셰이더 vehicleFrame과 같은 식(차선 옆 밀림은 여유로 덮는다). 숨은 차는 null
export function carPosition(
  v: Vehicle,
  p: Path,
  time: number,
  sched?: Float32Array,
): { x: number; y: number; z: number } | null {
  let u: number;
  if (v.sched && sched) {
    u = schedU(sched, v.sched, time);
    if (u < 0 || u > 1) return null;
  } else {
    const t = v.u0 + v.speed * time;
    u = (t - Math.floor(t)) * pathLoop(p);
  }
  const q = pathPoint(p, v.dir > 0 ? u : 1 - u);
  return { x: q.x, y: q.y + v.lift, z: q.z };
}

interface Box {
  x0: number;
  y0: number;
  z0: number;
  x1: number;
  y1: number;
  z1: number;
}

const boxes = new WeakMap<Path, Box>();

function boxOf(p: Path): Box {
  const hit = boxes.get(p);
  if (hit) return hit;
  const b: Box = {
    x0: Infinity,
    y0: Infinity,
    z0: Infinity,
    x1: -Infinity,
    y1: -Infinity,
    z1: -Infinity,
  };
  for (const q of p.points) {
    b.x0 = Math.min(b.x0, q.x);
    b.y0 = Math.min(b.y0, q.y);
    b.z0 = Math.min(b.z0, q.z);
    b.x1 = Math.max(b.x1, q.x);
    b.y1 = Math.max(b.y1, q.y);
    b.z1 = Math.max(b.z1, q.z);
  }
  boxes.set(p, b);
  return b;
}

const outside = (v: number, lo: number, hi: number): number =>
  v < lo ? lo - v : v > hi ? v - hi : 0;

// list 앞 limit대 가운데 카메라에서 r 안인 차의 번호, 가까운 순으로 max대까지
export function nearCars(
  list: readonly Vehicle[],
  paths: readonly Path[],
  time: number,
  cam: { x: number; y: number; z: number },
  r: number,
  limit: number,
  max: number,
  sched?: Float32Array,
): number[] {
  const hits: { i: number; d: number }[] = [];
  const r2 = r * r;
  const n = Math.min(limit, list.length);
  for (let i = 0; i < n; i++) {
    const v = list[i] as Vehicle;
    const p = paths[v.path];
    if (!p) continue;
    const b = boxOf(p); // 경로 전체가 먼 차는 위치를 풀지 않는다: 도시의 차 대부분이다
    const bx = outside(cam.x, b.x0, b.x1);
    const by = outside(cam.y - v.lift, b.y0, b.y1);
    const bz = outside(cam.z, b.z0, b.z1);
    if (bx * bx + by * by + bz * bz > r2 + 1) continue; // 1: 반올림 여유
    const q = carPosition(v, p, time, sched);
    if (!q) continue;
    const d = (q.x - cam.x) ** 2 + (q.y - cam.y) ** 2 + (q.z - cam.z) ** 2;
    if (d < r2) hits.push({ i, d });
  }
  if (hits.length > max) hits.sort((a, b) => a.d - b.d).length = max;
  return hits.map((h) => h.i).sort((a, b) => a - b);
}
