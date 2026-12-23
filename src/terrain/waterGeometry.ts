import * as THREE from 'three';
import { LAYOUT, RIVER } from '../city/layout';
import type { Vec2 } from '../city/layout';
import {
  SIDE_STRIPS,
  SIDE_REACH,
  SIDE_WATER_UNDER,
  MOAT_WATER_UNDER,
  grow,
  bankReach,
  centroid,
  channelRows,
  channelSlices,
  islandMoats,
  sideSlices,
  sideStripDistance,
  waterEdgeD,
  type ChannelSlices,
} from './shape';
import { lakeDistance } from './lake';

const LAKE_WATER_UNDER = 0.4; // m, 수면 가장자리를 호안 벽 밑으로 밀어 넣어 틈이 보이지 않게
export const LAKE_SHORE_FADE = 14; // m, aShore가 1이 되는 물가 거리
const LAKE_RINGS = [0.45, 0.7, 0.85, 0.94, 1]; // 중심에서 물가까지 비율. 물가 가까이 촘촘해야 aShore 보간이 맞는다

function appendBand(
  pos: number[],
  idx: number[],
  c: ChannelSlices,
  outer: readonly number[],
  edge: readonly number[],
  dist?: (x: number, z: number) => number,
): void {
  const depths = [outer, edge];
  const north = channelRows(c, depths, -1, dist)[1] ?? [];
  const south = channelRows(c, depths, 1, dist)[1] ?? [];
  const base = pos.length / 3;
  for (let i = 0; i < c.slices.length; i++) {
    const n = north[i];
    const s = south[i];
    if (!n || !s) throw new Error('terrain: water row out of range');
    pos.push(n.x, RIVER.waterY, n.z, s.x, RIVER.waterY, s.z);
    if (i > 0) {
      const a = base + (i - 1) * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
}

// 중심에서 모든 변이 보이는 다각형(볼록, 석촌호수 윤곽)만 받는다.
function appendFan(pos: number[], idx: number[], poly: readonly Vec2[], y = RIVER.waterY): void {
  const c = centroid(poly);
  const base = pos.length / 3;
  pos.push(c.x, y, c.z);
  for (const p of poly) pos.push(p.x, y, p.z);
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i] as Vec2;
    const b = poly[(i + 1) % poly.length] as Vec2;
    area += a.x * b.z - b.x * a.z;
  }
  for (let i = 0; i < poly.length; i++) {
    const a = base + 1 + i;
    const b = base + 1 + ((i + 1) % poly.length);
    if (area > 0) idx.push(base, b, a);
    else idx.push(base, a, b);
  }
}

// 동심 고리로 나눈 호수 수면. 정점마다 물가까지 거리를 따로 돌려준다
function appendRings(pos: number[], idx: number[], poly: readonly Vec2[], y: number): void {
  const c = centroid(poly);
  const n = poly.length;
  const base = pos.length / 3;
  pos.push(c.x, y, c.z);
  for (const t of LAKE_RINGS)
    for (const p of poly) pos.push(c.x + (p.x - c.x) * t, y, c.z + (p.z - c.z) * t);
  let area = 0;
  for (let i = 0; i < n; i++) {
    const a = poly[i] as Vec2;
    const b = poly[(i + 1) % n] as Vec2;
    area += a.x * b.z - b.x * a.z;
  }
  const tri = (a: number, b: number, d: number): void => {
    if (area > 0) idx.push(a, d, b);
    else idx.push(a, b, d);
  };
  for (let i = 0; i < n; i++) tri(base, base + 1 + i, base + 1 + ((i + 1) % n));
  for (let r = 1; r < LAKE_RINGS.length; r++) {
    const i0 = base + 1 + (r - 1) * n;
    const i1 = base + 1 + r * n;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      tri(i0 + i, i1 + i, i1 + j);
      tri(i0 + i, i1 + j, i0 + j);
    }
  }
}

export function buildWaterGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  const c = channelSlices();
  appendBand(pos, idx, c, c.xs.map(bankReach), c.xs.map(waterEdgeD));
  SIDE_STRIPS.forEach((_, i) => {
    const s = sideSlices(i);
    appendBand(
      pos,
      idx,
      s,
      s.slices.map(() => SIDE_REACH),
      s.slices.map(() => SIDE_WATER_UNDER),
      (x, z) => sideStripDistance(i, x, z),
    );
  });
  const bands = pos.length / 3;
  for (const m of islandMoats()) appendFan(pos, idx, grow(m, MOAT_WATER_UNDER));
  const river = pos.length / 3;
  for (const l of LAYOUT.lakes) appendRings(pos, idx, grow(l.poly, LAKE_WATER_UNDER), l.waterY);
  const lake = new Uint8Array(pos.length / 3).fill(255, river); // 1 = 석촌호수: water.ts가 반사와 물결을 줄인다
  // 호수: 0 = 물가, 1 = LAKE_SHORE_FADE 이상 떨어짐. 강: 0 = 북쪽 물가, 1 = 남쪽 물가
  const shore = new Uint8Array(pos.length / 3).fill(255);
  for (let v = 0; v < bands; v += 2) shore[v] = 0;
  for (let v = river; v < shore.length; v++) {
    const d = -lakeDistance(LAYOUT.lakes, pos[v * 3] as number, pos[v * 3 + 2] as number);
    shore[v] = Math.round(255 * Math.min(1, Math.max(0, d / LAKE_SHORE_FADE)));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('aLake', new THREE.BufferAttribute(lake, 1, true));
  geometry.setAttribute('aShore', new THREE.BufferAttribute(shore, 1, true));
  geometry.setIndex(idx);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}
