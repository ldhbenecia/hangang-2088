import { Earcut } from 'three/src/extras/Earcut.js';

// 고리는 [x, z, x, z, …], 닫는 점 없음
export type Ring = ArrayLike<number>;

export function triangulate(rings: readonly Ring[]): { pts: number[]; index: number[] } {
  const pts: number[] = [];
  const holes: number[] = [];
  rings.forEach((r, i) => {
    if (i > 0) holes.push(pts.length / 2);
    for (let k = 0; k < r.length; k++) pts.push(r[k] ?? 0);
  });
  return { pts, index: Earcut.triangulate(pts, holes, 2) };
}

export function pointInRings(rings: readonly Ring[], x: number, z: number): boolean {
  let inside = false;
  for (const r of rings) {
    const n = r.length;
    for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
      const xi = r[i] ?? 0;
      const zi = r[i + 1] ?? 0;
      const xj = r[j] ?? 0;
      const zj = r[j + 1] ?? 0;
      if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
    }
  }
  return inside;
}

// 가장 가까운 변 위의 점
export function nearestEdge(
  rings: readonly Ring[],
  x: number,
  z: number,
): { x: number; z: number; dist: number } {
  const best = { x, z, dist: Infinity };
  for (const r of rings) {
    const n = r.length;
    for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
      const ax = r[j] ?? 0;
      const az = r[j + 1] ?? 0;
      const dx = (r[i] ?? 0) - ax;
      const dz = (r[i + 1] ?? 0) - az;
      const len2 = dx * dx + dz * dz;
      const t = len2 > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / len2)) : 0;
      const px = ax + dx * t;
      const pz = az + dz * t;
      const d = Math.hypot(x - px, z - pz);
      if (d < best.dist) {
        best.x = px;
        best.z = pz;
        best.dist = d;
      }
    }
  }
  return best;
}

// 원을 다각형 밖으로 민 자리. 겹치지 않으면 null
export function pushOut(
  rings: readonly Ring[],
  x: number,
  z: number,
  r: number,
): { x: number; z: number; by: number } | null {
  const inside = pointInRings(rings, x, z);
  const e = nearestEdge(rings, x, z);
  if (!inside && e.dist >= r) return null;
  let nx = x - e.x;
  let nz = z - e.z;
  const len = Math.hypot(nx, nz);
  if (len < 1e-6) return null; // 변 위에 정확히 놓인 점은 방향이 없다. 다음 프레임에 풀린다
  const s = (inside ? -1 : 1) / len;
  nx *= s;
  nz *= s;
  const out = r + 1e-3;
  return { x: e.x + nx * out, z: e.z + nz * out, by: inside ? r + e.dist : r - e.dist };
}

// 볼록 다각형 [x, z, …]을 a·x + b·z ≤ c 쪽만 남긴다
export function clipHalf(poly: readonly number[], a: number, b: number, c: number): number[] {
  const out: number[] = [];
  const n = poly.length;
  for (let i = 0; i < n; i += 2) {
    const x = poly[i] ?? 0;
    const z = poly[i + 1] ?? 0;
    const nx = poly[(i + 2) % n] ?? 0;
    const nz = poly[(i + 3) % n] ?? 0;
    const d = a * x + b * z - c;
    const e = a * nx + b * nz - c;
    if (d <= 0) out.push(x, z);
    if ((d < 0 && e > 0) || (d > 0 && e < 0)) {
      const t = d / (d - e);
      out.push(x + (nx - x) * t, z + (nz - z) * t);
    }
  }
  return out;
}

// 볼록 다각형을 지형 삼각형(칸마다 북서-남동 대각선)의 경계로 자른다: 조각마다 지형과 같은 평면에 놓인다
export function splitOnGrid(
  poly: readonly number[],
  step: number,
  size: number,
  emit: (piece: number[]) => void,
): void {
  let minX = Infinity;
  let maxX = -Infinity;
  for (let i = 0; i < poly.length; i += 2) {
    minX = Math.min(minX, poly[i] ?? 0);
    maxX = Math.max(maxX, poly[i] ?? 0);
  }
  const last = Math.round(size / step) - 1;
  const cell = (v: number): number => Math.min(last, Math.max(0, Math.floor(v / step)));
  for (let ix = cell(minX); ix <= cell(maxX); ix++) {
    // 타일 밖으로 나간 부분은 가장자리 칸이 맡는다
    let col = ix === 0 ? [...poly] : clipHalf(poly, -1, 0, -ix * step);
    if (ix !== last) col = clipHalf(col, 1, 0, (ix + 1) * step);
    if (col.length < 6) continue;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 1; i < col.length; i += 2) {
      minZ = Math.min(minZ, col[i] ?? 0);
      maxZ = Math.max(maxZ, col[i] ?? 0);
    }
    for (let iz = cell(minZ); iz <= cell(maxZ); iz++) {
      let sq = iz === 0 ? col : clipHalf(col, 0, -1, -iz * step);
      if (iz !== last) sq = clipHalf(sq, 0, 1, (iz + 1) * step);
      if (sq.length < 6) continue;
      const k = (ix - iz) * step; // 대각선 x - z = k
      const upper = clipHalf(sq, -1, 1, -k);
      const lower = clipHalf(sq, 1, -1, k);
      if (upper.length >= 6) emit(upper);
      if (lower.length >= 6) emit(lower);
    }
  }
}
