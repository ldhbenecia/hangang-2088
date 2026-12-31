import {
  AreaKind,
  GROUND_SAMPLES,
  GROUND_STEP,
  NodeFlag,
  RoadFlag,
  RoadKind,
  Sidewalk,
  TILE_SIZE,
  UNIT,
  groundAt,
  type WorldTile,
} from '../format';
import { piersOf, type Lane } from './bridge';
import { splitOnGrid, triangulate } from '../polygon';
import { POLE_GAP, boulevard, type Profile } from './profile';
import { Mark, Surface } from './surfaces';

interface Bounds {
  min: [number, number, number];
  max: [number, number, number];
}

export interface GroundMesh {
  position: Float32Array; // 타일 원점 기준 m
  normal: Int8Array; // 정규화, 4개씩(마지막은 비움)
  aRoad: Int16Array; // 1/16 m: 중심선에서 옆으로, 앞 끝에서, 뒤 끝에서, 차도 반폭. 끝은 교차로 바깥부터 잰다. 물은 물가까지의 거리, 한강이 기슭을 타고 솟은 높이
  aMat: Uint8Array; // 바닥 종류, 층(클수록 위), 표시(Mark), 차로 수
  index: Uint32Array;
  water: Uint32Array; // 물만 따로 그리는 index. 정점은 땅과 함께 쓴다
  waterCoarse: number; // water의 앞 몇 개까지가 멀리서도 그리는 것인가. 나머지는 작은 못이다
  waterBounds: Bounds; // 물이 없으면 비어 있다(min이 max보다 크다)
  coarse: number; // index의 앞 몇 개까지가 멀리서도 그리는 것인가(지형, 넓은 면, 차도)
  bounds: Bounds;
}

export const groundBuffers = (m: GroundMesh): ArrayBuffer[] =>
  [m.position, m.normal, m.aRoad, m.aMat, m.index, m.water].map((a) => a.buffer as ArrayBuffer);

export const ROAD_UNIT = 1 / 16; // m
const LAYER_LIFT = 0.0006; // m, 층마다 조금 띄운다. 나머지는 셰이더의 깊이 치우침이 맡는다
const L_WALK_JOINT = 39; // 보도의 마디를 메우는 원. 띠와 같은 층이면 깊이가 다툰다
const L_WALK = 40;
const L_PATH = 50; // 종류 번호가 작은(큰) 길이 위로 온다
const SUBLAYERS = 8; // 같은 종류끼리 겹친 길(나란한 두 차도)도 층이 갈리게
const L_BRIDGE = 200;
const L_CROSSING = 210;
const DECK = 1.4; // m, 다리 상판 두께
const PARAPET = 0.9; // m
const GLOW_LINE = 0.4; // m, 상판 옆면을 따라가는 빛 줄의 폭. 강 건너에서도 보이게 굵다
const PIER = 0.9; // m, 교각 기둥 폭의 절반
const FOOTING = 3; // m, 교각이 땅과 강바닥 밑으로 들어가는 깊이
const SKIRT = 60; // m, 먼 땅의 성긴 격자가 타일 가장자리보다 낮을 때 벌어지는 틈을 가린다
const SMALL_AREA = 900; // m², 이보다 작은 면은 멀리서 그리지 않는다
const STUB = 12; // m, 큰길끼리의 두 마디 사이가 이보다 짧으면 교차로의 속이다
const CLEAR = 3; // m, 교차로에서 이만큼 떨어져 가드와 폴을 세운다
const GUARD = 8; // m, 가드 한 토막
const POLE = 7.5; // m
const DISC = 12; // 마디를 채우는 원의 변 수

type Box = readonly [x0: number, z0: number, x1: number, z1: number];

// 겹치는 상자끼리 다른 번호를 준다. 번호가 모자라면 가장 덜 겹치는 것을 쓴다
export function spread(boxes: readonly (Box | null)[], count: number): number[] {
  const out: number[] = [];
  boxes.forEach((b, i) => {
    const used = new Array<number>(count).fill(0);
    for (let j = 0; b && j < i; j++) {
      const o = boxes[j];
      if (o && b[0] < o[2] && o[0] < b[2] && b[1] < o[3] && o[1] < b[3]) {
        const k = out[j] ?? 0;
        used[k] = (used[k] ?? 0) + 1;
      }
    }
    out.push(used.indexOf(Math.min(...used)));
  });
  return out;
}

// 바닥 윗면이 지형에서 뜬 높이(m). 그 위에 서는 것이 발을 맞춘다. kind는 RoadKind나 AreaKind
export function surfaceLift(what: 'road' | 'sidewalk' | 'crossing' | 'area', kind = 0): number {
  const layer = {
    road: L_PATH + (RoadKind.steps - kind) * SUBLAYERS + SUBLAYERS - 1,
    sidewalk: L_WALK + SUBLAYERS - 1,
    crossing: L_CROSSING,
    area: kind,
  }[what];
  return layer * LAYER_LIFT;
}

const WALK_WIDTH: Partial<Record<number, number>> = {
  [RoadKind.trunk]: 4,
  [RoadKind.primary]: 5,
  [RoadKind.secondary]: 4,
  [RoadKind.tertiary]: 3,
  [RoadKind.busway]: 3,
};

const AREA_SURFACE: Partial<Record<number, number>> = {
  [AreaKind.campus]: Surface.concrete,
  [AreaKind.railway]: Surface.gravel,
  [AreaKind.construction]: Surface.soil,
  [AreaKind.farmland]: Surface.soil,
  [AreaKind.cemetery]: Surface.grass,
  [AreaKind.park]: Surface.grass,
  [AreaKind.heritage]: Surface.soil,
  [AreaKind.forest]: Surface.forest,
  [AreaKind.scrub]: Surface.forest,
  [AreaKind.grass]: Surface.grass,
  [AreaKind.garden]: Surface.grass,
  [AreaKind.sand]: Surface.soil,
  [AreaKind.rock]: Surface.gravel,
  [AreaKind.parking]: Surface.asphaltOld,
  [AreaKind.plaza]: Surface.granite,
  [AreaKind.pitch]: Surface.pitch,
  [AreaKind.playground]: Surface.pitch,
  [AreaKind.water]: Surface.water,
  [AreaKind.river]: Surface.water,
  [AreaKind.pool]: Surface.water,
};

const SHALLOW = 60; // m, 이보다 먼 물가는 재지 않는다

// 물가까지의 거리(m). 타일 테두리에서 잘린 변은 물가가 아니다
export function shoreDistance(rings: readonly (readonly number[])[]): RoadFrame {
  const edges: [number, number, number, number][] = [];
  const cut = (a: number, b: number): boolean => a === b && (a <= 0 || a >= TILE_SIZE);
  for (const r of rings) {
    for (let i = 0; i < r.length; i += 2) {
      const j = (i + 2) % r.length;
      const [ax = 0, az = 0, bx = 0, bz = 0] = [r[i], r[i + 1], r[j], r[j + 1]];
      if (!cut(ax, bx) && !cut(az, bz)) edges.push([ax, az, bx - ax, bz - az]);
    }
  }
  return (x, z) => {
    let best = SHALLOW;
    for (const [ax, az, dx, dz] of edges) {
      const t = ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1);
      const k = Math.max(0, Math.min(1, t));
      best = Math.min(best, Math.hypot(x - ax - dx * k, z - az - dz * k));
    }
    return [best, 0, 0];
  };
}

export const isWalkway = (kind: number): boolean => kind >= RoadKind.pedestrian;

export function walkWidth(kind: number, sidewalk: number): number {
  if (sidewalk === Sidewalk.none || sidewalk === Sidewalk.separate) return 0;
  const w = WALK_WIDTH[kind] ?? 0;
  return w === 0 && sidewalk === Sidewalk.both ? 2 : w;
}

function ringArea(ring: readonly number[]): number {
  let twice = 0;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    twice += (ring[j] ?? 0) * (ring[i + 1] ?? 0) - (ring[i] ?? 0) * (ring[j + 1] ?? 0);
  }
  return Math.abs(twice) / 2;
}

type RoadFrame = (x: number, z: number) => [side: number, fromA: number, fromB: number];

interface Style {
  surface: number;
  layer: number;
  marks: number;
  lanes: number;
  half: number; // m
}

// ids가 없으면 모든 정점
function boundsOf(position: readonly number[], ids?: readonly number[]): Bounds {
  const min: Bounds['min'] = [Infinity, Infinity, Infinity];
  const max: Bounds['max'] = [-Infinity, -Infinity, -Infinity];
  const count = ids ? ids.length : position.length / 3;
  for (let i = 0; i < count; i++) {
    const v = (ids?.[i] ?? i) * 3;
    for (let k = 0; k < 3; k++) {
      const p = position[v + k] ?? 0;
      min[k] = Math.min(min[k] ?? 0, p);
      max[k] = Math.max(max[k] ?? 0, p);
    }
  }
  return { min, max };
}

class GroundWriter {
  readonly position: number[] = [];
  readonly normal: number[] = [];
  readonly aRoad: number[] = [];
  readonly aMat: number[] = [];
  readonly index: number[] = [];
  readonly water: number[] = [];
  wet = false; // 지금 놓는 면이 물이다
  readonly fine: number[] = [];
  readonly pond: number[] = [];
  detail = false; // 켜진 동안의 삼각형은 가까운 타일에서만 그린다

  constructor(private readonly normalAt: (x: number, z: number) => [number, number, number]) {}

  vertex(x: number, y: number, z: number, s: Style, frame: RoadFrame | null): number {
    const id = this.position.length / 3;
    this.position.push(x, y + s.layer * LAYER_LIFT, z);
    const n = this.normalAt(x, z);
    this.normal.push(n[0] * 127, n[1] * 127, n[2] * 127, 0);
    this.aMat.push(s.surface, s.layer, s.marks, s.lanes);
    const f = frame ? frame(x, z) : [0, 0, 0];
    const q = (v: number): number => Math.max(-32768, Math.min(32767, Math.round(v / ROAD_UNIT)));
    this.aRoad.push(q(f[0] ?? 0), q(f[1] ?? 0), q(f[2] ?? 0), q(s.half));
    return id;
  }

  // 볼록 다각형 부채꼴. 윗면이 위를 보게 감는 방향을 맞춘다
  fan(ids: readonly number[]): void {
    const [a = 0, b = 0] = ids;
    const out = this.wet
      ? this.detail
        ? this.pond
        : this.water
      : this.detail
        ? this.fine
        : this.index;
    for (let i = 2; i < ids.length; i++) {
      const p = ids[i - 1] ?? b;
      const q = ids[i] ?? b;
      if (this.up(a, p, q)) out.push(a, p, q);
      else out.push(a, q, p);
    }
  }

  far = false; // 켜진 동안의 사각형은 먼 타일에서도 그린다

  // 법선이 n인 사각형. 재질이 양면이라 감는 방향이 법선과 맞아야 빛을 바로 받는다
  quad(c: readonly (readonly number[])[], n: readonly number[], surface: number, layer = 0): void {
    const [a = [], b = [], , d = []] = c;
    const at = (p: readonly number[], k: number): number => (p[k] ?? 0) - (a[k] ?? 0);
    const cross =
      (at(b, 1) * at(d, 2) - at(b, 2) * at(d, 1)) * (n[0] ?? 0) +
      (at(b, 2) * at(d, 0) - at(b, 0) * at(d, 2)) * (n[1] ?? 0) +
      (at(b, 0) * at(d, 1) - at(b, 1) * at(d, 0)) * (n[2] ?? 0);
    const id = this.position.length / 3;
    for (const p of c) {
      this.position.push(p[0] ?? 0, p[1] ?? 0, p[2] ?? 0);
      this.normal.push((n[0] ?? 0) * 127, (n[1] ?? 0) * 127, (n[2] ?? 0) * 127, 0);
      this.aMat.push(surface, layer, 0, 0);
      this.aRoad.push(0, 0, 0, 0);
    }
    const out = this.far ? this.index : this.fine;
    if (cross > 0) out.push(id, id + 1, id + 2, id, id + 2, id + 3);
    else out.push(id, id + 2, id + 1, id, id + 3, id + 2);
  }

  // 두 점을 잇는 네모 막대. 밑면은 보이지 않아 만들지 않는다
  bar(p: readonly number[], q: readonly number[], half: number, tall: number, surface: number) {
    const [x0 = 0, y0 = 0, z0 = 0] = p;
    const [x1 = 0, y1 = 0, z1 = 0] = q;
    const len = Math.hypot(x1 - x0, z1 - z0) || 1;
    const dx = (x1 - x0) / len;
    const dz = (z1 - z0) / len;
    const [sx, sz] = [-dz * half, dx * half];
    const ring = [
      [x0 + sx, y0, z0 + sz],
      [x1 + sx, y1, z1 + sz],
      [x1 - sx, y1, z1 - sz],
      [x0 - sx, y0, z0 - sz],
    ];
    const lift = (v: readonly number[]): number[] => [v[0] ?? 0, (v[1] ?? 0) + tall, v[2] ?? 0];
    const out = [
      [-dz, 0, dx],
      [dx, 0, dz],
      [dz, 0, -dx],
      [-dx, 0, -dz],
    ];
    ring.forEach((a, k) => {
      const b = ring[(k + 1) % 4] ?? a;
      this.quad([a, b, lift(b), lift(a)], out[k] ?? [], surface);
    });
    this.quad(ring.map(lift), [0, 1, 0], surface);
  }

  private up(a: number, b: number, c: number): boolean {
    const P = this.position;
    const ax = P[a * 3] ?? 0;
    const az = P[a * 3 + 2] ?? 0;
    const bx = (P[b * 3] ?? 0) - ax;
    const bz = (P[b * 3 + 2] ?? 0) - az;
    const cx = (P[c * 3] ?? 0) - ax;
    const cz = (P[c * 3 + 2] ?? 0) - az;
    return bz * cx - bx * cz > 0;
  }
}

interface Line {
  x: number[];
  z: number[];
  y: number[];
}

// 꺾인 점마다 이웃 두 변의 이등분선으로 폭을 벌린 양옆 점
export function miter(line: Pick<Line, 'x' | 'z'>, half: number): { l: number[]; r: number[] } {
  const n = line.x.length;
  const l: number[] = [];
  const r: number[] = [];
  const dir = (i: number): [number, number] => {
    const dx = (line.x[i + 1] ?? 0) - (line.x[i] ?? 0);
    const dz = (line.z[i + 1] ?? 0) - (line.z[i] ?? 0);
    const len = Math.hypot(dx, dz) || 1;
    return [dx / len, dz / len];
  };
  for (let i = 0; i < n; i++) {
    const a = dir(Math.max(0, i - 1));
    const b = dir(Math.min(n - 2, i));
    let mx = a[0] + b[0];
    let mz = a[1] + b[1];
    const len = Math.hypot(mx, mz);
    if (len < 1e-3) [mx, mz] = b;
    else {
      mx /= len;
      mz /= len;
    }
    const k = half / Math.max(0.5, mx * b[0] + mz * b[1]); // 급하게 꺾이면 뾰족해지지 않게 두 배에서 멈춘다
    const x = line.x[i] ?? 0;
    const z = line.z[i] ?? 0;
    l.push(x + mz * k, z - mx * k);
    r.push(x - mz * k, z + mx * k);
  }
  return { l, r };
}

export function buildGround(
  tile: WorldTile,
  heightAt: (x: number, z: number) => number, // 타일 기준 xz. 이웃 타일까지 답한다(가장자리 법선)
): GroundMesh {
  const g = tile.ground;
  const E = GROUND_STEP;
  const cornerNormal = (ix: number, iz: number): [number, number, number] => {
    const x = ix * E;
    const z = iz * E;
    const nx = heightAt(x - E, z) - heightAt(x + E, z);
    const nz = heightAt(x, z - E) - heightAt(x, z + E);
    const len = Math.hypot(nx, 2 * E, nz);
    return [nx / len, (2 * E) / len, nz / len];
  };
  const last = GROUND_SAMPLES - 1;
  const corners: [number, number, number][] = [];
  for (let iz = 0; iz <= last; iz++) {
    for (let ix = 0; ix <= last; ix++) corners.push(cornerNormal(ix, iz));
  }
  const normalAt = (x: number, z: number): [number, number, number] => {
    const gx = Math.min(last, Math.max(0, x / E));
    const gz = Math.min(last, Math.max(0, z / E));
    const ix = Math.min(last - 1, Math.floor(gx));
    const iz = Math.min(last - 1, Math.floor(gz));
    const fx = gx - ix;
    const fz = gz - iz;
    const out: [number, number, number] = [0, 0, 0];
    for (const [dx, dz, w] of [
      [0, 0, (1 - fx) * (1 - fz)],
      [1, 0, fx * (1 - fz)],
      [0, 1, (1 - fx) * fz],
      [1, 1, fx * fz],
    ] as const) {
      const c = corners[(iz + dz) * GROUND_SAMPLES + ix + dx];
      if (c) for (let k = 0; k < 3; k++) out[k] = (out[k] ?? 0) + (c[k] ?? 0) * w;
    }
    return out;
  };

  const w = new GroundWriter(normalAt);
  const land: Style = { surface: Surface.land, layer: 0, marks: 0, lanes: 0, half: 0 };
  for (let iz = 0; iz <= last; iz++) {
    for (let ix = 0; ix <= last; ix++) {
      w.vertex(ix * E, (g[iz * GROUND_SAMPLES + ix] ?? 0) * UNIT, iz * E, land, null);
    }
  }
  for (let iz = 0; iz < last; iz++) {
    for (let ix = 0; ix < last; ix++) {
      const a = iz * GROUND_SAMPLES + ix;
      const c = a + GROUND_SAMPLES + 1;
      w.index.push(a, c, a + 1, a, a + GROUND_SAMPLES, c); // groundAt과 같은 북서-남동 대각선
    }
  }

  for (let k = 0; k < last; k++) {
    for (const [a, b] of [
      [k, k + 1],
      [last * GROUND_SAMPLES + k, last * GROUND_SAMPLES + k + 1],
      [k * GROUND_SAMPLES, (k + 1) * GROUND_SAMPLES],
      [k * GROUND_SAMPLES + last, (k + 1) * GROUND_SAMPLES + last],
    ] as const) {
      const [c, d] = [a, b].map((v) => {
        const [ix, iz] = [v % GROUND_SAMPLES, Math.floor(v / GROUND_SAMPLES)];
        return w.vertex(ix * E, (g[v] ?? 0) * UNIT - SKIRT, iz * E, land, null);
      }) as [number, number];
      w.index.push(a, c, b, b, c, d);
    }
  }

  const drape = (poly: readonly number[], s: Style, frame: RoadFrame | null, minY = -Infinity) => {
    splitOnGrid(poly, E, TILE_SIZE, (piece) => {
      const ids: number[] = [];
      for (let i = 0; i < piece.length; i += 2) {
        const x = piece[i] ?? 0;
        const z = piece[i + 1] ?? 0;
        ids.push(w.vertex(x, Math.max(minY, groundAt(g, x, z)), z, s, frame));
      }
      w.fan(ids);
    });
  };

  const A = tile.areas;
  for (let i = 0; i < A.count; i++) {
    const kind = A.kind[i] ?? 0;
    const surface = AREA_SURFACE[kind];
    if (surface === undefined) continue;
    const rings: number[][] = [];
    for (let r = A.rings[i] ?? 0; r < (A.rings[i + 1] ?? 0); r++) {
      const ring: number[] = [];
      const end = tile.areaRings.vertices[r + 1] ?? 0;
      for (let v = tile.areaRings.vertices[r] ?? 0; v < end; v++) {
        ring.push((tile.areaVertices.x[v] ?? 0) * UNIT, (tile.areaVertices.z[v] ?? 0) * UNIT);
      }
      if (ring.length >= 6) rings.push(ring);
    }
    if (rings.length === 0) continue;
    const { pts, index } = triangulate(rings);
    const s: Style = { surface, layer: kind, marks: 0, lanes: 0, half: 0 };
    // 청계천 같은 물줄기는 땅 셰이더의 빛나는 물길로 남긴다
    const stream =
      kind === AreaKind.river && !(tile.strings[A.name[i] ?? 0] ?? '').includes('한강');
    const shore = surface === Surface.water && !stream ? shoreDistance(rings) : null;
    w.detail = kind !== AreaKind.river && ringArea(rings[0] ?? []) < SMALL_AREA; // 강은 타일 끝에서 잘린 조각이 작다
    const minY = surface === Surface.water ? (A.surface[i] ?? 0) * UNIT : -Infinity;
    const rises = kind === AreaKind.river; // 못의 수면은 둘레 땅보다 낮게 적힌 것이 많다
    const wetFrame: RoadFrame | null =
      shore && ((x, z) => [shore(x, z)[0], rises ? Math.max(0, groundAt(g, x, z) - minY) : 0, 0]);
    for (let t = 0; t < index.length; t += 3) {
      const tri: number[] = [];
      for (let k = 0; k < 3; k++) {
        const v = (index[t + k] ?? 0) * 2;
        tri.push(pts[v] ?? 0, pts[v + 1] ?? 0);
      }
      w.wet = shore !== null;
      drape(tri, s, wetFrame, minY);
      w.wet = false;
    }
  }

  // 길 위에 서는 것: 레일 띠의 낮은 가드와 스마트 폴
  const furnish = (
    line: Line,
    at: readonly number[],
    inset: readonly [number, number],
    half: number,
    plan: Profile | null,
    flags: number,
  ): void => {
    const oneway = (flags & RoadFlag.oneway) !== 0;
    const length = at[at.length - 1] ?? 0;
    const place = (s: number, side: number): [number, number, number] | null => {
      let k = 0;
      while (k < at.length - 2 && (at[k + 1] ?? 0) < s) k++;
      const len = (at[k + 1] ?? 0) - (at[k] ?? 0) || 1;
      const dx = ((line.x[k + 1] ?? 0) - (line.x[k] ?? 0)) / len;
      const dz = ((line.z[k + 1] ?? 0) - (line.z[k] ?? 0)) / len;
      const run = s - (at[k] ?? 0);
      const x = (line.x[k] ?? 0) + dx * run - dz * side;
      const z = (line.z[k] ?? 0) + dz * run + dx * side;
      if (x < 0 || z < 0 || x > TILE_SIZE || z > TILE_SIZE) return null;
      return [x, groundAt(g, x, z), z];
    };
    const from = Math.max(0, inset[0] + CLEAR);
    const to = Math.min(length, length - inset[1] - CLEAR);
    if (plan) {
      const edges = oneway ? [plan.rail - half] : [-plan.rail, plan.rail];
      for (const side of edges) {
        for (let s = from; s < to - 0.5; s += GUARD) {
          const a = place(s, side);
          const b = place(Math.min(to, s + GUARD), side);
          if (a && b) w.bar(a, b, 0.09, 0.45, Surface.metal);
        }
      }
    }
    // 셰이더의 빛 웅덩이와 같은 자리: 오른쪽은 16 m부터, 왼쪽은 0 m부터 32 m마다
    const reach = plan ? half - 0.6 : half + 0.5;
    for (const dir of oneway ? [1] : [1, -1]) {
      const first = inset[0] + (dir > 0 ? POLE_GAP / 2 : 0);
      for (let s = first; s < to; s += POLE_GAP) {
        if (s < from) continue;
        const foot = place(s, dir * reach);
        const tip = place(s, dir * (reach - 2.4));
        if (!foot || !tip) continue;
        const [x, y, z] = foot;
        const top = y + POLE;
        w.bar([x - 0.09, y, z], [x + 0.09, y, z], 0.09, POLE, Surface.metal);
        w.bar([x, top, z], [tip[0], top, tip[2]], 0.12, 0.1, Surface.metal);
        w.bar([x, top - 0.07, z], [tip[0], top - 0.07, tip[2]], 0.14, 0.07, Surface.lamp);
        w.bar([x - 0.11, y + 1, z], [x + 0.11, y + 1, z], 0.11, 1.4, Surface.lamp); // 눈높이의 안내 화면
      }
    }
  };

  const R = tile.roads;
  const nodeMain = new Uint8Array(tile.nodes.count); // 마디에 모인 큰길의 수. 골목은 세지 않는다
  const nodeHalf = new Float32Array(tile.nodes.count); // 마디에 모인 차도 중 가장 넓은 반폭
  for (let i = 0; i < R.count; i++) {
    if (isWalkway(R.kind[i] ?? 0)) continue;
    const half = (R.width[i] ?? 0) / 8;
    for (const n of [R.from[i] ?? 0, R.to[i] ?? 0]) {
      nodeHalf[n] = Math.max(nodeHalf[n] ?? 0, half);
      if ((R.kind[i] ?? 0) <= RoadKind.tertiary) nodeMain[n] = (nodeMain[n] ?? 0) + 1;
    }
  }

  const boxOf = (i: number, pad: number): Box => {
    let [x0, z0, x1, z1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let v = R.vertices[i] ?? 0; v < (R.vertices[i + 1] ?? 0); v++) {
      const x = (tile.roadVertices.x[v] ?? 0) * UNIT;
      const z = (tile.roadVertices.z[v] ?? 0) * UNIT;
      [x0, z0, x1, z1] = [Math.min(x0, x), Math.min(z0, z), Math.max(x1, x), Math.max(z1, z)];
    }
    return [x0 - pad, z0 - pad, x1 + pad, z1 + pad];
  };
  const each = Array.from({ length: R.count }, (_, i) => i);
  const bandOf = (i: number): number =>
    isWalkway(R.kind[i] ?? 0) ? 0 : walkWidth(R.kind[i] ?? 0, R.sidewalk[i] ?? 0);
  const walkLayer = spread(
    each.map((i) => (bandOf(i) > 0 ? boxOf(i, (R.width[i] ?? 0) / 8 + bandOf(i)) : null)),
    SUBLAYERS,
  );
  const roadLayer = new Array<number>(R.count).fill(0);
  for (const kind of new Set(R.kind)) {
    const boxes = each.map((i) => (R.kind[i] === kind ? boxOf(i, (R.width[i] ?? 0) / 8) : null));
    spread(boxes, SUBLAYERS - 2).forEach((k, i) => boxes[i] && (roadLayer[i] = k));
  }

  // 교각이 피해야 하는 길. 다리가 없는 타일에서는 만들지 않는다
  let below: Lane[] | null = null;
  const lanesBelow = (): Lane[] => {
    if (below) return below;
    below = [];
    for (let i = 0; i < R.count; i++) {
      if ((R.kind[i] ?? 0) > RoadKind.residential && !((R.flags[i] ?? 0) & RoadFlag.bridge))
        continue;
      if ((R.flags[i] ?? 0) & RoadFlag.tunnel) continue;
      const span = (a: ArrayLike<number>): number[] =>
        Array.from({ length: (R.vertices[i + 1] ?? 0) - (R.vertices[i] ?? 0) }, (_, k) => {
          return (a[(R.vertices[i] ?? 0) + k] ?? 0) * UNIT;
        });
      const V = tile.roadVertices;
      below.push({ x: span(V.x), z: span(V.z), y: span(V.y), half: (R.width[i] ?? 0) / 8 });
    }
    return below;
  };

  for (let i = 0; i < R.count; i++) {
    const flags = R.flags[i] ?? 0;
    const kind = R.kind[i] ?? 0;
    if (flags & (RoadFlag.tunnel | RoadFlag.area)) continue;
    const crossing = (flags & RoadFlag.crossing) !== 0;
    const line: Line = { x: [], z: [], y: [] };
    for (let v = R.vertices[i] ?? 0; v < (R.vertices[i + 1] ?? 0); v++) {
      const x = (tile.roadVertices.x[v] ?? 0) * UNIT;
      const z = (tile.roadVertices.z[v] ?? 0) * UNIT;
      const k = line.x.length - 1;
      if (k >= 0 && Math.hypot(x - (line.x[k] ?? 0), z - (line.z[k] ?? 0)) < 0.05) continue;
      line.x.push(x);
      line.z.push(z);
      line.y.push((tile.roadVertices.y[v] ?? 0) * UNIT);
    }
    const n = line.x.length;
    if (n < 2) continue;
    const at = [0];
    for (let k = 1; k < n; k++) {
      const step = Math.hypot(
        (line.x[k] ?? 0) - (line.x[k - 1] ?? 0),
        (line.z[k] ?? 0) - (line.z[k - 1] ?? 0),
      );
      at.push((at[k - 1] ?? 0) + step);
    }
    const length = at[n - 1] ?? 0;
    const walkway = isWalkway(kind);
    w.detail = crossing || walkway || kind > RoadKind.residential;
    const half = Math.max(crossing ? 2 : 0.75, (R.width[i] ?? 0) / 8);
    const ends = [R.from[i] ?? 0, R.to[i] ?? 0] as const;
    const inset = ends.map((node) => {
      const f = tile.nodes.flags[node] ?? 0;
      if (f & NodeFlag.edge) return -8; // 이웃 타일로 이어지는 끝에는 교차로가 없다
      return (tile.nodes.degree[node] ?? 0) >= 3 && !walkway ? (nodeHalf[node] ?? 0) : -8;
    }) as [number, number];
    if (!walkway && !crossing && !(flags & RoadFlag.bridge)) {
      const inside =
        kind <= RoadKind.tertiary &&
        ends.every((node) => (nodeMain[node] ?? 0) >= 3) &&
        length - ends.reduce((sum, node) => sum + (nodeHalf[node] ?? 0), 0) < STUB;
      if (inside) {
        // 보도와 차로 표시를 그리면 교차로 한가운데에 네모와 선이 남는다
        const { l, r } = miter(line, half + bandOf(i));
        const layer = L_PATH + (RoadKind.steps - kind) * SUBLAYERS;
        for (let k = 0; k < n - 1; k++) {
          const quad = [l[k * 2], l[k * 2 + 1], l[k * 2 + 2], l[k * 2 + 3]];
          quad.push(r[k * 2 + 2], r[k * 2 + 3], r[k * 2], r[k * 2 + 1]);
          drape(
            quad.map((v) => v ?? 0),
            { surface: Surface.asphalt, layer, marks: 0, lanes: 0, half: 4 },
            null,
          );
        }
        continue;
      }
    }
    const frameOf =
      (k: number): RoadFrame =>
      (x, z) => {
        const ax = line.x[k] ?? 0;
        const az = line.z[k] ?? 0;
        const len = (at[k + 1] ?? 0) - (at[k] ?? 0) || 1;
        const dx = ((line.x[k + 1] ?? 0) - ax) / len;
        const dz = ((line.z[k + 1] ?? 0) - az) / len;
        const along = (at[k] ?? 0) + (x - ax) * dx + (z - az) * dz;
        return [(x - ax) * -dz + (z - az) * dx, along - inset[0], length - along - inset[1]];
      };

    let marks = 0;
    if (flags & RoadFlag.oneway) marks |= Mark.oneway;
    if (crossing) marks |= Mark.zebra;
    else if (!walkway && kind <= RoadKind.tertiary && (R.lanes[i] ?? 0) >= 2) marks |= Mark.lanes;
    if (!walkway && kind <= RoadKind.secondary) marks |= Mark.artery;
    ends.forEach((node, e) => {
      if ((tile.nodes.flags[node] ?? 0) & NodeFlag.signal)
        marks |= e === 0 ? Mark.stopA : Mark.stopB;
    });
    const plan =
      !walkway &&
      !crossing &&
      kind <= RoadKind.secondary &&
      !(flags & (RoadFlag.link | RoadFlag.bridge))
        ? boulevard(half, (flags & RoadFlag.oneway) !== 0)
        : null;
    if (plan) marks |= Mark.boulevard | Mark.lanes;
    const surface = crossing
      ? Surface.asphalt
      : !walkway
        ? kind <= RoadKind.tertiary
          ? Surface.asphalt
          : Surface.asphaltOld
        : kind === RoadKind.cycleway
          ? Surface.cycle
          : kind === RoadKind.path
            ? Surface.soil
            : Surface.paving;
    const layer = crossing
      ? L_CROSSING
      : L_PATH +
        (RoadKind.steps - kind) * SUBLAYERS +
        (flags & RoadFlag.link ? 1 : 2 + (roadLayer[i] ?? 0)); // 램프는 본선 밑으로 든다
    const style: Style = { surface, layer, marks, lanes: plan?.lanes ?? R.lanes[i] ?? 0, half };

    if (flags & RoadFlag.bridge) {
      w.detail = false;
      const { l, r } = miter(line, half + (walkway ? 0 : 0.6));
      const top: Style = { ...style, layer: L_BRIDGE };
      const side: Style = { surface: Surface.concrete, layer: L_BRIDGE, marks: 0, lanes: 0, half };
      for (let k = 0; k < n - 1; k++) {
        const y0 = line.y[k] ?? 0;
        const y1 = line.y[k + 1] ?? 0;
        const c = [l[k * 2], l[k * 2 + 1], l[k * 2 + 2], l[k * 2 + 3]].map((v) => v ?? 0);
        const d = [r[k * 2], r[k * 2 + 1], r[k * 2 + 2], r[k * 2 + 3]].map((v) => v ?? 0);
        const [lx0 = 0, lz0 = 0, lx1 = 0, lz1 = 0] = c;
        const [rx0 = 0, rz0 = 0, rx1 = 0, rz1 = 0] = d;
        const f = frameOf(k);
        w.fan([
          w.vertex(lx0, y0, lz0, top, f),
          w.vertex(lx1, y1, lz1, top, f),
          w.vertex(rx1, y1, rz1, top, f),
          w.vertex(rx0, y0, rz0, top, f),
        ]);
        // 옆면과 밑면. 재질이 양면이라 감는 방향은 보지 않는다
        const under = (x: number, y: number, z: number): number =>
          w.vertex(x, y - DECK, z, side, null);
        const u = [
          under(lx0, y0, lz0),
          under(lx1, y1, lz1),
          under(rx1, y1, rz1),
          under(rx0, y0, rz0),
        ];
        const [u0 = 0, u1 = 0, u2 = 0, u3 = 0] = u;
        const t0 = w.vertex(lx0, y0, lz0, side, null);
        const t1 = w.vertex(lx1, y1, lz1, side, null);
        const t2 = w.vertex(rx1, y1, rz1, side, null);
        const t3 = w.vertex(rx0, y0, rz0, side, null);
        w.index.push(t0, u0, t1, t1, u0, u1, t2, u2, t3, t3, u2, u3, u0, u3, u1, u1, u3, u2);
        const run = Math.hypot(lx1 - lx0, lz1 - lz0) || 1;
        const out = [(lz1 - lz0) / run, 0, -(lx1 - lx0) / run] as const;
        for (const [ax, az, bx, bz, e] of [
          [lx0, lz0, lx1, lz1, 1],
          [rx0, rz0, rx1, rz1, -1],
        ] as const) {
          const [ox, oz] = [out[0] * e, out[2] * e];
          const wall = (low: number, high: number, off: number, surface: number): void =>
            w.quad(
              [
                [ax + ox * off, y0 + low, az + oz * off],
                [bx + ox * off, y1 + low, bz + oz * off],
                [bx + ox * off, y1 + high, bz + oz * off],
                [ax + ox * off, y0 + high, az + oz * off],
              ],
              [ox, 0, oz],
              surface,
              L_BRIDGE + 1, // 옆면과 같은 층이면 멀리서 옆면에 가린다
            );
          wall(0, PARAPET, 0, Surface.metal);
          if (walkway || kind > RoadKind.secondary) continue;
          w.far = true;
          wall(-0.5 - GLOW_LINE, -0.5, 0.04, Surface.lamp);
          w.far = false;
        }
      }
      // 겹친 다리(반포대교와 잠수교)는 밑의 상판을 피해 바깥쪽 가장자리에 선다
      const edge = half * 0.9;
      const stances = [half > 4 ? [-half * 0.6, half * 0.6] : [0], [edge], [-edge]];
      w.far = true;
      const deck = { ...line, half };
      for (const p of piersOf(deck, stances, lanesBelow(), (x, z) => groundAt(g, x, z))) {
        const cap = p.top - DECK - 1.2;
        const span = half * 0.85;
        const across = (f: number, y: number): number[] => [p.x - p.dz * f, y, p.z + p.dx * f];
        w.bar(across(-span, cap), across(span, cap), PIER, 1.2, Surface.concrete);
        for (const f of p.feet) {
          const [x = 0, , z = 0] = across(f, 0);
          const foot = groundAt(g, x, z) - FOOTING;
          const end = (e: number): number[] => [x + p.dx * PIER * e, foot, z + p.dz * PIER * e];
          w.bar(end(-1), end(1), PIER, cap - foot, Surface.concrete);
        }
      }
      w.far = false;
      continue;
    }

    // rightOnly: 진행 방향 오른쪽만. 나란한 일방통행 두 차도 사이에는 보도가 없다
    const strip = (width: number, s: Style, rightOnly = false): void => {
      const { l, r } = miter(line, width);
      if (rightOnly) l.splice(0, l.length, ...miter(line, 0).l);
      for (let k = 0; k < n - 1; k++) {
        const quad = [l[k * 2], l[k * 2 + 1], l[k * 2 + 2], l[k * 2 + 3]];
        quad.push(r[k * 2 + 2], r[k * 2 + 3], r[k * 2], r[k * 2 + 1]);
        drape(
          quad.map((v) => v ?? 0),
          s,
          frameOf(k),
        );
      }
    };
    const disc = (node: number, radius: number, s: Style): void => {
      const x = (tile.nodes.x[node] ?? 0) * UNIT;
      const z = (tile.nodes.z[node] ?? 0) * UNIT;
      const poly: number[] = [];
      for (let k = 0; k < DISC; k++) {
        const a = (k / DISC) * Math.PI * 2;
        poly.push(x + Math.cos(a) * radius, z + Math.sin(a) * radius);
      }
      drape(poly, s, null);
    };
    const joints = ends.filter(
      (node) =>
        (tile.nodes.degree[node] ?? 0) >= 2 && !((tile.nodes.flags[node] ?? 0) & NodeFlag.edge),
    );
    const band = bandOf(i);
    if (band > 0) {
      const walk: Style = {
        surface: Surface.paving,
        layer: L_WALK + (walkLayer[i] ?? 0), // 이웃한 길의 보도끼리도 겹친다
        marks: Mark.walk,
        lanes: 0,
        half,
      };
      const split = (flags & RoadFlag.oneway) !== 0 && kind <= RoadKind.secondary;
      const fine = w.detail;
      w.detail = true;
      strip(half + band, walk, split);
      if (!split)
        for (const node of joints)
          disc(node, half + band, { ...walk, layer: L_WALK_JOINT, marks: 0, half: 4 }); // half가 같아야 원끼리 겹쳐도 가로등 빛이 같다
      w.detail = fine;
    }
    strip(half, style);
    if (!walkway && !crossing && kind <= RoadKind.tertiary)
      furnish(line, at, inset, half, plan, flags);
    if (kind > RoadKind.secondary) w.detail = true;
    if (!crossing)
      for (const node of joints)
        disc(node, half, {
          ...style,
          marks: 0,
          layer: L_PATH + (RoadKind.steps - kind) * SUBLAYERS,
        });
  }

  const water = w.water.concat(w.pond);
  return {
    position: new Float32Array(w.position),
    normal: new Int8Array(w.normal),
    aRoad: new Int16Array(w.aRoad),
    aMat: new Uint8Array(w.aMat),
    index: Uint32Array.from(w.index.concat(w.fine)),
    coarse: w.index.length,
    water: Uint32Array.from(water),
    waterCoarse: w.water.length,
    waterBounds: boundsOf(w.position, water),
    bounds: boundsOf(w.position),
  };
}
