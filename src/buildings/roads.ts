import * as THREE from 'three';
import { MOUNTAIN_RANGES, ROAD_Y, roadSurfaceY, terrainHeight } from '../city/layout';
import { SIDEWALK } from '../city/constants';
import { toLocal } from '../city/math';
import { GridHash, segmentBounds, type Bounds } from '../city/spatial';
import type { Block, BuildingSpec, Layout, Road, TaxiStand } from '../city/types';
import { groundMeshHeight } from '../terrain/groundMesh';
import { ROAD } from './colors';
import { mergeIntervals } from './params';

export { PUDDLE_SIZE, puddleData } from './puddle';

export { ROAD_Y };

export const SIDEWALK_H = 0.15;

class FlatBuilder {
  pos: number[] = [];
  col: number[] = [];
  nrm: number[] = [];
  idx: number[] = [];
  private c = new THREE.Color();
  quad(
    p: readonly (readonly [number, number, number])[],
    hex: number,
    n: readonly [number, number, number] = [0, 1, 0],
  ): void {
    this.c.setHex(hex);
    const base = this.pos.length / 3;
    for (const v of p) {
      this.pos.push(v[0], v[1], v[2]);
      this.col.push(this.c.r, this.c.g, this.c.b);
      this.nrm.push(n[0], n[1], n[2]);
    }
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  append(o: FlatBuilder): void {
    const base = this.pos.length / 3;
    this.pos.push(...o.pos);
    this.col.push(...o.col);
    this.nrm.push(...o.nrm);
    for (const i of o.idx) this.idx.push(base + i);
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

const isHill = (r: Road): boolean => r.district === 'hillside';

const LANE_MIN_M = 3.2; // 가장 넓은 차(2.55 m)와 옆 차 사이 0.6 m
const EDGE_LINE_M = 0.55; // 가장자리 선 안쪽

// 한 방향 차로 가운데(중앙선에서 진행 방향 오른쪽 m). 차선 점선과 교통이 같은 값을 쓴다
export function roadLanes(width: number, arterial: boolean): number[] {
  const inner = arterial ? 0.35 : 0.075; // 노란 겹선, 흰 점선 반폭
  const span = width / 2 - inner - EDGE_LINE_M;
  const n = Math.max(1, Math.min(6, Math.floor(span / LANE_MIN_M)));
  const w = span / n;
  if (n === 1) return [Math.max(LANE_MIN_M / 2, inner + w / 2)]; // 좁은 길: 맞은편 차와 겹치지 않게
  return Array.from({ length: n }, (_, i) => inner + w * (i + 0.5));
}

export const MARK_CELL = 150; // m, 차선 점선과 횡단보도를 가까이서만 그리는 칸
const CELL_SPAN = 512;

export function markCell(x: number, z: number): number {
  const i = Math.floor(x / MARK_CELL) + CELL_SPAN / 2;
  const j = Math.floor(z / MARK_CELL) + CELL_SPAN / 2;
  return i * CELL_SPAN + j;
}

export function markCellOrigin(code: number): { x: number; z: number } {
  return {
    x: (Math.floor(code / CELL_SPAN) - CELL_SPAN / 2) * MARK_CELL,
    z: ((code % CELL_SPAN) - CELL_SPAN / 2) * MARK_CELL,
  };
}

// 그룹 materialIndex: 0은 늘 그리는 바탕, 1 + 2 × 칸 + (먼 대체면 1)
export const markGroup = (cell: number, far: boolean): number => 1 + cell * 2 + (far ? 1 : 0);

class MarkSink {
  private cells = new Map<number, [near: FlatBuilder, far: FlatBuilder]>();
  at(x: number, z: number): [FlatBuilder, FlatBuilder] {
    const c = markCell(x, z);
    let b = this.cells.get(c);
    if (!b) {
      b = [new FlatBuilder(), new FlatBuilder()];
      this.cells.set(c, b);
    }
    return b;
  }
  appendTo(B: FlatBuilder, groups: [number, number, number][]): void {
    for (const [cell, pair] of [...this.cells].sort((a, b) => a[0] - b[0])) {
      pair.forEach((b, k) => {
        const start = B.idx.length;
        B.append(b);
        if (B.idx.length > start)
          groups.push([start, B.idx.length - start, markGroup(cell, k === 1)]);
      });
    }
  }
}

const mixHex = (a: number, b: number, t: number): number =>
  new THREE.Color(a).lerp(new THREE.Color(b), t).getHex();

export const TERRAIN_STEP = 3; // m

const SLAB_STEP = 6; // m, 보도 윗면이 0.15 m 떠 있어 도로보다 성겨도 됨

const TERRAIN_TOL = 0.015; // m

export function terrainBreaks(h: readonly number[]): number[] {
  const out = [0];
  let i = 0;
  while (i < h.length - 1) {
    let j = i + 1;
    while (j + 1 < h.length) {
      const k = j + 1;
      const hi = h[i] as number;
      const hk = h[k] as number;
      let ok = true;
      for (let m = i + 1; m < k; m++) {
        if (Math.abs(hi + ((hk - hi) * (m - i)) / (k - i) - (h[m] as number)) > TERRAIN_TOL) {
          ok = false;
          break;
        }
      }
      if (!ok) break;
      j = k;
    }
    out.push(j);
    i = j;
  }
  return out;
}

function nearRange(x0: number, z0: number, x1: number, z1: number): boolean {
  return MOUNTAIN_RANGES.some((m) => x1 >= m.x0 && x0 <= m.x1 && z1 >= m.z0 && z0 <= m.z1);
}

function maxTerrainAlong(ax: number, az: number, bx: number, bz: number): number {
  if (!nearRange(Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz))) return 0;
  const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / TERRAIN_STEP));
  let m = 0;
  for (let i = 0; i <= n; i++)
    m = Math.max(m, terrainHeight(ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n));
  return m;
}

const raisedCache = new WeakMap<Road, boolean>();

function raised(r: Road): boolean {
  let v = raisedCache.get(r);
  if (v === undefined) {
    // 중심선만 보면 한쪽 가장자리만 산자락에 걸친 도로를 놓침
    const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z) || 1;
    const ox = (-(r.b.z - r.a.z) / len) * (r.width / 2);
    const oz = ((r.b.x - r.a.x) / len) * (r.width / 2);
    v =
      isHill(r) ||
      maxTerrainAlong(r.a.x + ox, r.a.z + oz, r.b.x + ox, r.b.z + oz) > 0 ||
      maxTerrainAlong(r.a.x - ox, r.a.z - oz, r.b.x - ox, r.b.z - oz) > 0;
    raisedCache.set(r, v);
  }
  return v;
}

export function roadHeight(r: Road, x: number, z: number): number {
  // 지면 메시는 지형을 성긴 칸의 직선으로 잇는다. 오목한 곳에서는 그 면이 지형보다 높아 도로를 덮으므로 그 위로 올린다
  return raised(r) ? Math.max(roadSurfaceY(x, z, r), groundMeshHeight(x, z) + ROAD_Y) : ROAD_Y;
}

// 끝이 상대 도로 면 안에서 멈춘 T자 교차도 교차로 본다(허용 폭은 m 단위로 상대 반폭 + 1)
function crossT(r: Road, o: Road): number | null {
  const { a, b } = r;
  const { a: c, b: d } = o;
  const rx = b.x - a.x;
  const rz = b.z - a.z;
  const sx = d.x - c.x;
  const sz = d.z - c.z;
  const den = rx * sz - rz * sx;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((c.x - a.x) * sz - (c.z - a.z) * sx) / den;
  const u = ((c.x - a.x) * rz - (c.z - a.z) * rx) / den;
  const tt = Math.max(0.02, (o.width / 2 + 1) / (Math.hypot(rx, rz) || 1));
  const tu = Math.max(0.02, (r.width / 2 + 1) / (Math.hypot(sx, sz) || 1));
  if (t < -tt || t > 1 + tt || u < -tu || u > 1 + tu) return null;
  return t;
}

const JOINT_COS = Math.cos((25 * Math.PI) / 180);

// 끝점을 맞대고 25° 안으로 꺾이면(둥글린 대로의 토막, 구역 경계에서 폭이 바뀌는 길) 교차가 아니라 이어지는 길이다. r의 어느 끝인지 돌려준다
export function joint(r: Road, o: Road): 'a' | 'b' | null {
  if (r.kind === 'alley' || o.kind === 'alley' || r.kind === 'stair' || o.kind === 'stair')
    return null;
  if (o.width === r.width && o.kind !== r.kind) return null;
  const rl = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z) || 1;
  const ol = Math.hypot(o.b.x - o.a.x, o.b.z - o.a.z) || 1;
  const cos = ((r.b.x - r.a.x) * (o.b.x - o.a.x) + (r.b.z - r.a.z) * (o.b.z - o.a.z)) / (rl * ol);
  const at = (p: Road['a'], q: Road['a']): boolean => Math.hypot(p.x - q.x, p.z - q.z) < 1;
  if (cos >= JOINT_COS && at(r.b, o.a)) return 'b';
  if (cos >= JOINT_COS && at(r.a, o.b)) return 'a';
  return null;
}

// 이음매 바깥쪽에 벌어지는 쐐기 틈을 아스팔트 삼각형으로 메운다
function jointWedge(B: FlatBuilder, r: Road, o: Road): void {
  const side = (s: Road, at: Road['a']): [number, number][] => {
    const l = Math.hypot(s.b.x - s.a.x, s.b.z - s.a.z) || 1;
    const px = (-(s.b.z - s.a.z) / l) * (s.width / 2);
    const pz = ((s.b.x - s.a.x) / l) * (s.width / 2);
    return [
      [at.x + px, at.z + pz],
      [at.x - px, at.z - pz],
    ];
  };
  const p = r.b;
  const y = (x: number, z: number): number => roadHeight(r, x, z); // 안쪽 겹침은 같은 색, 같은 법선이라 깜박임이 안 보인다
  const sr = side(r, p);
  const so = side(o, p);
  for (let k = 0; k < 2; k++) {
    const [ax, az] = sr[k] as [number, number];
    const [bx, bz] = so[k] as [number, number];
    const cw = (ax - p.x) * (bz - p.z) - (az - p.z) * (bx - p.x) > 0;
    const v = (x: number, z: number): [number, number, number] => [x, y(x, z), z];
    const tri: [number, number, number][] = cw
      ? [v(p.x, p.z), v(bx, bz), v(ax, az), v(ax, az)]
      : [v(p.x, p.z), v(ax, az), v(bx, bz), v(bx, bz)];
    B.quad(tri, ROAD.asphalt);
  }
}

export const taperLength = (narrow: number, wide: number): number => wide - narrow + 6; // m

// 좁은 길 끝을 넓은 길 폭까지 사다리꼴로 벌린다
function taper(B: FlatBuilder, r: Road, o: Road, end: 'a' | 'b'): number {
  const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
  const T = Math.min(len / 2, taperLength(r.width, o.width));
  const dx = (r.b.x - r.a.x) / len;
  const dz = (r.b.z - r.a.z) / len;
  const P = (s: number, l: number): [number, number, number] => {
    const x = r.a.x + dx * s - dz * l;
    const z = r.a.z + dz * s + dx * l;
    return [x, roadHeight(r, x, z), z];
  };
  const hn = r.width / 2;
  const hw = o.width / 2;
  if (end === 'b') B.quad([P(len - T, hn), P(len, hw), P(len, -hw), P(len - T, -hn)], ROAD.asphalt);
  else B.quad([P(0, hw), P(T, hn), P(T, -hn), P(0, -hw)], ROAD.asphalt);
  return T;
}

// 각도 θ에서 o의 폭은 r을 따라 w / sin θ, r의 반폭은 hw · cot θ만큼 더 덮음
export function crossingHalf(r: Road, o: Road): number {
  const rl = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z) || 1;
  const ol = Math.hypot(o.b.x - o.a.x, o.b.z - o.a.z) || 1;
  const cross = ((r.b.x - r.a.x) * (o.b.z - o.a.z) - (r.b.z - r.a.z) * (o.b.x - o.a.x)) / (rl * ol);
  const sin = Math.max(1e-3, Math.abs(cross));
  const cos = Math.sqrt(Math.max(0, 1 - sin * sin));
  return Math.min(rl, (o.width / 2 + (r.width / 2) * cos) / sin + 1);
}

function strip(
  B: FlatBuilder,
  r: Road,
  s0: number,
  s1: number,
  l0: number,
  l1: number,
  lift: number,
  hex: number,
): void {
  const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
  const dx = (r.b.x - r.a.x) / len;
  const dz = (r.b.z - r.a.z) / len;
  const m = roadMesh(r);
  const P = (s: number, l: number): [number, number, number] => [
    r.a.x + dx * s - dz * l,
    m.y(s, l) + lift,
    r.a.z + dz * s + dx * l,
  ];
  const st = [s0, ...m.s.filter((v) => v > s0 + 1e-6 && v < s1 - 1e-6), s1];
  for (let i = 1; i < st.length; i++) {
    const a = st[i - 1] as number;
    const b = st[i] as number;
    const n = Math.max(1, Math.ceil((m.sub((a + b) / 2) * (l1 - l0)) / r.width - 1e-9));
    for (let k = 0; k < n; k++) {
      const lo = l0 + ((l1 - l0) * k) / n;
      const hi = l0 + ((l1 - l0) * (k + 1)) / n;
      B.quad([P(a, hi), P(b, hi), P(b, lo), P(a, lo)], hex); // 대각선 (a, hi)–(b, lo): RoadMesh.y가 같은 삼각형으로 잰다
    }
  }
}

// strip이 남기는 정점의 s(m). 두 가장자리 모두 직선 보간에서 TERRAIN_TOL 안이다
export function stripStations(r: Road, s0: number, s1: number, l0: number, l1: number): number[] {
  const n = raised(r) ? Math.max(1, Math.ceil((s1 - s0) / TERRAIN_STEP)) : 1;
  const at = (i: number): number => s0 + ((s1 - s0) * i) / n;
  if (n <= 1) return [at(0), at(n)];
  const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
  const dx = (r.b.x - r.a.x) / len;
  const dz = (r.b.z - r.a.z) / len;
  const edge = (l: number): number[] =>
    Array.from({ length: n + 1 }, (_, i) => {
      const x = r.a.x + dx * at(i) - dz * l;
      const z = r.a.z + dz * at(i) + dx * l;
      return roadHeight(r, x, z);
    });
  const keep = new Set([...terrainBreaks(edge(l0)), ...terrainBreaks(edge(l1))]);
  return [...keep].sort((p, q) => p - q).map(at);
}

type HeightFn = (x: number, z: number, r: Road) => number;

const MAX_SUB = 24;

// 차도 면: 가로는 두 가장자리 사이 직선(실제 도로처럼 가로 경사가 곧다), 세로는 stripStations. 비틀린 칸은 가로로 sub(s)개로 나눠
// 삼각형과 이중선형 면의 차가 TERRAIN_TOL 안이다. y(s, l)은 그려진 삼각형 그대로의 높이(s: a에서 m, l: (-dz, dx) 쪽 m)
export interface RoadMesh {
  s: number[];
  y: (s: number, l: number) => number;
  sub: (s: number) => number;
}

const cellOf = (v: readonly number[], x: number): number => {
  let lo = 0;
  let hi = v.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((v[mid] as number) <= x) lo = mid;
    else hi = mid - 1;
  }
  return Math.max(0, lo);
};

export function roadMeshOf(r: Road, y: HeightFn = (x, z, o) => roadHeight(o, x, z)): RoadMesh {
  const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
  const hw = r.width / 2;
  const s = stripStations(r, 0, len, -hw, hw);
  const dx = (r.b.x - r.a.x) / len;
  const dz = (r.b.z - r.a.z) / len;
  const at = (v: number, l: number): number =>
    y(r.a.x + dx * v - dz * l, r.a.z + dz * v + dx * l, r);
  const yl = s.map((v) => at(v, -hw));
  const yr = s.map((v) => at(v, hw));
  const subs = s.slice(1).map((_, i) => {
    const twist = Math.abs(
      (yl[i] as number) + (yr[i + 1] as number) - (yr[i] as number) - (yl[i + 1] as number),
    );
    return Math.min(MAX_SUB, Math.max(1, Math.ceil(twist / (4 * TERRAIN_TOL))));
  });
  if (raised(r)) {
    const grid = Math.max(1, Math.ceil(r.width));
    s.forEach((v, i) => {
      const fs = new Set<number>();
      for (let j = 1; j < grid; j++) fs.add(j / grid);
      for (const n of [subs[i - 1] ?? 1, subs[i] ?? 1]) for (let k = 1; k < n; k++) fs.add(k / n);
      let up = 0; // 가로로 볼록한 비탈에서 곧은 단면이 지면 밑으로 들어가지 않게 단면째 올린다(비틀림은 그대로)
      for (const f of fs) {
        const lin = (yl[i] as number) + ((yr[i] as number) - (yl[i] as number)) * f;
        up = Math.max(up, at(v, -hw + 2 * hw * f) - lin);
      }
      yl[i] = (yl[i] as number) + up;
      yr[i] = (yr[i] as number) + up;
    });
  }
  const sub = (v: number): number => subs[Math.min(subs.length - 1, cellOf(s, v))] ?? 1;
  return {
    s,
    sub,
    y: (sv, lv) => {
      const i = cellOf(s, sv);
      const sa = s[i] as number;
      const sb = s[i + 1] ?? sa;
      const u = sb > sa ? Math.min(1, Math.max(0, (sv - sa) / (sb - sa))) : 0;
      const t = hw > 0 ? Math.min(1, Math.max(0, (lv + hw) / (2 * hw))) : 0;
      const n = subs[i] ?? 1;
      const k = Math.min(n - 1, Math.floor(t * n));
      const v = t * n - k;
      const at = (j: number, f: number): number => {
        const a = (yl[j] ?? yl[i]) as number;
        const b = (yr[j] ?? yr[i]) as number;
        return a + (b - a) * f;
      };
      const h00 = at(i, k / n);
      const h01 = at(i, (k + 1) / n);
      const h10 = at(i + 1, k / n);
      const h11 = at(i + 1, (k + 1) / n);
      return u + v >= 1
        ? h01 + u * (h11 - h01) + (1 - v) * (h10 - h11)
        : h00 + u * (h10 - h00) + v * (h01 - h00);
    },
  };
}

const meshCache = new WeakMap<Road, RoadMesh>();

function roadMesh(r: Road): RoadMesh {
  let m = meshCache.get(r);
  if (!m) meshCache.set(r, (m = roadMeshOf(r)));
  return m;
}

export function roadMeshY(r: Road, s: number, l: number): number {
  return roadMesh(r).y(s, l);
}

export interface TJunction {
  o: Road; // 끝이 r 차도 안에서 멈춘 길
  end: 'a' | 'b';
  r: Road;
  sm: number; // o 위 거리(m): 두 가장자리 중 r의 가까운 연석선에 먼저 닿는 곳
  sl: number; // o의 -반폭 가장자리가 연석선에 닿는 o 위 거리
  sr: number; // +반폭 쪽
  mouth: [number, number]; // r 위 거리(m): o의 면이 r 연석선에서 중심선까지 덮는 구간(차선 표시를 비운다)
  side: number; // ±1, o가 붙는 r의 쪽(l 부호)
}

const T_MIN_SIN = 0.3;

// o의 끝이 r 차도 안에서 멈추고 다른 끝은 r 밖이면 T자 교차다. o의 면은 r의 가까운 연석선에서 끊는다
export function tJunction(o: Road, r: Road): TJunction | null {
  const drives = (q: Road): boolean => q.kind === 'arterial' || q.kind === 'street';
  if (!drives(o) || !drives(r) || isHill(o) || isHill(r)) return null;
  if (joint(o, r) || joint(r, o)) return null;
  const lr = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
  const lo = Math.hypot(o.b.x - o.a.x, o.b.z - o.a.z);
  if (lr < 1 || lo < 1) return null;
  const ur = { x: (r.b.x - r.a.x) / lr, z: (r.b.z - r.a.z) / lr };
  const nr = { x: -ur.z, z: ur.x };
  const uo = { x: (o.b.x - o.a.x) / lo, z: (o.b.z - o.a.z) / lo };
  const no = { x: -uo.z, z: uo.x };
  const sin = uo.x * nr.x + uo.z * nr.z;
  if (Math.abs(sin) < T_MIN_SIN) return null;
  const hr = r.width / 2;
  const ho = o.width / 2;
  const lat = (p: Road['a']): number => (p.x - r.a.x) * nr.x + (p.z - r.a.z) * nr.z;
  const along = (p: Road['a']): number => (p.x - r.a.x) * ur.x + (p.z - r.a.z) * ur.z;
  for (const end of ['a', 'b'] as const) {
    const e = o[end];
    const other = end === 'a' ? o.b : o.a;
    if (Math.abs(lat(e)) > hr + 0.5 || Math.abs(lat(other)) <= hr + 1) continue;
    const se = along(e);
    if (se < ho / Math.abs(sin) + 2 || se > lr - ho / Math.abs(sin) - 2) continue;
    const side = Math.sign(lat(other));
    const base = (o.a.x - r.a.x) * nr.x + (o.a.z - r.a.z) * nr.z;
    const nn = no.x * nr.x + no.z * nr.z;
    const sAt = (l: number, at = side * hr): number => (at - base - l * nn) / sin;
    const sl = sAt(-ho);
    const sr = sAt(ho);
    if (Math.min(sl, sr) < 0 || Math.max(sl, sr) > lo) continue;
    const pr = (sv: number, l: number): number =>
      along({ x: o.a.x + uo.x * sv + no.x * l, z: o.a.z + uo.z * sv + no.z * l });
    const ms = [pr(sl, -ho), pr(sr, ho), pr(sAt(-ho, 0), -ho), pr(sAt(ho, 0), ho)]; // 차는 o의 끝(r 중심선)까지 간다
    return {
      o,
      end,
      r,
      sm: end === 'b' ? Math.min(sl, sr) : Math.max(sl, sr),
      sl,
      sr,
      mouth: [Math.min(...ms), Math.max(...ms)],
      side,
    };
  }
  return null;
}

// T자 끝: o의 면을 r의 연석선까지 비스듬히 자른 조각. 비탈에서는 strip과 같은 정점 줄로 나눠 면이 어긋나지 않는다
function teeEnd(B: FlatBuilder, t: TJunction, hex: number): void {
  const o = t.o;
  const len = Math.hypot(o.b.x - o.a.x, o.b.z - o.a.z);
  const dx = (o.b.x - o.a.x) / len;
  const dz = (o.b.z - o.a.z) / len;
  const m = roadMesh(o);
  const hw = o.width / 2;
  const P = (s: number, l: number): [number, number, number] => [
    o.a.x + dx * s - dz * l,
    m.y(s, l),
    o.a.z + dz * s + dx * l,
  ];
  const edge = (l: number): number => t.sl + ((t.sr - t.sl) * (l + hw)) / (2 * hw);
  const sub = m.sub((t.sm + (t.sl + t.sr) / 2) / 2);
  const n = sub * Math.max(1, Math.ceil(Math.abs(t.sl - t.sr) / TERRAIN_STEP / sub));
  for (let k = 0; k < n; k++) {
    const lo = -hw + (2 * hw * k) / n;
    const hi = -hw + (2 * hw * (k + 1)) / n;
    const eLo = edge(lo);
    const eHi = edge(hi);
    const b = t.end === 'b';
    const s0 = b ? Math.min(eLo, eHi) : Math.max(eLo, eHi); // 곧은 칸이 끝나는 곳
    const inner = Math.min(s0, t.sm);
    const outer = Math.max(s0, t.sm);
    const cols =
      outer - inner < 1e-6
        ? []
        : [inner, ...m.s.filter((v) => v > inner + 1e-6 && v < outer - 1e-6), outer];
    for (let i = 1; i < cols.length; i++) {
      const p = cols[i - 1] as number;
      const q = cols[i] as number;
      B.quad([P(p, hi), P(q, hi), P(q, lo), P(p, lo)], hex);
    }
    if (Math.abs(eLo - eHi) < 1e-6) continue;
    const farLo = b ? eLo > eHi : eLo < eHi;
    const far = farLo ? eLo : eHi;
    const p = Math.min(s0, far);
    const q = Math.max(s0, far);
    if (farLo && b) B.quad([P(p, hi), P(p, hi), P(q, lo), P(p, lo)], hex);
    else if (b) B.quad([P(p, hi), P(q, hi), P(p, lo), P(p, lo)], hex);
    else if (farLo) B.quad([P(q, hi), P(q, hi), P(q, lo), P(p, lo)], hex);
    else B.quad([P(p, hi), P(q, hi), P(q, lo), P(q, lo)], hex);
  }
}

export function buildRoads(L: Layout): THREE.BufferGeometry {
  const B = new FlatBuilder();
  const marks = new MarkSink();
  const zebraFar = mixHex(ROAD.asphalt, ROAD.markWhite, 0.5); // 0.6 m 줄, 1.2 m 간격
  const dashFar = mixHex(ROAD.asphalt, ROAD.markWhite, 0.35); // 3 m 점선, 8~9 m 간격
  const roads = L.roads.filter((r) => r.kind !== 'stair');
  const crossBounds = (r: Road): Bounds =>
    segmentBounds(r.a, r.b, 0.03 * Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z) + 1);
  const grid = new GridHash();
  roads.forEach((r, id) => grid.insert(id, crossBounds(r)));
  const wide = new GridHash();
  roads.forEach((r, id) => wide.insert(id, segmentBounds(r.a, r.b, r.width / 2 + 1)));
  const tees = new Map<Road, TJunction[]>(); // o와 r 둘 다에서 찾는다
  for (const o of roads) {
    for (const end of [o.a, o.b]) {
      for (const id of wide.query({ minX: end.x, minZ: end.z, maxX: end.x, maxZ: end.z })) {
        const r = roads[id];
        if (!r || r === o) continue;
        const t = tJunction(o, r);
        if (!t || (t.end === 'a' ? o.a : o.b) !== end) continue;
        for (const k of [o, r]) {
          const list = tees.get(k);
          if (list) list.push(t);
          else tees.set(k, [t]);
        }
      }
    }
  }
  for (const r of roads) {
    const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
    if (len < 0.5) continue;
    const hw = r.width / 2;
    const color = r.kind === 'alley' ? ROAD.alley : ROAD.asphalt;
    const own = (tees.get(r) ?? []).filter((t) => t.o === r);
    const tA = own.find((t) => t.end === 'a');
    const tB = own.find((t) => t.end === 'b');
    strip(B, r, tA ? tA.sm : 0, tB ? tB.sm : len, -hw, hw, 0, color);
    for (const t of own) teeEnd(B, t, color);
    if (r.kind === 'alley' || isHill(r)) continue;
    const mouths = (tees.get(r) ?? []).filter((t) => t.r === r);

    const crossings: { t: number; half: number }[] = [];
    let joinA = false;
    let joinB = false;
    let edgeA = 0;
    let edgeB = 0;
    for (const id of grid.query(crossBounds(r))) {
      const o = roads[id];
      if (!o || o === r || o.kind === 'alley') continue;
      const j = joint(r, o);
      if (j) {
        if (j === 'a') joinA = true;
        else joinB = true;
        if (o.width > r.width) {
          const T = taper(B, r, o, j);
          if (j === 'a') edgeA = T;
          else edgeB = T;
        } else if (j === 'b' && o.width === r.width) jointWedge(B, r, o);
        continue;
      }
      if (mouths.some((m) => m.o === o)) continue;
      const t = crossT(r, o);
      if (t !== null) crossings.push({ t, half: crossingHalf(r, o) });
    }
    const spans = (iv: [number, number][]): [number, number][] => {
      const free: [number, number][] = [];
      let cur = 0;
      for (const [a, b] of iv) {
        if (a * len > cur) free.push([cur, a * len]);
        cur = Math.max(cur, b * len);
      }
      if (cur < len) free.push([cur, len]);
      return free.filter(([f0, f1]) => f1 - f0 >= 6);
    };
    // T자 입구에서 건널목과 중앙선은 입구 전체에서 끊고, 차로 점선과 가장자리 선은 곁길 쪽만 끊는다
    const mouthIv = (side: number): { t: number; half: number }[] =>
      mouths
        .filter((m) => m.side === side)
        .map((m) => ({
          t: (m.mouth[0] + m.mouth[1]) / 2 / len,
          half: (m.mouth[1] - m.mouth[0]) / 2 + 1,
        }));
    const lift = 0.03;
    const markRange = (f0: number, f1: number): [number, number] => [
      f0 + (f0 === 0 && joinA ? 0 : 4.5),
      f1 - (f1 === len && joinB ? 0 : 4.5),
    ];
    const dashes = (lane: number, step: number, m0: number, m1: number): void => {
      let from = -1;
      let to = -1;
      let farB: FlatBuilder | null = null;
      const flush = (): void => {
        if (farB && to > from) strip(farB, r, from, to, lane - 0.075, lane + 0.075, lift, dashFar);
      };
      for (let s = m0; s < m1 - 3; s += step) {
        const t = (s + 1.5) / len;
        const [near, far] = marks.at(r.a.x + (r.b.x - r.a.x) * t, r.a.z + (r.b.z - r.a.z) * t);
        strip(near, r, s, s + 3, lane - 0.075, lane + 0.075, lift, ROAD.markWhite);
        if (far !== farB) {
          flush();
          farB = far;
          from = s;
        }
        to = s + 3;
      }
      flush();
    };
    const arterial = r.kind === 'arterial';
    const all = [...crossings, ...mouthIv(-1), ...mouthIv(1)];
    for (const [f0, f1] of spans(mergeIntervals(all, len))) {
      const zebra = r.kind === 'arterial' || r.kind === 'street';
      for (const [edge, dir] of [
        [f0, 1],
        [f1, -1],
      ] as const) {
        if (!zebra || edge <= 0.01 || edge >= len - 0.01) continue;
        const z0 = edge + dir * 0.6;
        const z1 = edge + dir * 3.6;
        const [s0, s1] = [Math.min(z0, z1), Math.max(z0, z1)];
        const t = (s0 + s1) / 2 / len;
        const [near, far] = marks.at(r.a.x + (r.b.x - r.a.x) * t, r.a.z + (r.b.z - r.a.z) * t);
        let last = -hw + 0.8;
        for (let l = -hw + 0.8; l < hw - 0.8; l += 1.2) {
          strip(near, r, s0, s1, l, l + 0.6, lift, ROAD.markWhite);
          last = l + 0.6;
        }
        if (last > -hw + 0.8) strip(far, r, s0, s1, -hw + 0.8, last, lift, zebraFar);
      }
      const [m0, m1] = markRange(f0, f1);
      if (m1 - m0 < 2) continue;
      if (arterial) {
        strip(B, r, m0, m1, -0.35, -0.2, lift, ROAD.markYellow);
        strip(B, r, m0, m1, 0.2, 0.35, lift, ROAD.markYellow);
      } else {
        dashes(0, 8, m0, m1);
      }
    }
    const lanes = roadLanes(r.width, arterial);
    for (const side of [-1, 1]) {
      for (const [f0, f1] of spans(mergeIntervals([...crossings, ...mouthIv(side)], len))) {
        const [m0, m1] = markRange(f0, f1);
        if (m1 - m0 < 2) continue;
        for (let k = 1; k < lanes.length; k++)
          dashes((side * ((lanes[k - 1] as number) + (lanes[k] as number))) / 2, 9, m0, m1);
        const e0 = Math.max(m0, f0 === 0 ? edgeA : 0); // 벌어지는 구간에는 가장자리 선을 긋지 않는다
        const e1 = Math.min(m1, f1 === len ? len - edgeB : len);
        if (e1 - e0 > 1) {
          if (side > 0) strip(B, r, e0, e1, hw - 0.55, hw - 0.4, lift, ROAD.markWhite);
          else strip(B, r, e0, e1, -hw + 0.4, -hw + 0.55, lift, ROAD.markWhite);
        }
      }
    }
  }
  for (const s of L.taxiStands) taxiBay(B, marks, L.roads[s.roadId] as Road, s);
  const groups: [number, number, number][] = [[0, B.idx.length, 0]];
  marks.appendTo(B, groups);
  const g = B.build();
  for (const [start, count, m] of groups) g.addGroup(start, count, m);
  return g;
}

const BAY_LINE = 0.12; // m

// 보도를 파낸 승강장 바닥과 칸 선. 보도 판 쪽 턱은 notchedSlab이 만든다
function taxiBay(B: FlatBuilder, marks: MarkSink, r: Road, t: TaxiStand): void {
  const near = (r.width / 2) * t.dir;
  const far = (r.width / 2 + t.depth) * t.dir;
  const [l0, l1] = [Math.min(near, far), Math.max(near, far)];
  const s0 = t.s - t.length / 2;
  const s1 = t.s + t.length / 2;
  strip(B, r, s0, s1, l0, l1, 0, ROAD.asphalt);
  const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
  const [ux, uz] = [(r.b.x - r.a.x) / len, (r.b.z - r.a.z) / len];
  const P = (s: number, l: number): [number, number, number] => {
    const [x, z] = [r.a.x + ux * s - uz * l, r.a.z + uz * s + ux * l];
    return [x, roadHeight(r, x, z), z];
  };
  for (const e of [-1, 1]) {
    const s = t.s + (e * t.length) / 2;
    const [inner, tip, back] = [P(s, near), P(s + e * t.taper, near), P(s, far)];
    if (e * t.dir > 0) B.quad([inner, back, tip, tip], ROAD.asphalt);
    else B.quad([inner, tip, back, back], ROAD.asphalt);
  }
  const [nearMarks] = marks.at(t.x, t.z);
  const lift = 0.03;
  const step = t.length / t.bays;
  for (let k = 0; k <= t.bays; k++) {
    const s = Math.min(s1 - BAY_LINE, Math.max(s0, s0 + step * k - BAY_LINE / 2));
    strip(nearMarks, r, s, s + BAY_LINE, l0, l1, lift, ROAD.markYellow);
  }
  const edge = far - (t.dir * BAY_LINE) / 2 - t.dir * 0.1;
  strip(nearMarks, r, s0, s1, edge - BAY_LINE / 2, edge + BAY_LINE / 2, lift, ROAD.markYellow);
}

export type PaveRect = { x0: number; x1: number; z0: number; z1: number };

const PAVE_GAP = 0.05; // m, 보도 판과 차도 가장자리 사이

// 보도 판이 깔리는 블록과 그 판(블록 좌표). buildSidewalks와 보행자가 같은 판을 쓴다
export function pavedBlocks(
  L: Pick<Layout, 'blocks' | 'buildings' | 'roads'>,
): { block: Block; rect: PaveRect }[] {
  const roads = L.roads.filter((r) => r.kind !== 'alley' && r.kind !== 'stair');
  const grid = new GridHash();
  roads.forEach((r, id) => grid.insert(id, segmentBounds(r.a, r.b, r.width / 2)));
  const out: { block: Block; rect: PaveRect }[] = [];
  for (const block of L.blocks) {
    // 궁궐 마당은 palace.ts가 포장하므로 보도 슬래브로 덮으면 안 됨
    if (
      block.district === 'hillside' ||
      block.district === 'riverside' ||
      block.district === 'palace'
    )
      continue;
    const walk = SIDEWALK[block.district];
    if (walk === undefined) continue;
    let rect: PaveRect | null;
    if (block.open)
      rect = { x0: -block.w / 2, x1: block.w / 2, z0: -block.d / 2, z1: block.d / 2 }; // 빈터는 통째로 포장하고 plazas.ts가 위를 채운다
    else {
      if (block.buildingIds.length === 0) continue;
      rect = paveRect(
        block,
        block.buildingIds.map((id) => L.buildings[id]).filter((b): b is BuildingSpec => !!b),
        walk,
      );
    }
    if (!rect) continue;
    const e = Math.hypot(Math.max(-rect.x0, rect.x1), Math.max(-rect.z0, rect.z1));
    const near = grid
      .query({ minX: block.x - e, minZ: block.z - e, maxX: block.x + e, maxZ: block.z + e })
      .map((id) => roads[id] as Road);
    rect = clipToRoads(block, rect, near);
    if (rect) out.push({ block, rect });
  }
  return out;
}

export function buildSidewalks(L: Layout): THREE.BufferGeometry {
  const B = new FlatBuilder();
  for (const { block, rect } of pavedBlocks(L)) {
    const cuts = L.taxiStands
      .map((t) => bayCut(block, rect, t, L.roads[t.roadId] as Road))
      .filter((c): c is BayCut => c !== null);
    if (cuts.length) notchedSlab(B, block, rect, cuts);
    else slab(B, block, rect);
  }
  return B.build();
}

interface BayCut {
  cx: number; // 블록 좌표
  cz: number;
  alongX: boolean; // 줄 방향이 블록의 x축인지
  out: 1 | -1; // 차도에서 보도 쪽
  half: number; // m, 칸 줄의 반길이
  taper: number;
  depth: number;
}

// 차도 가장자리(v = 0)에서 depth까지 좁아지는 사다리꼴 안인지
function inBay(c: BayCut, x: number, z: number): boolean {
  const u = Math.abs(c.alongX ? x - c.cx : z - c.cz);
  const v = (c.alongX ? z - c.cz : x - c.cx) * c.out + c.depth / 2;
  return v < c.depth && u < c.half + c.taper * (1 - v / c.depth);
}

// 승강장은 판과 나란하다(taxiStands.ts)
function bayCut(block: Block, r: PaveRect, t: TaxiStand, road: Road): BayCut | null {
  const p = toLocal(t.x - block.x, t.z - block.z, block.rotY);
  const alongX = Math.abs(Math.cos(t.rotY - block.rotY)) > 0.5;
  const hu = t.length / 2 + t.taper;
  const hx = alongX ? hu : t.depth / 2;
  const hz = alongX ? t.depth / 2 : hu;
  if (p.x + hx <= r.x0 || p.x - hx >= r.x1 || p.z + hz <= r.z0 || p.z - hz >= r.z1) return null;
  const n = toLocal(-(road.b.z - road.a.z) * t.dir, (road.b.x - road.a.x) * t.dir, block.rotY);
  return {
    cx: p.x,
    cz: p.z,
    alongX,
    out: (alongX ? n.z : n.x) > 0 ? 1 : -1,
    half: t.length / 2,
    taper: t.taper,
    depth: t.depth,
  };
}

type P2 = readonly [x: number, z: number];

// 볼록 다각형에서 f >= 0인 쪽만 남긴다
function clipHalf(poly: readonly P2[], f: (p: P2) => number): P2[] {
  const out: P2[] = [];
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length] as P2;
    const [a, b] = [f(p), f(q)];
    if (a >= 0) out.push(p);
    if (a * b < -1e-12) {
      const t = a / (a - b);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  });
  return out;
}

// 평지의 판에서 승강장을 파낸다. 파낸 줄로 판 전체를 나눠 T자 접합 틈이 없다
function notchedSlab(B: FlatBuilder, block: Block, r: PaveRect, cuts: readonly BayCut[]): void {
  const xs = [r.x0, r.x1];
  const zs = [r.z0, r.z1];
  for (const k of cuts) {
    const [us, vs, cu, cv] = k.alongX ? [xs, zs, k.cx, k.cz] : [zs, xs, k.cz, k.cx];
    us.push(cu - k.half - k.taper, cu - k.half, cu + k.half, cu + k.half + k.taper);
    vs.push(cv + (k.out * k.depth) / 2);
  }
  const lines = (v: number[], lo: number, hi: number): number[] =>
    [...new Set(v)].filter((q) => q >= lo && q <= hi).sort((a, b) => a - b);
  const X = lines(xs, r.x0, r.x1);
  const Z = lines(zs, r.z0, r.z1);
  const c = Math.cos(block.rotY);
  const s = Math.sin(block.rotY);
  const V = ([x, z]: P2, y: number): [number, number, number] => [
    block.x + c * x + s * z,
    y,
    block.z - s * x + c * z,
  ];
  const solid = (x: number, z: number): boolean =>
    x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1 && !cuts.some((k) => inBay(k, x, z));
  const H = SIDEWALK_H;
  for (let i = 1; i < X.length; i++) {
    for (let k = 1; k < Z.length; k++) {
      const [x0, x1] = [X[i - 1] as number, X[i] as number];
      const [z0, z1] = [Z[k - 1] as number, Z[k] as number];
      let poly: P2[] = [
        [x0, z1],
        [x1, z1],
        [x1, z0],
        [x0, z0],
      ];
      const mx = (x0 + x1) / 2;
      const mz = (z0 + z1) / 2;
      for (const q of cuts) {
        const v = (q.alongX ? mz - q.cz : mx - q.cx) * q.out + q.depth / 2;
        const u = Math.abs(q.alongX ? mx - q.cx : mz - q.cz);
        if (v > q.depth || u > q.half + q.taper) continue;
        poly = clipHalf(poly, ([x, z]) => {
          const pu = Math.abs(q.alongX ? x - q.cx : z - q.cz);
          const pv = (q.alongX ? z - q.cz : x - q.cx) * q.out + q.depth / 2;
          return u < q.half ? -1 : pu - q.half - q.taper * (1 - pv / q.depth);
        });
      }
      if (poly.length < 3) continue;
      for (let m = 1; m < poly.length - 1; m += 2) {
        const [a, b, d] = [poly[0], poly[m], poly[m + 1]] as [P2, P2, P2];
        B.quad([V(a, H), V(b, H), V(d, H), V(poly[m + 2] ?? d, H)], ROAD.pavement);
      }
      poly.forEach((a, m) => {
        const b = poly[(m + 1) % poly.length] as P2;
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (l < 1e-6) return;
        const nx = -(b[1] - a[1]) / l;
        const nz = (b[0] - a[0]) / l;
        if (solid((a[0] + b[0]) / 2 + nx * 0.01, (a[1] + b[1]) / 2 + nz * 0.01)) return;
        const n: [number, number, number] = [c * nx + s * nz, 0, -s * nx + c * nz];
        B.quad([V(a, 0), V(b, 0), V(b, H), V(a, H)], ROAD.curb, n);
      });
    }
  }
}

// 블록 좌표의 사각형과 도로 차도(폭 + PAVE_GAP)가 겹치는지(분리축 검사)
function hitsRoad(
  block: Pick<Block, 'x' | 'z' | 'rotY'>,
  r: PaveRect,
  road: Pick<Road, 'a' | 'b' | 'width'>,
): boolean {
  const a = toLocal(road.a.x - block.x, road.a.z - block.z, block.rotY);
  const b = toLocal(road.b.x - block.x, road.b.z - block.z, block.rotY);
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  if (len < 1e-6) return false;
  const ux = (b.x - a.x) / len;
  const uz = (b.z - a.z) / len;
  const cx = (a.x + b.x) / 2;
  const cz = (a.z + b.z) / 2;
  const hl = len / 2;
  const hw = road.width / 2 + PAVE_GAP;
  const rx = (r.x0 + r.x1) / 2;
  const rz = (r.z0 + r.z1) / 2;
  const ex = (r.x1 - r.x0) / 2;
  const ez = (r.z1 - r.z0) / 2;
  const axes: [number, number, number, number][] = [
    [1, 0, ex, hl * Math.abs(ux) + hw * Math.abs(uz)],
    [0, 1, ez, hl * Math.abs(uz) + hw * Math.abs(ux)],
    [ux, uz, ex * Math.abs(ux) + ez * Math.abs(uz), hl],
    [-uz, ux, ex * Math.abs(uz) + ez * Math.abs(ux), hw],
  ];
  for (const [nx, nz, pr, pq] of axes)
    if (Math.abs((cx - rx) * nx + (cz - rz) * nz) >= pr + pq - 1e-9) return false;
  return true;
}

const CLIP_ITER = 24;

// 보도 판이 차도를 덮으면 겹치는 도로마다 변 하나를 가장 적게 줄여 비킨다. 블록 밖으로 나온 링과 블록을 가로지르지 않는 도로만 해당
export function clipToRoads(
  block: Pick<Block, 'x' | 'z' | 'rotY'>,
  rect: PaveRect,
  roads: readonly Pick<Road, 'a' | 'b' | 'width'>[],
): PaveRect | null {
  let r = { ...rect };
  for (const road of roads) {
    if (!hitsRoad(block, r, road)) continue;
    let best: PaveRect | null = null;
    let bestLoss = Infinity;
    for (const side of ['x0', 'x1', 'z0', 'z1'] as const) {
      const span = side[0] === 'x' ? r.x1 - r.x0 : r.z1 - r.z0;
      const dir = side[1] === '0' ? 1 : -1;
      const at = (d: number): PaveRect => ({ ...r, [side]: r[side] + dir * d });
      if (hitsRoad(block, at(span - 1), road)) continue;
      let lo = 0;
      let hi = span - 1;
      for (let i = 0; i < CLIP_ITER; i++) {
        const mid = (lo + hi) / 2;
        if (hitsRoad(block, at(mid), road)) lo = mid;
        else hi = mid;
      }
      const loss = hi * (side[0] === 'x' ? r.z1 - r.z0 : r.x1 - r.x0);
      if (loss < bestLoss) {
        bestLoss = loss;
        best = at(hi);
      }
    }
    if (!best) return null;
    r = best;
  }
  return r.x1 - r.x0 > 1 && r.z1 - r.z0 > 1 ? r : null;
}

export function paveRect(
  block: Pick<Block, 'x' | 'z' | 'w' | 'd' | 'rotY'>,
  buildings: readonly Pick<BuildingSpec, 'x' | 'z' | 'w' | 'd' | 'rotY'>[],
  walk: number,
): PaveRect | null {
  if (buildings.length === 0) return null;
  let x0 = -block.w / 2;
  let x1 = block.w / 2;
  let z0 = -block.d / 2;
  let z1 = block.d / 2;
  for (const b of buildings) {
    for (const [sx, sz] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const) {
      const c = Math.cos(b.rotY);
      const s = Math.sin(b.rotY);
      const lx = (sx * b.w) / 2;
      const lz = (sz * b.d) / 2;
      const wx = b.x + c * lx + s * lz;
      const wz = b.z - s * lx + c * lz;
      const p = toLocal(wx - block.x, wz - block.z, block.rotY);
      x0 = Math.min(x0, p.x);
      x1 = Math.max(x1, p.x);
      z0 = Math.min(z0, p.z);
      z1 = Math.max(z1, p.z);
    }
  }
  const r = { x0: x0 - walk, x1: x1 + walk, z0: z0 - walk, z1: z1 + walk };
  return r.x1 - r.x0 > 1 && r.z1 - r.z0 > 1 ? r : null;
}

function slab(B: FlatBuilder, block: Block, r: PaveRect): void {
  const c = Math.cos(block.rotY);
  const s = Math.sin(block.rotY);
  const wx = (lx: number, lz: number): number => block.x + c * lx + s * lz;
  const wz = (lx: number, lz: number): number => block.z - s * lx + c * lz;
  const corners: [number, number][] = [
    [r.x0, r.z1],
    [r.x1, r.z1],
    [r.x1, r.z0],
    [r.x0, r.z0],
  ];
  let up = 0;
  for (let i = 0; i < 4; i++) {
    const [ax, az] = corners[i] as [number, number];
    const [bx, bz] = corners[(i + 1) % 4] as [number, number];
    up = Math.max(up, maxTerrainAlong(wx(ax, az), wz(ax, az), wx(bx, bz), wz(bx, bz)));
  }
  up = Math.max(up, terrainHeight(block.x, block.z));
  // 산자락 격자는 모든 행과 열에서 같은 꺾임 위치를 써야 T자 접합 틈이 생기지 않음
  const ground = up > 0 ? (x: number, z: number): number => terrainHeight(x, z) : (): number => 0;
  const nx = up > 0 ? Math.max(1, Math.ceil((r.x1 - r.x0) / SLAB_STEP)) : 1;
  const nz = up > 0 ? Math.max(1, Math.ceil((r.z1 - r.z0) / SLAB_STEP)) : 1;
  const lxAt = (i: number): number => r.x0 + ((r.x1 - r.x0) * i) / nx;
  const lzAt = (k: number): number => r.z0 + ((r.z1 - r.z0) * k) / nz;
  const H: number[][] = [];
  for (let k = 0; k <= nz; k++) {
    const row: number[] = [];
    for (let i = 0; i <= nx; i++) {
      const lx = lxAt(i);
      const lz = lzAt(k);
      row.push(ground(wx(lx, lz), wz(lx, lz)));
    }
    H.push(row);
  }
  const xs = new Set<number>();
  const zs = new Set<number>();
  for (const row of H) for (const i of terrainBreaks(row)) xs.add(i);
  for (let i = 0; i <= nx; i++)
    for (const k of terrainBreaks(H.map((row) => row[i] as number))) zs.add(k);
  const xi = [...xs].sort((a, b) => a - b);
  const zi = [...zs].sort((a, b) => a - b);
  const y = SIDEWALK_H;
  const V = (i: number, k: number, dy: number): [number, number, number] => {
    const lx = lxAt(i);
    const lz = lzAt(k);
    return [wx(lx, lz), ((H[k] as number[])[i] as number) + dy, wz(lx, lz)];
  };
  for (let a = 1; a < xi.length; a++) {
    for (let b = 1; b < zi.length; b++) {
      const i0 = xi[a - 1] as number;
      const i1 = xi[a] as number;
      const k0 = zi[b - 1] as number;
      const k1 = zi[b] as number;
      B.quad([V(i0, k1, y), V(i1, k1, y), V(i1, k0, y), V(i0, k0, y)], ROAD.pavement);
    }
  }
  const edges: { pts: [number, number][]; n: [number, number] }[] = [
    { pts: xi.map((i) => [i, nz]), n: [0, 1] },
    { pts: [...zi].reverse().map((k) => [nx, k]), n: [1, 0] },
    { pts: [...xi].reverse().map((i) => [i, 0]), n: [0, -1] },
    { pts: zi.map((k) => [0, k]), n: [-1, 0] },
  ];
  for (const e of edges) {
    const n: [number, number, number] = [c * e.n[0] + s * e.n[1], 0, -s * e.n[0] + c * e.n[1]];
    for (let j = 1; j < e.pts.length; j++) {
      const [ia, ka] = e.pts[j - 1] as [number, number];
      const [ib, kb] = e.pts[j] as [number, number];
      B.quad([V(ia, ka, 0), V(ib, kb, 0), V(ib, kb, y), V(ia, ka, y)], ROAD.curb, n);
    }
  }
}
