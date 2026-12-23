import { MOUNTAIN_RANGES, ROAD_Y, roadSurfaceY, terrainHeight } from '../city/layout';
import { SIDEWALK } from '../city/constants';
import { toLocal } from '../city/math';
import { GridHash, segmentBounds } from '../city/spatial';
import type { Block, BuildingSpec, Layout, Road } from '../city/types';
import { groundMeshHeight } from '../terrain/groundMesh';

export { ROAD_Y };

export const SIDEWALK_H = 0.15;

export const isHill = (r: Road): boolean => r.district === 'hillside';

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

export const TERRAIN_STEP = 3; // m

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

export function maxTerrainAlong(ax: number, az: number, bx: number, bz: number): number {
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

export const taperLength = (narrow: number, wide: number): number => wide - narrow + 6; // m

// 각도 θ에서 o의 폭은 r을 따라 w / sin θ, r의 반폭은 hw · cot θ만큼 더 덮음
export function crossingHalf(r: Road, o: Road): number {
  const rl = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z) || 1;
  const ol = Math.hypot(o.b.x - o.a.x, o.b.z - o.a.z) || 1;
  const cross = ((r.b.x - r.a.x) * (o.b.z - o.a.z) - (r.b.z - r.a.z) * (o.b.x - o.a.x)) / (rl * ol);
  const sin = Math.max(1e-3, Math.abs(cross));
  const cos = Math.sqrt(Math.max(0, 1 - sin * sin));
  return Math.min(rl, (o.width / 2 + (r.width / 2) * cos) / sin + 1);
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

export function roadMesh(r: Road): RoadMesh {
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
