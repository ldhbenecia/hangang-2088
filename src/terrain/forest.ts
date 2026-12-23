import { clamp, pointSegmentDistance } from '../city/math';
import {
  LAYOUT,
  MOUNTAIN_RANGES,
  isForest,
  terrainHeight,
  type Road,
  type Vec2,
} from '../city/layout';
import { FOREST_START, forestAt } from './groundColor';

const CANOPY = 0.4; // m, 숲 바닥의 굴곡. 수관은 greenbelt의 나무가 만든다
const SUMMIT_FLAT = 50; // 남산 송신탑 둘레에 수관 없이 남기는 반경(m)
const FOREST_CELL = 16; // m
const BUILDING_CLEAR = 8; // 건물 둘레 수관 제외 여유(m)
const ROAD_CLEAR = 24; // m, 도로 가장자리에서. 마스크를 셀 사이로 보간하므로 셀 대각선(22.6 m)보다 넓어야 도로 위 수관이 0이다

// isForest는 정점마다 부르기엔 비싸서(~20µs) 격자로 한 번 굽는다. 건물 둘레를 빼 언덕 집이 묻히지 않게 한다.
export function forestMask(): (x: number, z: number) => number {
  const BUCKET = 32;
  const near = new Map<string, { x: number; z: number; r: number }[]>();
  for (const bld of LAYOUT.buildings) {
    const r = Math.hypot(bld.w, bld.d) / 2 + BUILDING_CLEAR;
    const bx = Math.floor(bld.x / BUCKET);
    const bz = Math.floor(bld.z / BUCKET);
    const key = `${bx},${bz}`;
    const list = near.get(key) ?? [];
    list.push({ x: bld.x, z: bld.z, r });
    near.set(key, list);
  }
  const reach = Math.ceil(
    (Math.max(0, ...LAYOUT.buildings.map((b) => Math.hypot(b.w, b.d) / 2)) + BUILDING_CLEAR) /
      BUCKET,
  );
  const onBuilding = (x: number, z: number): boolean => {
    const bx = Math.floor(x / BUCKET);
    const bz = Math.floor(z / BUCKET);
    for (let dz = -reach; dz <= reach; dz++) {
      for (let dx = -reach; dx <= reach; dx++) {
        for (const q of near.get(`${bx + dx},${bz + dz}`) ?? []) {
          if (Math.hypot(x - q.x, z - q.z) < q.r) return true;
        }
      }
    }
    return false;
  };
  const roads = new Map<string, Road[]>();
  for (const r of LAYOUT.roads) {
    const pad = r.width / 2 + ROAD_CLEAR;
    for (
      let bz = Math.floor((Math.min(r.a.z, r.b.z) - pad) / BUCKET);
      bz <= Math.floor((Math.max(r.a.z, r.b.z) + pad) / BUCKET);
      bz++
    ) {
      for (
        let bx = Math.floor((Math.min(r.a.x, r.b.x) - pad) / BUCKET);
        bx <= Math.floor((Math.max(r.a.x, r.b.x) + pad) / BUCKET);
        bx++
      ) {
        const key = `${bx},${bz}`;
        const list = roads.get(key) ?? [];
        list.push(r);
        roads.set(key, list);
      }
    }
  }
  const onRoad = (x: number, z: number): boolean =>
    (roads.get(`${Math.floor(x / BUCKET)},${Math.floor(z / BUCKET)}`) ?? []).some(
      (r) => pointSegmentDistance({ x, z }, r.a, r.b) < r.width / 2 + ROAD_CLEAR,
    );
  const grids = MOUNTAIN_RANGES.map((r) => {
    const x0 = r.x0;
    const z0 = r.z0;
    const nx = Math.ceil((r.x1 - r.x0) / FOREST_CELL) + 1;
    const nz = Math.ceil((r.z1 - r.z0) / FOREST_CELL) + 1;
    const v = new Float32Array(nx * nz);
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const x = x0 + i * FOREST_CELL;
        const z = z0 + j * FOREST_CELL;
        if (terrainHeight(x, z) <= FOREST_START) continue;
        v[j * nx + i] = isForest(x, z) && !onBuilding(x, z) && !onRoad(x, z) ? 1 : 0;
      }
    }
    return { x0, z0, nx, nz, v };
  });
  return (x, z) => {
    let best = 0;
    for (const g of grids) {
      const u = (x - g.x0) / FOREST_CELL;
      const w = (z - g.z0) / FOREST_CELL;
      if (u < 0 || w < 0 || u >= g.nx - 1 || w >= g.nz - 1) continue;
      const i = Math.floor(u);
      const j = Math.floor(w);
      const fu = u - i;
      const fw = w - j;
      const at = (a: number, b: number): number => g.v[(j + b) * g.nx + i + a] ?? 0;
      const top = at(0, 0) + (at(1, 0) - at(0, 0)) * fu;
      const bottom = at(0, 1) + (at(1, 1) - at(0, 1)) * fu;
      best = Math.max(best, top + (bottom - top) * fw);
    }
    return best;
  };
}

export function mastAt(): Vec2 | null {
  const l = LAYOUT.landmarks.find((m) => m.id === 'namsan-mast');
  const n = LAYOUT.mountains.find((m) => m.id === 'namsan');
  return l ? { x: l.x, z: l.z } : n ? { x: n.peak.x, z: n.peak.z } : null;
}

// 지면을 올리기만 해 나무가 뜨지 않고 조금 묻힌다. 마스크 0.5 넘는 숲 안쪽에서만 올린다.
export function canopyLift(
  x: number,
  y: number,
  z: number,
  canopy: number,
  mask: (x: number, z: number) => number,
  mast: Vec2 | null,
): number {
  const f = forestAt(y);
  if (f <= 0) return 0;
  const inside = clamp((mask(x, z) - 0.5) * 2, 0, 1);
  if (inside <= 0) return 0;
  const keep = mast ? clamp((Math.hypot(x - mast.x, z - mast.z) - SUMMIT_FLAT) / 20, 0, 1) : 1;
  return CANOPY * f * inside * keep * canopy;
}
