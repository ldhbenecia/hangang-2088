import * as THREE from 'three';
import { buildRoads } from '../src/buildings/roadGeo';
import { joint, tJunction, type TJunction } from '../src/buildings/roads';
import { ROAD } from '../src/buildings/colors';
import { zoneAt } from '../src/city/districts';
import { roadBox, roadEndKinds, type EndContext } from '../src/city/generate';
import { highwaySamples } from '../src/city/highways';
import { standBox } from '../src/city/generator/taxiStands';
import { toLocal, type Obb } from '../src/city/math';
import { terrainHeight, waterClear } from '../src/city/river';
import { GridHash, segmentBounds } from '../src/city/spatial';
import { EXTENT_X, EXTENT_Z } from '../src/city/constants';
import type { Block, Layout, Road, Vec2 } from '../src/city/types';

export type DefectKind =
  | 'deadEnd' // 다른 도로나 지도 끝에 닿지 않는 끝
  | 'overlap' // 나란한 두 도로 면이 겹침
  | 'crossesLot' // 도로가 필지(보도 판) 밑을 지남
  | 'markInJunction' // 차선 표시가 다른 도로 면(교차로) 안에 있음
  | 'markOffAsphalt' // 차선 표시가 아스팔트 밖이나 보도 판 밑에 있음
  | 'bareGround' // 도로도 필지도 공원도 바닥 채움도 아닌 맨땅 600 m² 이상
  | 'widthStep'; // 폭이 다른 도로가 끝을 맞대는데 이어지는 길로 그리지 않음

export interface RoadDefect {
  kind: DefectKind;
  zoneId: string;
  x: number;
  z: number;
  note?: string;
}

interface Seg {
  r: Road;
  len: number;
  dx: number;
  dz: number;
  hw: number;
}

const seg = (r: Road): Seg => {
  const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z) || 1;
  return { r, len, dx: (r.b.x - r.a.x) / len, dz: (r.b.z - r.a.z) / len, hw: r.width / 2 };
};

function roadLocal(s: Seg, x: number, z: number): { s: number; l: number } {
  const rx = x - s.r.a.x;
  const rz = z - s.r.a.z;
  return { s: rx * s.dx + rz * s.dz, l: -rx * s.dz + rz * s.dx };
}

const insideRoad = (s: Seg, x: number, z: number, pad: number): boolean => {
  const p = roadLocal(s, x, z);
  return p.s >= -pad && p.s <= s.len + pad && Math.abs(p.l) <= s.hw + pad;
};

const insideBlock = (b: Block, x: number, z: number, pad: number): boolean => {
  const p = toLocal(x - b.x, z - b.z, b.rotY);
  return Math.abs(p.x) <= b.w / 2 - pad && Math.abs(p.z) <= b.d / 2 - pad;
};

// buildSidewalks가 판을 깔지 않는 구역
const UNPAVED = new Set(['hillside', 'riverside', 'palace']);

export const BARE_CELL = 4; // m
export const BARE_MIN = 600; // m²

class Index<T> {
  private grid = new GridHash();
  constructor(
    readonly items: readonly T[],
    box: (t: T) => { minX: number; maxX: number; minZ: number; maxZ: number },
  ) {
    items.forEach((t, i) => this.grid.insert(i, box(t)));
  }
  at(x: number, z: number, pad = 0): T[] {
    return this.grid
      .query({ minX: x - pad, maxX: x + pad, minZ: z - pad, maxZ: z + pad })
      .map((i) => this.items[i] as T);
  }
}

export interface RoadDraw {
  buildRoads: (L: Layout) => THREE.BufferGeometry;
  joint: (r: Road, o: Road) => 'a' | 'b' | null;
  tJunction?: (o: Road, r: Road) => TJunction | null;
}

export function auditRoads(
  L: Layout,
  ends: Omit<EndContext, 'box'>,
  draw: RoadDraw = { buildRoads, joint, tJunction },
): RoadDefect[] {
  const out: RoadDefect[] = [];
  const segs = new Index(L.roads.map(seg), (s) => segmentBounds(s.r.a, s.r.b, s.hw + 2));
  const blocks = new Index(L.blocks, (b) => {
    const r = Math.hypot(b.w, b.d) / 2;
    return { minX: b.x - r, maxX: b.x + r, minZ: b.z - r, maxZ: b.z + r };
  });
  const slabAt = (x: number, z: number, pad: number): boolean =>
    blocks.at(x, z).some((b) => !UNPAVED.has(b.district) && insideBlock(b, x, z, pad));
  // 상가 블록 한가운데 골목: 보도 판 밑에 깔린 통로라 끝이 막혀 있어도 된다
  const passage = (r: Road): boolean =>
    r.kind === 'alley' &&
    blocks
      .at((r.a.x + r.b.x) / 2, (r.a.z + r.b.z) / 2)
      .some((b) => insideBlock(b, (r.a.x + r.b.x) / 2, (r.a.z + r.b.z) / 2, 0));
  const add = (kind: DefectKind, x: number, z: number, note?: string): void => {
    out.push({ kind, zoneId: zoneAt(x, z).id, x, z, ...(note ? { note } : {}) });
  };

  const kinds = roadEndKinds(L.roads, { ...ends, box: roadBox(L.roads) });
  L.roads.forEach((r, i) => {
    if (passage(r)) return;
    for (const end of ['a', 'b'] as const)
      if (kinds[i]?.[end] === 'dead') add('deadEnd', r[end].x, r[end].z);
  });

  for (const s of segs.items) {
    const r = s.r;
    if (r.kind === 'stair' || passage(r)) continue;
    for (const o of segs.at((r.a.x + r.b.x) / 2, (r.a.z + r.b.z) / 2, s.len / 2)) {
      if (o.r.id <= r.id || o.r.kind === 'stair' || passage(o.r)) continue;
      if (Math.abs(s.dx * o.dx + s.dz * o.dz) < 0.97) continue;
      let lap = 0;
      for (let t = 0; t <= s.len; t += 2) {
        const p = roadLocal(o, r.a.x + s.dx * t, r.a.z + s.dz * t);
        if (p.s > 1 && p.s < o.len - 1 && Math.abs(p.l) < o.hw + s.hw - 0.5) lap += 2;
      }
      if (lap >= 6)
        add('overlap', (r.a.x + r.b.x) / 2, (r.a.z + r.b.z) / 2, `${r.id}/${o.r.id} ${lap} m`);
    }

    let hit: Vec2 | null = null;
    let n = 0;
    for (let t = 0; t <= s.len; t += 2) {
      for (const l of [-s.hw + 0.5, 0, s.hw - 0.5]) {
        const x = r.a.x + s.dx * t - s.dz * l;
        const z = r.a.z + s.dz * t + s.dx * l;
        if (slabAt(x, z, 0.5)) {
          n++;
          hit ??= { x, z };
        }
      }
    }
    if (hit && n >= 3) add('crossesLot', hit.x, hit.z, `${r.id}`);

    for (const [e, dir] of [
      [r.a, -1],
      [r.b, 1],
    ] as const) {
      for (const o of segs.at(e.x, e.z, 1)) {
        if (o.r === r || o.r.width === r.width || o.r.kind === 'stair') continue;
        const cos = (s.dx * o.dx + s.dz * o.dz) * dir;
        const oe = cos > 0 ? o.r.a : o.r.b;
        if (Math.abs(cos) < 0.9 || Math.hypot(oe.x - e.x, oe.z - e.z) > 1 || o.r.id < r.id)
          continue;
        if (!draw.joint(r, o.r)) add('widthStep', e.x, e.z, `${r.width}→${o.r.width}`);
      }
    }
  }

  // T자 끝에서 buildRoads가 잘라 낸 o의 부분(상대 연석선 너머)은 o의 면이 아니다
  const tees = new Map<Road, TJunction[]>();
  for (const s of segs.items) {
    for (const e of [s.r.a, s.r.b]) {
      for (const o of segs.at(e.x, e.z)) {
        const t = o.r === s.r ? null : draw.tJunction?.(s.r, o.r);
        if (t && (t.end === 'a' ? s.r.a : s.r.b) === e)
          tees.set(s.r, [...(tees.get(s.r) ?? []), t]);
      }
    }
  }
  const cut = (s: Seg, x: number, z: number): boolean =>
    (tees.get(s.r) ?? []).some((t) => {
      const p = roadLocal(s, x, z);
      const edge = t.sl + ((t.sr - t.sl) * (p.l + s.hw)) / (2 * s.hw);
      return t.end === 'b' ? p.s > edge + 0.05 : p.s < edge - 0.05;
    });

  const stands = L.taxiStands.map(standBox);
  const inStand = (o: Obb, x: number, z: number): boolean => {
    const p = toLocal(x - o.x, z - o.z, o.rotY);
    return Math.abs(p.x) <= o.hw && Math.abs(p.z) <= o.hd;
  };
  const geo = draw.buildRoads(L);
  const pos = geo.getAttribute('position');
  const col = geo.getAttribute('color');
  const idx = geo.getIndex();
  const base = [ROAD.asphalt, ROAD.alley].map((h) => new THREE.Color(h));
  const c = new THREE.Color();
  const seen = new Map<string, DefectKind>();
  if (idx) {
    for (let t = 0; t < idx.count; t += 3) {
      const v = idx.getX(t);
      c.setRGB(col.getX(v), col.getY(v), col.getZ(v));
      if (base.some((b) => Math.abs(b.r - c.r) + Math.abs(b.g - c.g) + Math.abs(b.b - c.b) < 1e-4))
        continue; // Float32 색이라 equals는 안 맞는다
      let x = 0;
      let z = 0;
      for (let k = 0; k < 3; k++) {
        x += pos.getX(idx.getX(t + k)) / 3;
        z += pos.getZ(idx.getX(t + k)) / 3;
      }
      if (stands.some((o) => inStand(o, x, z))) continue; // 승강장 칸 선은 파낸 아스팔트 위다(taxi-stands.test.ts가 바닥을 본다)
      const on = segs
        .at(x, z)
        .filter(
          (o) =>
            o.r.kind !== 'stair' && !passage(o.r) && insideRoad(o, x, z, -0.05) && !cut(o, x, z),
        );
      let kind: DefectKind | null = null;
      if (on.length === 0 || slabAt(x, z, 0.05)) kind = 'markOffAsphalt';
      else if (
        on.some((p, i) =>
          on.some((q, j) => j > i && !draw.joint(p.r, q.r) && !draw.joint(q.r, p.r)),
        )
      )
        kind = 'markInJunction';
      if (!kind) continue;
      const key = `${kind}:${Math.floor(x / 10)},${Math.floor(z / 10)}`; // 10 m 칸 하나를 결함 하나로 센다
      if (!seen.has(key)) {
        seen.set(key, kind);
        add(kind, x, z, on.map((o) => o.r.id).join(','));
      }
    }
  }
  geo.dispose();

  for (const b of bareGround(L, segs, blocks)) add('bareGround', b.x, b.z, `${b.area} m²`);
  return out;
}

function bareGround(
  L: Layout,
  segs: Index<Seg>,
  blocks: Index<Block>,
): { x: number; z: number; area: number }[] {
  const corridors: { a: Vec2; b: Vec2; half: number }[] = [];
  for (const hw of L.highways) {
    const s = highwaySamples(hw, 8);
    for (let i = 1; i < s.length; i++)
      corridors.push({ a: s[i - 1] as Vec2, b: s[i] as Vec2, half: hw.corridorHalf });
  }
  for (const br of L.bridges) corridors.push({ a: br.landA, b: br.landB, half: br.width / 2 + 3 });
  const lanes = new Index(corridors, (k) => segmentBounds(k.a, k.b, k.half));
  const nearSeg = (k: { a: Vec2; b: Vec2; half: number }, x: number, z: number): boolean => {
    const dx = k.b.x - k.a.x;
    const dz = k.b.z - k.a.z;
    const t = Math.max(
      0,
      Math.min(1, ((x - k.a.x) * dx + (z - k.a.z) * dz) / (dx * dx + dz * dz || 1)),
    );
    return Math.hypot(x - k.a.x - dx * t, z - k.a.z - dz * t) <= k.half;
  };
  const inPoly = (poly: readonly Vec2[], x: number, z: number): boolean => {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i] as Vec2;
      const b = poly[j] as Vec2;
      if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x)
        inside = !inside;
    }
    return inside;
  };
  // 블록 안쪽 바닥(infills)이 깔린 곳은 맨땅이 아니다
  const yards = new Index(
    L.infills.flatMap((f) => f.pieces),
    (q) => ({
      minX: Math.min(...q.map((v) => v.x)),
      maxX: Math.max(...q.map((v) => v.x)),
      minZ: Math.min(...q.map((v) => v.z)),
      maxZ: Math.max(...q.map((v) => v.z)),
    }),
  );
  const covered = (x: number, z: number): boolean => {
    const zone = zoneAt(x, z);
    if (zone.kind === 'riverside' || zone.kind === 'park' || zone.kind === 'palace') return true;
    if (!waterClear(x, z, 30) || terrainHeight(x, z) > 0.5) return true;
    if (segs.at(x, z).some((s) => insideRoad(s, x, z, 1))) return true;
    if (blocks.at(x, z).some((b) => insideBlock(b, x, z, -1))) return true;
    if (lanes.at(x, z).some((k) => nearSeg(k, x, z))) return true;
    if (yards.at(x, z).some((q) => inPoly(q, x, z))) return true;
    if (L.lakes.some((k) => inPoly(k.poly, x, z))) return true;
    return L.places.some((p) => inPoly(p.poly, x, z));
  };
  const C = BARE_CELL;
  const x0 = Math.max(L.bounds.minX, -EXTENT_X / 2);
  const z0 = Math.max(L.bounds.minZ, -EXTENT_Z / 2);
  const nx = Math.floor((Math.min(L.bounds.maxX, EXTENT_X / 2) - x0) / C);
  const nz = Math.floor((Math.min(L.bounds.maxZ, EXTENT_Z / 2) - z0) / C);
  const bare = new Uint8Array(nx * nz);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++)
      bare[j * nx + i] = covered(x0 + (i + 0.5) * C, z0 + (j + 0.5) * C) ? 0 : 1;
  }
  const out: { x: number; z: number; area: number }[] = [];
  const stack: number[] = [];
  for (let start = 0; start < bare.length; start++) {
    if (bare[start] !== 1) continue;
    bare[start] = 2;
    stack.push(start);
    let n = 0;
    let sx = 0;
    let sz = 0;
    while (stack.length > 0) {
      const k = stack.pop() as number;
      const i = k % nx;
      const j = (k - i) / nx;
      n++;
      sx += i;
      sz += j;
      for (const [di, dj] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const a = i + di;
        const b = j + dj;
        if (a < 0 || b < 0 || a >= nx || b >= nz || bare[b * nx + a] !== 1) continue;
        bare[b * nx + a] = 2;
        stack.push(b * nx + a);
      }
    }
    if (n * C * C >= BARE_MIN)
      out.push({ x: x0 + (sx / n + 0.5) * C, z: z0 + (sz / n + 0.5) * C, area: n * C * C });
  }
  return out;
}

export function countBy(defects: readonly RoadDefect[]): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const d of defects) {
    const k = (out[d.kind] ??= {});
    k[d.zoneId] = (k[d.zoneId] ?? 0) + 1;
  }
  return out;
}
