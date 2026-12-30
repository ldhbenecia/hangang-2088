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
import { splitOnGrid, triangulate } from '../polygon';
import { Mark, Surface } from './surfaces';

export interface GroundMesh {
  position: Float32Array; // 타일 원점 기준 m
  normal: Int8Array; // 정규화, 4개씩(마지막은 비움)
  aRoad: Int16Array; // 1/16 m: 중심선에서 옆으로, 앞 끝에서, 뒤 끝에서, 차도 반폭. 끝은 교차로 바깥부터 잰다. 물은 첫 값이 물가까지의 거리
  aMat: Uint8Array; // 바닥 종류, 층(클수록 위), 표시(Mark), 차로 수
  index: Uint32Array;
  water: Uint32Array; // 물만 따로 그리는 index. 정점은 땅과 함께 쓴다
  bounds: { min: [number, number, number]; max: [number, number, number] };
}

export const groundBuffers = (m: GroundMesh): ArrayBuffer[] =>
  [m.position, m.normal, m.aRoad, m.aMat, m.index, m.water].map((a) => a.buffer as ArrayBuffer);

export const ROAD_UNIT = 1 / 16; // m
const LAYER_LIFT = 0.004; // m, 층마다 조금 띄운다. 나머지는 셰이더의 깊이 치우침이 맡는다
const L_WALK = 40;
const L_PATH = 50; // 종류 번호가 작은(큰) 길이 위로 온다
const L_BRIDGE = 80;
const L_CROSSING = 90;

// 발이 닿는 윗면이 땅에서 뜬 높이(m)
export const WALK_LIFT = L_WALK * LAYER_LIFT;
export const roadLift = (kind: number, crossing: boolean): number =>
  (crossing ? L_CROSSING : L_PATH + (RoadKind.steps - kind)) * LAYER_LIFT;

const DECK = 1.4; // m, 다리 상판 두께
const DISC = 12; // 마디를 채우는 원의 변 수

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

type RoadFrame = (x: number, z: number) => [side: number, fromA: number, fromB: number];

interface Style {
  surface: number;
  layer: number;
  marks: number;
  lanes: number;
  half: number; // m
}

class GroundWriter {
  readonly position: number[] = [];
  readonly normal: number[] = [];
  readonly aRoad: number[] = [];
  readonly aMat: number[] = [];
  readonly index: number[] = [];
  readonly water: number[] = [];
  wet = false; // 지금 놓는 면이 물이다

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
    const out = this.wet ? this.water : this.index;
    for (let i = 2; i < ids.length; i++) {
      const p = ids[i - 1] ?? b;
      const q = ids[i] ?? b;
      if (this.up(a, p, q)) out.push(a, p, q);
      else out.push(a, q, p);
    }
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
    const shore = surface === Surface.water ? shoreDistance(rings) : null;
    const minY = surface === Surface.water ? (A.surface[i] ?? 0) * UNIT : -Infinity;
    for (let t = 0; t < index.length; t += 3) {
      const tri: number[] = [];
      for (let k = 0; k < 3; k++) {
        const v = (index[t + k] ?? 0) * 2;
        tri.push(pts[v] ?? 0, pts[v + 1] ?? 0);
      }
      w.wet = shore !== null;
      drape(tri, s, shore, minY);
      w.wet = false;
    }
  }

  const R = tile.roads;
  const nodeHalf = new Float32Array(tile.nodes.count); // 마디에 모인 차도 중 가장 넓은 반폭
  for (let i = 0; i < R.count; i++) {
    if (isWalkway(R.kind[i] ?? 0)) continue;
    const half = (R.width[i] ?? 0) / 8;
    for (const n of [R.from[i] ?? 0, R.to[i] ?? 0]) nodeHalf[n] = Math.max(nodeHalf[n] ?? 0, half);
  }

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
    const half = Math.max(crossing ? 2 : 0.75, (R.width[i] ?? 0) / 8);
    const ends = [R.from[i] ?? 0, R.to[i] ?? 0] as const;
    const inset = ends.map((node) => {
      const f = tile.nodes.flags[node] ?? 0;
      if (f & NodeFlag.edge) return -8; // 이웃 타일로 이어지는 끝에는 교차로가 없다
      return (tile.nodes.degree[node] ?? 0) >= 3 && !walkway ? (nodeHalf[node] ?? 0) : -8;
    }) as [number, number];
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
    ends.forEach((node, e) => {
      if ((tile.nodes.flags[node] ?? 0) & NodeFlag.signal)
        marks |= e === 0 ? Mark.stopA : Mark.stopB;
    });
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
    const layer = crossing ? L_CROSSING : L_PATH + (RoadKind.steps - kind);
    const style: Style = { surface, layer, marks, lanes: R.lanes[i] ?? 0, half };

    if (flags & RoadFlag.bridge) {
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
      }
      continue;
    }

    const strip = (width: number, s: Style): void => {
      const { l, r } = miter(line, width);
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
    const band = walkway ? 0 : walkWidth(kind, R.sidewalk[i] ?? 0);
    if (band > 0) {
      const walk: Style = {
        surface: Surface.paving,
        layer: L_WALK,
        marks: Mark.walk,
        lanes: 0,
        half,
      };
      strip(half + band, walk);
      for (const node of joints) disc(node, half + band, { ...walk, marks: 0 });
    }
    strip(half, style);
    if (!crossing)
      for (const node of joints) disc(node, half, { ...style, marks: 0, layer: layer - 1 });
  }

  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  w.position.forEach((v, i) => {
    const k = i % 3;
    min[k] = Math.min(min[k] ?? 0, v);
    max[k] = Math.max(max[k] ?? 0, v);
  });
  return {
    position: new Float32Array(w.position),
    normal: new Int8Array(w.normal),
    aRoad: new Int16Array(w.aRoad),
    aMat: new Uint8Array(w.aMat),
    index: new Uint32Array(w.index),
    water: new Uint32Array(w.water),
    bounds: { min, max },
  };
}
