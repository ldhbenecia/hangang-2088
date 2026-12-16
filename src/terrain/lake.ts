// 석촌호수: 지면 구멍 판정과 물가(산책로, 호안 벽, 섬 바닥) 지오메트리. 수면은 waterGeometry가 그린다
import * as THREE from 'three';
import { TERRAIN_COLORS } from '../core/palette';
import type { Lake, Vec2 } from '../city/types';

export const LAKE_HOLE = 1; // m, 물가에서 이만큼 바깥까지 지면 셀을 뺀다. 남는 구멍은 산책로가 덮는다
export const LAKE_LIFT = 0.3; // m, 지면 위 산책로 높이. 같은 메시라 polygonOffset이 없어 겹친 지면과 떨어뜨린다
export const LAKE_ISLAND_LIFT = 0.8; // m
const WALL_UNDER = 0.6; // m, 호안 벽과 섬 벽이 수면 아래로 내려가는 깊이

export function polygonSignedDistance(poly: readonly Vec2[], x: number, z: number): number {
  let inside = false;
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i] as Vec2;
    const b = poly[j] as Vec2;
    if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    const t = Math.max(
      0,
      Math.min(1, ((x - a.x) * ex + (z - a.z) * ez) / (ex * ex + ez * ez || 1)),
    );
    best = Math.min(best, Math.hypot(x - a.x - ex * t, z - a.z - ez * t));
  }
  return inside ? -best : best;
}

// 가장 가까운 호수 물가까지 부호 거리(m, 물 안이 음수)
export function lakeDistance(lakes: readonly Lake[], x: number, z: number): number {
  let d = Infinity;
  for (const l of lakes) d = Math.min(d, polygonSignedDistance(l.poly, x, z));
  return d;
}

export function lakeTouches(
  lakes: readonly Lake[],
  x0: number,
  x1: number,
  z0: number,
  z1: number,
  margin: number,
): boolean {
  return lakes.some((l) => {
    const xs = l.poly.map((p) => p.x);
    const zs = l.poly.map((p) => p.z);
    const m = margin + l.shoreW;
    return (
      x1 >= Math.min(...xs) - m &&
      x0 <= Math.max(...xs) + m &&
      z1 >= Math.min(...zs) - m &&
      z0 <= Math.max(...zs) + m
    );
  });
}

// 각 점의 바깥 방향(물 반대쪽) 단위 법선의 마이터. 감김 방향과 무관하게 바깥을 고른다
function outward(poly: readonly Vec2[]): Vec2[] {
  const n = poly.length;
  let area = 0;
  for (let i = 0; i < n; i++) {
    const a = poly[i] as Vec2;
    const b = poly[(i + 1) % n] as Vec2;
    area += a.x * b.z - b.x * a.z;
  }
  const s = area > 0 ? 1 : -1;
  const edge = (i: number): Vec2 => {
    const a = poly[i] as Vec2;
    const b = poly[(i + 1) % n] as Vec2;
    const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    return { x: (s * (b.z - a.z)) / l, z: (-s * (b.x - a.x)) / l };
  };
  return poly.map((_, i) => {
    const e0 = edge((i + n - 1) % n);
    const e1 = edge(i);
    const mx = e0.x + e1.x;
    const mz = e0.z + e1.z;
    const ml = Math.hypot(mx, mz) || 1;
    const cos = Math.max(0.5, (mx / ml) * e1.x + (mz / ml) * e1.z);
    return { x: mx / ml / cos, z: mz / ml / cos };
  });
}

// 물가 윤곽을 바깥(물 반대쪽)으로 d m 민 고리
export function offsetPolygon(poly: readonly Vec2[], d: number): Vec2[] {
  const n = outward(poly);
  return poly.map((p, i) => ({ x: p.x + (n[i] as Vec2).x * d, z: p.z + (n[i] as Vec2).z * d }));
}

export interface LakeShore {
  pos: number[];
  nrm: number[];
  col: number[];
  idx: number[];
}

type V3 = [number, number, number];

// height(x, z)는 그 자리 지면 높이. 정점은 면마다 따로 둬 법선이 평평하다
export function buildLakeShore(
  lakes: readonly Lake[],
  height: (x: number, z: number) => number,
): LakeShore {
  const out: LakeShore = { pos: [], nrm: [], col: [], idx: [] };
  const tmp = new THREE.Color();
  const quad = (p: readonly V3[], hex: number, want: V3): void => {
    const [a, b, c] = p as [V3, V3, V3];
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    let n: V3 = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const flip = n[0] * want[0] + n[1] * want[1] + n[2] * want[2] < 0;
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    n = flip ? [-n[0] / l, -n[1] / l, -n[2] / l] : [n[0] / l, n[1] / l, n[2] / l];
    tmp.setHex(hex);
    const base = out.pos.length / 3;
    for (const v of p) {
      out.pos.push(v[0], v[1], v[2]);
      out.nrm.push(n[0], n[1], n[2]);
      out.col.push(tmp.r, tmp.g, tmp.b);
    }
    for (let k = 1; k < p.length - 1; k++) {
      if (flip) out.idx.push(base, base + k + 1, base + k);
      else out.idx.push(base, base + k, base + k + 1);
    }
  };
  for (const lake of lakes) {
    const poly = lake.poly;
    const n = poly.length;
    const out1 = outward(poly);
    const inner: V3[] = poly.map((p) => [p.x, height(p.x, p.z) + LAKE_LIFT, p.z]);
    const outer: V3[] = poly.map((p, i) => {
      const o = out1[i] as Vec2;
      const x = p.x + o.x * lake.shoreW;
      const z = p.z + o.z * lake.shoreW;
      return [x, height(x, z) + LAKE_LIFT, z];
    });
    const low = lake.waterY - WALL_UNDER;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const a = inner[i] as V3;
      const b = inner[j] as V3;
      const c = outer[j] as V3;
      const d = outer[i] as V3;
      quad([a, b, c, d], TERRAIN_COLORS.embankment, [0, 1, 0]);
      const o = out1[i] as Vec2;
      quad([a, b, [b[0], low, b[2]], [a[0], low, a[2]]], TERRAIN_COLORS.parkEdge, [-o.x, 0, -o.z]);
      quad(
        [d, c, [c[0], c[1] - LAKE_LIFT * 2, c[2]], [d[0], d[1] - LAKE_LIFT * 2, d[2]]],
        TERRAIN_COLORS.parkEdge,
        [o.x, 0, o.z],
      );
    }
    if (!lake.island || lake.island.length < 3) continue;
    const isl = lake.island;
    const cx = isl.reduce((s, p) => s + p.x, 0) / isl.length;
    const cz = isl.reduce((s, p) => s + p.z, 0) / isl.length;
    const top = height(cx, cz) + LAKE_ISLAND_LIFT;
    for (let i = 0; i < isl.length; i++) {
      const a = isl[i] as Vec2;
      const b = isl[(i + 1) % isl.length] as Vec2;
      quad(
        [
          [cx, top, cz],
          [a.x, top, a.z],
          [b.x, top, b.z],
        ],
        TERRAIN_COLORS.lakePark,
        [0, 1, 0],
      );
      const mx = (a.x + b.x) / 2 - cx;
      const mz = (a.z + b.z) / 2 - cz;
      quad(
        [
          [a.x, top, a.z],
          [b.x, top, b.z],
          [b.x, low, b.z],
          [a.x, low, a.z],
        ],
        TERRAIN_COLORS.parkEdge,
        [mx, 0, mz],
      );
    }
  }
  return out;
}

export const LAKE_PARK_REACH = 80; // m, 물가 산책로 바깥으로 공원 바닥을 펴는 최대 폭. 도로와 블록 앞에서 멈춘다
const PARK_CURB = 1.5; // m, 도로 연석과 블록 경계에서 띄우는 폭

export interface LakePark {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

type Box = { x0: number; x1: number; z0: number; z1: number };

// 호수마다 둘레 공원 바닥(축 정렬 사각형). 도로와 블록에 닿는 변을 그 앞까지 줄인다
export function lakeParks(
  lakes: readonly Lake[],
  roads: readonly { a: Vec2; b: Vec2; width: number }[],
  blocks: readonly { x: number; z: number; w: number; d: number; rotY: number }[],
): LakePark[] {
  const obstacles: Box[] = [
    ...roads.map((r) => {
      const h = r.width / 2 + PARK_CURB;
      return {
        x0: Math.min(r.a.x, r.b.x) - h,
        x1: Math.max(r.a.x, r.b.x) + h,
        z0: Math.min(r.a.z, r.b.z) - h,
        z1: Math.max(r.a.z, r.b.z) + h,
      };
    }),
    ...blocks.map((b) => {
      const c = Math.abs(Math.cos(b.rotY));
      const s = Math.abs(Math.sin(b.rotY));
      const hx = (b.w * c + b.d * s) / 2 + PARK_CURB;
      const hz = (b.w * s + b.d * c) / 2 + PARK_CURB;
      return { x0: b.x - hx, x1: b.x + hx, z0: b.z - hz, z1: b.z + hz };
    }),
  ];
  return lakes.map((l) => {
    const xs = l.poly.map((p) => p.x);
    const zs = l.poly.map((p) => p.z);
    const core: Box = {
      x0: Math.min(...xs) - l.shoreW,
      x1: Math.max(...xs) + l.shoreW,
      z0: Math.min(...zs) - l.shoreW,
      z1: Math.max(...zs) + l.shoreW,
    };
    const r = LAKE_PARK_REACH;
    const p: Box = { x0: core.x0 - r, x1: core.x1 + r, z0: core.z0 - r, z1: core.z1 + r };
    for (const o of obstacles) {
      if (o.x1 <= p.x0 || o.x0 >= p.x1 || o.z1 <= p.z0 || o.z0 >= p.z1) continue;
      const cut = [
        o.x1 <= core.x0 ? core.x0 - o.x1 : -1, // 서쪽 변을 o.x1로
        o.x0 >= core.x1 ? o.x0 - core.x1 : -1,
        o.z1 <= core.z0 ? core.z0 - o.z1 : -1,
        o.z0 >= core.z1 ? o.z0 - core.z1 : -1,
      ];
      let best = -1;
      for (let k = 0; k < 4; k++)
        if ((cut[k] as number) >= 0 && (best < 0 || (cut[k] as number) > (cut[best] as number)))
          best = k;
      if (best === 0) p.x0 = Math.max(p.x0, o.x1);
      else if (best === 1) p.x1 = Math.min(p.x1, o.x0);
      else if (best === 2) p.z0 = Math.max(p.z0, o.z1);
      else if (best === 3) p.z1 = Math.min(p.z1, o.z0);
    }
    return p;
  });
}
