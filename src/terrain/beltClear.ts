import { LAYOUT, highwaySamples, terrainHeight } from '../city/layout';

// 지도 밖에도 도로와 건물이 있다(북쪽 z -1740까지, 남쪽 z 1500까지). 그린벨트 구릉은 그 둘레에서 0으로 내려와야
// 도로와 차, 건물 밑동을 덮지 않는다.
const CELL = 16; // m
const KEEP = 115; // m, 도로 가장자리와 건물 둘레에서 구릉이 0인 폭. 지도 밖 지면 격자 칸(최대 약 112 m)보다 넓어야 칸 보간이 도로를 덮지 않는다
const RAMP = 120; // m, 그 밖에서 구릉이 다 솟기까지

interface Grid {
  layout: typeof LAYOUT;
  x0: number;
  z0: number;
  nx: number;
  nz: number;
  d: Float32Array; // m, 가장 가까운 도로·건물까지
}

let cache: Grid | null = null;

function build(): Grid {
  const b = LAYOUT.bounds;
  const pad = KEEP + RAMP + CELL * 4;
  const x0 = b.minX - pad;
  const z0 = b.minZ - pad;
  const nx = Math.ceil((b.maxX + pad - x0) / CELL) + 1;
  const nz = Math.ceil((b.maxZ + pad - z0) / CELL) + 1;
  const d = new Float32Array(nx * nz).fill(1e9);
  const mark = (x: number, z: number, r: number): void => {
    const i0 = Math.max(0, Math.floor((x - r - x0) / CELL));
    const i1 = Math.min(nx - 1, Math.ceil((x + r - x0) / CELL));
    const j0 = Math.max(0, Math.floor((z - r - z0) / CELL));
    const j1 = Math.min(nz - 1, Math.ceil((z + r - z0) / CELL));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const k = j * nx + i;
        const e = Math.max(0, Math.hypot(x0 + i * CELL - x, z0 + j * CELL - z) - r);
        if (e < (d[k] ?? 1e9)) d[k] = e;
      }
    }
  };
  for (const r of LAYOUT.roads) {
    const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
    const n = Math.max(1, Math.ceil(len / 4));
    for (let s = 0; s <= n; s++) {
      mark(r.a.x + ((r.b.x - r.a.x) * s) / n, r.a.z + ((r.b.z - r.a.z) * s) / n, r.width / 2);
    }
  }
  for (const q of LAYOUT.buildings) mark(q.x, q.z, Math.hypot(q.w, q.d) / 2);
  for (const hw of LAYOUT.highways) {
    if (hw.kind !== 'elevated') continue;
    for (const p of highwaySamples(hw, 8))
      if (terrainHeight(p.x, p.z) < p.y + 10) mark(p.x, p.z, hw.width / 2 + 4); // 산속 터널 구간 위에는 나무를 둔다
  }
  // 두 번 훑는 거리 변환(칸 중심 사이 거리)
  const diag = CELL * Math.SQRT2;
  const relax = (k: number, n: number, w: number): void => {
    const v = (d[n] ?? 1e9) + w;
    if (v < (d[k] ?? 1e9)) d[k] = v;
  };
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      if (i > 0) relax(k, k - 1, CELL);
      if (j > 0) {
        relax(k, k - nx, CELL);
        if (i > 0) relax(k, k - nx - 1, diag);
        if (i < nx - 1) relax(k, k - nx + 1, diag);
      }
    }
  }
  for (let j = nz - 1; j >= 0; j--) {
    for (let i = nx - 1; i >= 0; i--) {
      const k = j * nx + i;
      if (i < nx - 1) relax(k, k + 1, CELL);
      if (j < nz - 1) {
        relax(k, k + nx, CELL);
        if (i < nx - 1) relax(k, k + nx + 1, diag);
        if (i > 0) relax(k, k + nx - 1, diag);
      }
    }
  }
  return { layout: LAYOUT, x0, z0, nx, nz, d };
}

export function builtDistance(x: number, z: number): number {
  if (cache?.layout !== LAYOUT) cache = build();
  const g = cache;
  const u = (x - g.x0) / CELL;
  const w = (z - g.z0) / CELL;
  if (u < 0 || w < 0 || u >= g.nx - 1 || w >= g.nz - 1) return Infinity;
  const i = Math.floor(u);
  const j = Math.floor(w);
  const fu = u - i;
  const fw = w - j;
  const at = (a: number, b: number): number => g.d[(j + b) * g.nx + i + a] ?? 1e9;
  const top = at(0, 0) + (at(1, 0) - at(0, 0)) * fu;
  const bottom = at(0, 1) + (at(1, 1) - at(0, 1)) * fu;
  return top + (bottom - top) * fw;
}

// 0 = 도로·건물 둘레(구릉 없음) .. 1 = 충분히 떨어짐
export function beltClear(x: number, z: number): number {
  const t = Math.min(1, Math.max(0, (builtDistance(x, z) - KEEP) / RAMP));
  return t * t * (3 - 2 * t);
}
