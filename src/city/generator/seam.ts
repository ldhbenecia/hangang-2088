import { EDGE_ZONE_IDS, zoneAt } from '../districts';
import { RIVER_CLEARANCE } from '../constants';
import { highwaySamples } from '../highways';
import { obbSegmentDistance } from '../math';
import { HALF_Z, isNorthOfRiver, waterClear } from '../river';
import type { Block, BuildingSpec, Highway, Road, Vec2 } from '../types';

const ROW = 50; // m
const PAD = 6; // m, 건물에서 띄우는 거리
const MIN_W = 24; // m
const MAX_W = 120; // m, 더 넓은 틈(잠실 운동장 쪽)은 끝 구역 쪽 120 m만

// 옛 지도 끝 필지와 확장한 끝 구역 사이에 남는 빈 띠를 줄마다 빈터 블록(선형 공원)으로 남긴다
export function seamBlocks(
  buildings: readonly BuildingSpec[],
  highways: readonly Highway[],
  firstId: number,
  roads: readonly Road[] = [],
): Block[] {
  const out: Block[] = [];
  const corridors = highways.map((hw) => ({ half: hw.corridorHalf, s: highwaySamples(hw, 8) }));
  for (const side of [-1, 1] as const) {
    const near = buildings.filter((b) => b.x * side > 1500);
    for (let z0 = -HALF_Z; z0 < HALF_Z; z0 += ROW) {
      const inRow = near.filter(
        (b) => Math.abs(b.z - (z0 + ROW / 2)) < ROW / 2 + Math.max(b.w, b.d) / 2,
      );
      const outer = inRow
        .filter((b) => EDGE_ZONE_IDS.has(b.zoneId))
        .map((b) => (b.x - (side * Math.max(b.w, b.d)) / 2) * side);
      const inner = inRow
        .filter((b) => !EDGE_ZONE_IDS.has(b.zoneId))
        .map((b) => (b.x + (side * Math.max(b.w, b.d)) / 2) * side);
      if (outer.length === 0 || inner.length === 0) continue;
      const c = Math.min(...outer) - PAD;
      const a = Math.max(Math.max(...inner) + PAD, c - MAX_W); // 지도 끝 쪽을 양수로 본 거리
      if (c - a < MIN_W) continue;
      const corners = [
        [a * side, z0],
        [c * side, z0],
        [a * side, z0 + ROW],
        [c * side, z0 + ROW],
      ] as const;
      if (corners.some(([px, pz]) => !waterClear(px, pz, 10) || isNorthOfRiver(px, pz))) continue;
      for (const {
        x: [x0, x1],
        z: [r0, r1],
      } of freeRects(a * side, c * side, z0, z0 + ROW, roads)) {
        const o = {
          x: (x0 + x1) / 2,
          z: (r0 + r1) / 2,
          hw: (x1 - x0) / 2,
          hd: (r1 - r0) / 2,
          rotY: 0,
        };
        const nearHighway = corridors.some(({ half, s: pts }) =>
          pts.some((p, i) => i > 0 && obbSegmentDistance(o, pts[i - 1] as Vec2, p) < half + 1),
        );
        if (nearHighway || !waterClear(o.x, o.z, o.hw + RIVER_CLEARANCE + 30)) continue;
        const zone = zoneAt(o.x, o.z);
        out.push({
          id: firstId + out.length,
          zoneId: zone.id,
          district: zone.kind,
          x: o.x,
          z: o.z,
          w: x1 - x0,
          d: r1 - r0,
          rotY: 0,
          buildingIds: [],
          open: true,
        });
      }
    }
  }
  return out;
}

const MIN_ROW = 12; // m

type Span = [number, number];

// 도로 r이 다른 축 구간 [lo, hi] 안에서 이 축으로 덮는 구간(반폭 + 1 m, 비스듬하면 더 넓게)
function cover(r: Road, steep: boolean, lo: number, hi: number): Span | null {
  const [a0, a1, b0, b1] = steep ? [r.a.z, r.b.z, r.a.x, r.b.x] : [r.a.x, r.b.x, r.a.z, r.b.z];
  const pad = r.width / 2 + 1;
  const da = a1 - a0;
  const len = Math.hypot(da, b1 - b0) || 1;
  let t0 = 0;
  let t1 = 1;
  if (Math.abs(da) > 1e-6) {
    const ta = (lo - pad - a0) / da;
    const tb = (hi + pad - a0) / da;
    t0 = Math.max(0, Math.min(ta, tb));
    t1 = Math.min(1, Math.max(ta, tb));
  } else if (a0 < lo - pad || a0 > hi + pad) return null;
  if (t0 > t1) return null;
  const grow = (pad * len) / Math.max(Math.abs(da), pad);
  const p = b0 + (b1 - b0) * t0;
  const q = b0 + (b1 - b0) * t1;
  return [Math.min(p, q) - grow, Math.max(p, q) + grow];
}

function gaps(lo: number, hi: number, cuts: Span[], min: number): Span[] {
  cuts.sort((p, q) => p[0] - q[0]);
  const out: Span[] = [];
  let cur = lo;
  for (const [c0, c1] of cuts) {
    if (c1 <= lo || c0 >= hi) continue;
    if (c0 - cur >= min) out.push([cur, c0]);
    cur = Math.max(cur, c1);
  }
  if (hi - cur >= min) out.push([cur, hi]);
  return out;
}

// 빈터 포장이 도로를 덮지 않도록 남북으로 달리는 길로 x를, 동서로 달리는 길로 z를 나눈다
function freeRects(
  xa: number,
  xb: number,
  z0: number,
  z1: number,
  roads: readonly Road[],
): { x: Span; z: Span }[] {
  const steep = (r: Road): boolean => Math.abs(r.b.z - r.a.z) > Math.abs(r.b.x - r.a.x);
  const xCuts = roads.filter(steep).flatMap((r) => {
    const c = cover(r, true, z0, z1);
    return c ? [c] : [];
  });
  const out: { x: Span; z: Span }[] = [];
  for (const x of gaps(Math.min(xa, xb), Math.max(xa, xb), xCuts, MIN_W)) {
    const zCuts = roads
      .filter((r) => !steep(r))
      .flatMap((r) => {
        const c = cover(r, false, x[0], x[1]);
        return c ? [c] : [];
      });
    for (const z of gaps(z0, z1, zCuts, MIN_ROW)) out.push({ x, z });
  }
  return out;
}
