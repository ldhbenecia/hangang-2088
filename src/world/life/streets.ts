import {
  AreaKind,
  BuildingFlag,
  BuildingKind,
  RoadFlag,
  RoadKind,
  TILE_SIZE,
  UNIT,
  groundAt,
  type WorldTile,
} from '../format';
import { isWalkway } from '../ground/build';
import type { Foot } from '../future/feet';
import { nearestEdge, pointInRings } from '../polygon';
import { ringsOf, type Solid } from '../store';

const CELL = 12; // m
const OVERHEAD = 3; // m, 이보다 높이 떠 있으면 밑으로 지나간다
const REACH = 40; // m, 이웃 타일의 건물과 길을 이만큼까지 본다
const OUTSIDE = 3; // 칸, 타일 밖으로 이만큼은 걸어 나갈 수 있다
const inReach = (v: number): boolean => v >= -OUTSIDE * CELL && v <= TILE_SIZE + OUTSIDE * CELL - 8;

interface Lane {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  half: number; // m
  road: number; // 제 타일의 길 번호. 이웃 타일의 길과 이미 쓴 자리는 -1
  walk?: boolean; // 사람이 걸을 띠. 다른 띠가 가로지를 수 있다
  wide?: boolean; // 큰길의 차도
}

interface Mass {
  rings: ArrayLike<number>[];
  wet: boolean; // 물
  open?: boolean; // 1층에 사람이 드나드는 건물
}

export type P2 = readonly [x: number, z: number];

export function segmentDistance(
  x: number,
  z: number,
  l: Omit<Lane, 'half' | 'road' | 'wide'>,
): number {
  const dx = l.bx - l.ax;
  const dz = l.bz - l.az;
  const len2 = dx * dx + dz * dz;
  const t = len2 > 0 ? Math.min(1, Math.max(0, ((x - l.ax) * dx + (z - l.az) * dz) / len2)) : 0;
  return Math.hypot(x - l.ax - dx * t, z - l.az - dz * t);
}

export function roadLine(tile: WorldTile, i: number): P2[] {
  const out: P2[] = [];
  for (let v = tile.roads.vertices[i] ?? 0; v < (tile.roads.vertices[i + 1] ?? 0); v++) {
    const p: P2 = [(tile.roadVertices.x[v] ?? 0) * UNIT, (tile.roadVertices.z[v] ?? 0) * UNIT];
    const q = out[out.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.05) out.push(p);
  }
  return out;
}

export function areaRings(tile: WorldTile, i: number): number[][] {
  const out: number[][] = [];
  const { x, z } = tile.areaVertices;
  for (let r = tile.areas.rings[i] ?? 0; r < (tile.areas.rings[i + 1] ?? 0); r++) {
    const ring: number[] = [];
    for (let v = tile.areaRings.vertices[r] ?? 0; v < (tile.areaRings.vertices[r + 1] ?? 0); v++)
      ring.push((x[v] ?? 0) * UNIT, (z[v] ?? 0) * UNIT);
    if (ring.length >= 6) out.push(ring);
  }
  return out;
}

const NO_DOOR: ReadonlySet<number> = new Set([
  BuildingKind.traditional,
  BuildingKind.parking,
  BuildingKind.shed,
]);
const DOOR_REACH = 22; // m, 길에서 문까지
const STEP = 0.25; // m

const WET: ReadonlySet<number> = new Set([AreaKind.water, AreaKind.river, AreaKind.pool]);

export type Gone = (tile: WorldTile, building: number) => boolean; // 헐려서 그리지 않는 건물

// 타일 안에서 사람이 설 수 있는 자리를 가린다. 좌표는 모두 타일 기준 m
export class Streets {
  private readonly masses = new Map<number, Mass[]>();
  private readonly lanes = new Map<number, Lane[]>();
  private readonly around: readonly WorldTile[];
  private readonly solids: readonly Solid[];

  constructor(
    readonly tile: WorldTile,
    around: readonly WorldTile[] = [],
    solids: readonly Solid[] = [],
    private readonly gone: Gone = () => false,
    private readonly feet: readonly Foot[] = [],
  ) {
    this.around = around;
    this.solids = solids;
  }

  // 자리를 묻기 전에 끝까지 돌린다
  *fill(): Generator<void> {
    const { tile } = this;
    for (const t of [tile, ...this.around]) {
      const ox = (t.tx - tile.tx) * TILE_SIZE;
      const oz = (t.tz - tile.tz) * TILE_SIZE;
      yield* this.addBuildings(t, ox, oz);
      yield;
      this.addRoads(t, ox, oz, t === tile);
      yield;
    }
    for (const [i, s] of this.solids.entries()) {
      this.addSolid(s);
      if (i % 200 === 199) yield;
    }
    const [ox, oz] = [tile.tx * TILE_SIZE, tile.tz * TILE_SIZE];
    for (const f of this.feet)
      this.addMass({
        rings: [Array.from(f.ring, (v, i) => v - (i % 2 ? oz : ox))],
        wet: false,
        open: f.door,
      });
    for (let i = 0; i < tile.areas.count; i++)
      if (WET.has(tile.areas.kind[i] ?? 0)) this.addMass({ rings: areaRings(tile, i), wet: true });
  }

  ground(x: number, z: number): number {
    const { tx, tz, ground } = this.tile;
    const [i, j] = [Math.floor(x / TILE_SIZE), Math.floor(z / TILE_SIZE)];
    const by = i || j ? this.around.find((t) => t.tx === tx + i && t.tz === tz + j) : undefined;
    if (by) return groundAt(by.ground, x - i * TILE_SIZE, z - j * TILE_SIZE);
    return groundAt(ground, x, z);
  }

  // 반지름 r인 몸이 건물, 물, 다른 길의 차도, 먼저 놓은 것과 겹치지 않는가
  clear(x: number, z: number, r: number, own = -2): boolean {
    if (x < 0 || z < 0 || x > TILE_SIZE || z > TILE_SIZE) return false;
    const key = this.key(x, z);
    for (const l of this.lanes.get(key) ?? [])
      if (l.road !== own && segmentDistance(x, z, l) < l.half + r) return false;
    return this.open(x, z, r);
  }

  // (x, z)에서 (nx, nz)로 곧게 걸어 드나드는 건물의 문 앞까지의 거리. 막혔거나 멀면 0
  door(x: number, z: number, nx: number, nz: number, own = -2): number {
    const hit = (d: number): Mass | undefined => {
      const [px, pz] = [x + nx * d, z + nz * d];
      return this.masses.get(this.key(px, pz))?.find((q) => pointInRings(q.rings, px, pz));
    };
    for (let d = STEP; d < DOOR_REACH; d += d < 4 ? STEP : 3 * STEP) {
      const [px, pz] = [x + nx * d, z + nz * d];
      if (!inReach(px) || !inReach(pz)) return 0;
      for (const l of this.lanes.get(this.key(px, pz)) ?? [])
        if (!l.walk && l.road !== own && segmentDistance(px, pz, l) < l.half + 0.3) return 0;
      const m = hit(d);
      if (!m) continue;
      while (d > STEP && hit(d - STEP)) d -= STEP; // 성큼 걸어 지나친 만큼 벽까지 물러선다
      return m.open ? d - STEP : 0;
    }
    return 0;
  }

  // (x, z)에서 (nx, nz)로 reach 안에 건물 없이 나란한 다른 큰길이 있다. 왕복 차도 사이의 띠가 그렇다
  between(x: number, z: number, nx: number, nz: number, reach: number, own = -2): boolean {
    for (let d = 0; d < reach; d++) {
      const [px, pz] = [x + nx * d, z + nz * d];
      const key = this.key(px, pz);
      if (this.masses.get(key)?.some((m) => !m.wet && pointInRings(m.rings, px, pz))) return false;
      for (const l of this.lanes.get(key) ?? []) {
        if (!l.wide || (own >= 0 && l.road === own) || segmentDistance(px, pz, l) > l.half)
          continue;
        const [dx, dz] = [l.bx - l.ax, l.bz - l.az];
        if (Math.abs(dx * nx + dz * nz) < 0.35 * Math.hypot(dx, dz)) return true;
      }
    }
    return false;
  }

  // 건물과 물만 본다
  open(x: number, z: number, r: number): boolean {
    for (const m of this.masses.get(this.key(x, z)) ?? []) {
      if (pointInRings(m.rings, x, z)) return false;
      if (!m.wet && nearestEdge(m.rings, x, z).dist < r) return false;
    }
    return true;
  }

  claim(a: P2, b: P2, half: number): void {
    this.addLane({ ax: a[0], az: a[1], bx: b[0], bz: b[1], half, road: -1 });
  }

  // 걸을 띠를 맡아 둔다. 돌려준 함수를 부르면 놓는다
  hold(a: P2, b: P2, half: number): () => void {
    const l: Lane = { ax: a[0], az: a[1], bx: b[0], bz: b[1], half, road: -1, walk: true };
    this.addLane(l);
    return () => (l.half = -10);
  }

  // 두 띠를 잇는 곧은 걸음이 비었는가. 띠끼리는 겹쳐도 된다
  passable(a: P2, b: P2, r: number, owns: readonly number[]): boolean {
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.5);
    for (let i = 0; i <= n; i++) {
      const f = n ? i / n : 0;
      const [x, z] = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
      if (!inReach(x) || !inReach(z)) return false;
      for (const l of this.lanes.get(this.key(x, z)) ?? [])
        if (!l.walk && !owns.includes(l.road) && segmentDistance(x, z, l) < l.half + r)
          return false;
      if (!this.open(x, z, r)) return false;
    }
    return true;
  }

  private key(x: number, z: number): number {
    return Math.floor(x / CELL) * 256 + Math.floor(z / CELL);
  }

  private spread(x0: number, z0: number, x1: number, z1: number, put: (key: number) => void): void {
    const pad = 1;
    const last = Math.floor(TILE_SIZE / CELL);
    const lo = (v: number): number => Math.max(-OUTSIDE, Math.floor((v - pad) / CELL));
    const hi = (v: number): number => Math.min(last + OUTSIDE, Math.floor((v + pad) / CELL));
    for (let ix = lo(x0); ix <= hi(x1); ix++)
      for (let iz = lo(z0); iz <= hi(z1); iz++) put(ix * 256 + iz);
  }

  private addMass(m: Mass): void {
    const box = [Infinity, Infinity, -Infinity, -Infinity] as [number, number, number, number];
    const outer = m.rings[0] ?? [];
    for (let i = 0; i + 1 < outer.length; i += 2) {
      box[0] = Math.min(box[0], outer[i] ?? 0);
      box[1] = Math.min(box[1], outer[i + 1] ?? 0);
      box[2] = Math.max(box[2], outer[i] ?? 0);
      box[3] = Math.max(box[3], outer[i + 1] ?? 0);
    }
    this.spread(...box, (k) => {
      const list = this.masses.get(k);
      if (list) list.push(m);
      else this.masses.set(k, [m]);
    });
  }

  private addLane(l: Lane): void {
    this.spread(
      Math.min(l.ax, l.bx) - l.half,
      Math.min(l.az, l.bz) - l.half,
      Math.max(l.ax, l.bx) + l.half,
      Math.max(l.az, l.bz) + l.half,
      (k) => {
        const list = this.lanes.get(k);
        if (list) list.push(l);
        else this.lanes.set(k, [l]);
      },
    );
  }

  private *addBuildings(t: WorldTile, ox: number, oz: number): Generator<void> {
    const B = t.buildings;
    for (let i = 0; i < B.count; i++) {
      if (i % 40 === 39) yield;
      if ((B.flags[i] ?? 0) & BuildingFlag.part || B.kind[i] === BuildingKind.canopy) continue;
      if ((B.minHeight[i] ?? 0) / 10 > OVERHEAD || this.gone(t, i)) continue;
      const rings = ringsOf(t, i, ox, oz);
      if (rings.length > 0) this.addMass({ rings, wet: false, open: !NO_DOOR.has(B.kind[i] ?? 0) });
    }
  }

  private addSolid(s: Solid): void {
    const [ox, oz] = [this.tile.tx * TILE_SIZE, this.tile.tz * TILE_SIZE];
    const rings = s.rings.map((r) => Array.from(r, (v, i) => v - (i % 2 ? oz : ox)));
    const outer = rings[0];
    if (!outer || s.y0 > this.ground(outer[0] ?? 0, outer[1] ?? 0) + OVERHEAD) return;
    this.addMass({ rings, wet: false });
  }

  private addRoads(t: WorldTile, ox: number, oz: number, own: boolean): void {
    const R = t.roads;
    for (let i = 0; i < R.count; i++) {
      if (isWalkway(R.kind[i] ?? 0) || (R.flags[i] ?? 0) & (RoadFlag.tunnel | RoadFlag.bridge))
        continue;
      const pts = roadLine(t, i);
      const wide = (R.kind[i] ?? 0) <= RoadKind.tertiary;
      for (let k = 1; k < pts.length; k++) {
        const [a, b] = [pts[k - 1], pts[k]];
        if (!a || !b) continue;
        const l = { ax: a[0] + ox, az: a[1] + oz, bx: b[0] + ox, bz: b[1] + oz };
        const near = (v: number, w: number): boolean =>
          Math.max(v, w) > -REACH && Math.min(v, w) < TILE_SIZE + REACH;
        if (!own && !(near(l.ax, l.bx) && near(l.az, l.bz))) continue;
        this.addLane({ ...l, half: (R.width[i] ?? 0) / 8, road: own ? i : -1, wide });
      }
    }
  }
}

export interface Chord {
  a: P2;
  b: P2;
  len: number;
}

const BEND = 0.35; // m, 이만큼 휘기 전까지 한 직선으로 본다
const LONGEST = 80; // m

// 꺾인 선을 곧은 토막으로 나눈다
export function chords(line: readonly P2[]): Chord[] {
  const out: Chord[] = [];
  const add = (a: P2, b: P2): void => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.ceil(len / LONGEST));
    const at = (k: number): P2 => [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
    for (let k = 0; k < n; k++) out.push({ a: at(k), b: at(k + 1), len: len / n });
  };
  let i = 0;
  while (i + 1 < line.length) {
    const a = line[i] as P2;
    let j = i + 1;
    while (j + 1 < line.length) {
      const b = line[j + 1] as P2;
      const seg = { ax: a[0], az: a[1], bx: b[0], bz: b[1] };
      if (line.slice(i + 1, j + 1).some((p) => segmentDistance(p[0], p[1], seg) > BEND)) break;
      j++;
    }
    add(a, line[j] as P2);
    i = j;
  }
  return out;
}
