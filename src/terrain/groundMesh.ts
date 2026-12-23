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

interface Cell {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  sx: number; // 나눈 칸 수. 나누지 않은 셀은 1
  sz: number;
  y: Float64Array; // (sx + 1) × (sz + 1) 정점 높이. 아직 재지 않은 곳은 NaN
}

interface Grid {
  layout: typeof LAYOUT;
  xs: number[];
  zs: number[];
  raised: Map<number, boolean>;
  cells: Map<number, Cell>;
}

let gridCache: Grid | null = null; // 도로 하나가 같은 셀의 높이를 수백 번 묻는다

function grid(): Grid {
  if (gridCache?.layout !== LAYOUT)
    gridCache = { layout: LAYOUT, ...groundAxes(), raised: new Map(), cells: new Map() };
  return gridCache;
}

function split(g: Grid, i: number, j: number): boolean {
  const { xs, zs } = g;
  const x0 = xs[i];
  const x1 = xs[i + 1];
  const z0 = zs[j];
  const z1 = zs[j + 1];
  if (x0 === undefined || x1 === undefined || z0 === undefined || z1 === undefined) return false;
  const key = i * zs.length + j;
  let v = g.raised.get(key);
  if (v === undefined) g.raised.set(key, (v = cellRaised(x0, x1, z0, z1)));
  return v;
}

function cellAt(g: Grid, i: number, j: number): Cell {
  const key = i * g.zs.length + j;
  let c = g.cells.get(key);
  if (!c) {
    const x0 = g.xs[i] ?? 0;
    const x1 = g.xs[i + 1] ?? x0;
    const z0 = g.zs[j] ?? 0;
    const z1 = g.zs[j + 1] ?? z0;
    const fine = split(g, i, j);
    const sx = fine ? Math.ceil((x1 - x0) / MOUNTAIN_CELL - 1e-6) : 1;
    const sz = fine ? Math.ceil((z1 - z0) / MOUNTAIN_CELL - 1e-6) : 1;
    c = { x0, x1, z0, z1, sx, sz, y: new Float64Array((sx + 1) * (sz + 1)).fill(NaN) };
    g.cells.set(key, c);
  }
  return c;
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

// 나누지 않은 이웃과 맞닿은 변의 정점은 두 모서리를 잇는 직선 위에 있다(ground.ts fineVertex)
function vertexHeight(g: Grid, i: number, j: number, c: Cell, a: number, b: number): number {
  const { x0, x1, z0, z1, sx, sz } = c;
  const y = (px: number, pz: number): number => groundVertex(px, pz).y;
  const px = a === sx ? x1 : x0 + ((x1 - x0) * a) / sx;
  const pz = b === sz ? z1 : z0 + ((z1 - z0) * b) / sz;
  if ((a === 0 || a === sx) && (b === 0 || b === sz)) return y(px, pz);
  if (a === 0 && !split(g, i - 1, j)) return y(x0, z0) + (y(x0, z1) - y(x0, z0)) * (b / sz);
  if (a === sx && !split(g, i + 1, j)) return y(x1, z0) + (y(x1, z1) - y(x1, z0)) * (b / sz);
  if (b === 0 && !split(g, i, j - 1)) return y(x0, z0) + (y(x1, z0) - y(x0, z0)) * (a / sx);
  if (b === sz && !split(g, i, j + 1)) return y(x0, z1) + (y(x1, z1) - y(x0, z1)) * (a / sx);
  return y(px, pz);
}

export function groundMeshHeight(x: number, z: number): number {
  const g = grid();
  const i = cellIndex(g.xs, x);
  const j = cellIndex(g.zs, z);
  const c = cellAt(g, i, j);
  const { x0, x1, z0, z1, sx, sz } = c;
  const fu = (x1 > x0 ? (x - x0) / (x1 - x0) : 0) * sx;
  const fv = (z1 > z0 ? (z - z0) / (z1 - z0) : 0) * sz;
  const a = Math.max(0, Math.min(sx - 1, Math.floor(fu)));
  const b = Math.max(0, Math.min(sz - 1, Math.floor(fv)));
  const at = (p: number, q: number): number => {
    const k = q * (sx + 1) + p;
    let v = c.y[k] as number;
    if (Number.isNaN(v)) c.y[k] = v = vertexHeight(g, i, j, c, p, q);
    return v;
  };
  return tri(at(a, b), at(a + 1, b), at(a, b + 1), at(a + 1, b + 1), fu - a, fv - b);
}
