import { LAYOUT, MOUNTAIN_RANGES, terrainHeight } from '../city/layout';
import { groundAxes, groundVertex } from './shape';

// ground.ts가 짜는 지면 메시의 높이를 그 삼각형 그대로 다시 구한다. 지면은 지형을 성긴 칸의 직선으로 이어
// 오목한 곳에서 지형보다 높으므로, 지형을 촘촘히 따르는 도로가 이 높이 아래로 내려가면 지면에 묻힌다.
// 호수 둘레 분할과 수관(forest.ts, 도로 둘레에서는 0)은 따지지 않는다.

export const MOUNTAIN_CELL = 8; // 산지 셀 최대 변 길이(m)
const MOUNTAIN_RISE = 2; // 이만큼(m) 솟은 셀만 나눈다

export function raisedPoint(x: number, z: number): boolean {
  for (const r of MOUNTAIN_RANGES) {
    if (x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1)
      return terrainHeight(x, z) > MOUNTAIN_RISE;
  }
  return false;
}

export function cellRaised(x0: number, x1: number, z0: number, z1: number): boolean {
  for (const fx of [0, 0.5, 1]) {
    for (const fz of [0, 0.5, 1]) {
      if (raisedPoint(x0 + (x1 - x0) * fx, z0 + (z1 - z0) * fz)) return true;
    }
  }
  return false;
}

let axesCache: { layout: typeof LAYOUT; xs: number[]; zs: number[] } | null = null;

function axes(): { xs: number[]; zs: number[] } {
  if (axesCache?.layout !== LAYOUT) axesCache = { layout: LAYOUT, ...groundAxes() };
  return axesCache;
}

function cellIndex(a: readonly number[], v: number): number {
  let lo = 0;
  let hi = a.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((a[mid] ?? 0) <= v) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

// 셀 (a, b, d, e) = (i,j) (i+1,j) (i,j+1) (i+1,j+1)을 삼각형 (a, d, b), (b, d, e)로 나눈다(ground.ts quad)
function tri(ya: number, yb: number, yd: number, ye: number, u: number, v: number): number {
  return u + v <= 1
    ? ya + (yb - ya) * u + (yd - ya) * v
    : ye + (yd - ye) * (1 - u) + (yb - ye) * (1 - v);
}

export function groundMeshHeight(x: number, z: number): number {
  const { xs, zs } = axes();
  const i = cellIndex(xs, x);
  const j = cellIndex(zs, z);
  const x0 = xs[i] ?? 0;
  const x1 = xs[i + 1] ?? x0;
  const z0 = zs[j] ?? 0;
  const z1 = zs[j + 1] ?? z0;
  const y = (px: number, pz: number): number => groundVertex(px, pz).y;
  const u = x1 > x0 ? (x - x0) / (x1 - x0) : 0;
  const v = z1 > z0 ? (z - z0) / (z1 - z0) : 0;
  if (!cellRaised(x0, x1, z0, z1)) return tri(y(x0, z0), y(x1, z0), y(x0, z1), y(x1, z1), u, v);
  const sx = Math.ceil((x1 - x0) / MOUNTAIN_CELL - 1e-6);
  const sz = Math.ceil((z1 - z0) / MOUNTAIN_CELL - 1e-6);
  const split = (di: number, dj: number): boolean => {
    const a0 = xs[i + di];
    const a1 = xs[i + di + 1];
    const b0 = zs[j + dj];
    const b1 = zs[j + dj + 1];
    if (a0 === undefined || a1 === undefined || b0 === undefined || b1 === undefined) return false;
    return cellRaised(a0, a1, b0, b1);
  };
  // 나누지 않은 이웃과 맞닿은 변의 정점은 두 모서리를 잇는 직선 위에 있다(ground.ts fineVertex)
  const sub = (a: number, b: number): number => {
    const px = x0 + ((x1 - x0) * a) / sx;
    const pz = z0 + ((z1 - z0) * b) / sz;
    if ((a === 0 || a === sx) && (b === 0 || b === sz)) return y(px, pz);
    if (a === 0 && !split(-1, 0)) return y(x0, z0) + (y(x0, z1) - y(x0, z0)) * (b / sz);
    if (a === sx && !split(1, 0)) return y(x1, z0) + (y(x1, z1) - y(x1, z0)) * (b / sz);
    if (b === 0 && !split(0, -1)) return y(x0, z0) + (y(x1, z0) - y(x0, z0)) * (a / sx);
    if (b === sz && !split(0, 1)) return y(x0, z1) + (y(x1, z1) - y(x0, z1)) * (a / sx);
    return y(px, pz);
  };
  const fu = u * sx;
  const fv = v * sz;
  const a = Math.min(sx - 1, Math.floor(fu));
  const b = Math.min(sz - 1, Math.floor(fv));
  return tri(sub(a, b), sub(a + 1, b), sub(a, b + 1), sub(a + 1, b + 1), fu - a, fv - b);
}
