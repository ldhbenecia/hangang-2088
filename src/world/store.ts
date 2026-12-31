import type { Site, SiteBuilding, SiteHit, SiteRoad } from '../core/site';
import type { Vec3 } from '../city/types';
import {
  AreaKind,
  BuildingFlag,
  BuildingKind,
  PointKind,
  RoadFlag,
  RoadKind,
  TILE_SIZE,
  UNIT,
  groundAt,
  tileOf,
  type WorldIndex,
  type WorldTile,
} from './format';
import { Role, type TileRoles } from './future/plan';
import { LANDMARK_IDS } from './buildings/landmarks';
import { landmarkOf } from './landmarks/seats';
import { pointInRings, pushOut } from './polygon';
import { tileKey } from './rings';
import { VIEWS } from './views';

interface Footprint {
  row: number;
  id: number;
  rings: Float32Array[]; // 절대 좌표
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  y0: number;
  y1: number;
}

interface Entry {
  tile: WorldTile;
  feet: Footprint[];
}

// 타일 밖에서 온 덩어리(src/world/future의 타워, 아크). 상자가 여럿이면 같은 id로 여러 번 넣는다
export interface Solid {
  id: number; // OSM id와 겹치지 않게 음수
  name: string;
  kind: string;
  rings: Float32Array[]; // 절대 좌표 [x, z, …], 첫 고리가 바깥
  y0: number;
  y1: number;
}

export interface WorldStore {
  readonly site: Site;
  setSolids(list: readonly Solid[]): void;
  add(tile: WorldTile, roles: TileRoles | null): void;
  remove(key: string): void;
  has(key: string): boolean;
  tile(key: string): WorldTile | null;
  solids(): readonly Solid[];
  setProgress(done: number, total: number): void;
  setFarLand(ready: () => boolean): void;
}

const KIND_NAME = new Map<number, string>(Object.entries(BuildingKind).map(([k, v]) => [v, k]));
const ROAD_NAME = new Map<number, string>(Object.entries(RoadKind).map(([k, v]) => [v, k]));
const PLACE_REACH = 1500; // m

const centred = (
  f: Pick<Footprint, 'minX' | 'maxX' | 'minZ' | 'maxZ'>,
): Pick<SiteBuilding, 'x' | 'z' | 'w' | 'd'> => ({
  x: (f.minX + f.maxX) / 2,
  z: (f.minZ + f.maxZ) / 2,
  w: f.maxX - f.minX,
  d: f.maxZ - f.minZ,
});

export function ringsOf(tile: WorldTile, b: number, ox: number, oz: number): Float32Array[] {
  const out: Float32Array[] = [];
  const { x, z } = tile.buildingVertices;
  for (let r = tile.buildings.rings[b] ?? 0; r < (tile.buildings.rings[b + 1] ?? 0); r++) {
    const from = tile.buildingRings.vertices[r] ?? 0;
    const to = tile.buildingRings.vertices[r + 1] ?? 0;
    if (to - from < 3) continue;
    const ring = new Float32Array((to - from) * 2);
    for (let v = from; v < to; v++) {
      ring[(v - from) * 2] = (x[v] ?? 0) * UNIT + ox;
      ring[(v - from) * 2 + 1] = (z[v] ?? 0) * UNIT + oz;
    }
    out.push(ring);
  }
  return out;
}

function extent(ring: Float32Array): Pick<Footprint, 'minX' | 'maxX' | 'minZ' | 'maxZ'> {
  const e = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (let k = 0; k < ring.length; k += 2) {
    e.minX = Math.min(e.minX, ring[k] ?? 0);
    e.maxX = Math.max(e.maxX, ring[k] ?? 0);
    e.minZ = Math.min(e.minZ, ring[k + 1] ?? 0);
    e.maxZ = Math.max(e.maxZ, ring[k + 1] ?? 0);
  }
  return e;
}

function footprints(tile: WorldTile, roles: TileRoles | null): Footprint[] {
  const ox = tile.tx * TILE_SIZE;
  const oz = tile.tz * TILE_SIZE;
  const B = tile.buildings;
  const out: Footprint[] = [];
  for (let i = 0; i < B.count; i++) {
    if ((B.flags[i] ?? 0) & BuildingFlag.part) continue; // 전체 윤곽이 충돌을 맡는다
    if (roles?.roles[i] === Role.gone) continue;
    const id = B.id[i] ?? 0;
    const landmark = landmarkOf(tile, i);
    // 부지 전체가 한 윤곽인 탑은 탑이 선 부분만 막는다
    const at = landmark?.anchor ? B.id.indexOf(landmark.anchor) : i;
    const rings = ringsOf(tile, at < 0 ? i : at, ox, oz);
    const outer = rings[0];
    if (!outer) continue;
    const base = (B.base[i] ?? 0) * UNIT;
    const lifted = B.kind[i] === BuildingKind.canopy; // 지붕만 있는 곳은 밑으로 지나간다
    const height = landmark?.h ?? (B.height[i] ?? 0) / 10;
    const y1 = Math.min(base + height, roles?.maxTop[i] ?? Infinity);
    const y0 = lifted ? y1 - 0.5 : base + (B.minHeight[i] ?? 0) / 10;
    out.push({ row: i, id, rings, ...extent(outer), y0, y1 });
  }
  return out;
}

// 시작 자세와 프리셋. 높이는 해발이고 시청 앞 지면이 30 m쯤이다
export function createStore(index: WorldIndex): WorldStore {
  const entries = new Map<string, Entry>();
  const listed = new Set(index.tiles.map((t) => tileKey(t.tx, t.tz)));
  const progress = { done: 0, total: 0 };
  let solids: readonly Solid[] = [];
  let farLand = (): boolean => false;
  let solidFeet: Footprint[] = [];
  let maxHeight = index.tiles.reduce((m, t) => Math.max(m, t.bounds[4]), 0);
  const xs = index.tiles.map((t) => t.tx * TILE_SIZE);
  const zs = index.tiles.map((t) => t.tz * TILE_SIZE);
  const bounds = {
    minX: Math.min(...xs),
    maxX: Math.max(...xs) + TILE_SIZE,
    minZ: Math.min(...zs),
    maxZ: Math.max(...zs) + TILE_SIZE,
  };
  const at = (x: number, z: number): Entry | undefined => {
    const { tx, tz } = tileOf(x, z);
    return entries.get(tileKey(tx, tz));
  };
  // 건물은 중심이 든 타일에만 있어 이웃 타일까지 본다
  function* around(x: number, z: number): Generator<Entry> {
    const { tx, tz } = tileOf(x, z);
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const e = entries.get(tileKey(tx + dx, tz + dz));
        if (e) yield e;
      }
    }
  }
  function* feetNear(x: number, z: number): Generator<Footprint> {
    for (const e of around(x, z)) yield* e.feet;
    yield* solidFeet;
  }
  const local = (e: Entry, x: number, z: number): [number, number] => [
    x - e.tile.tx * TILE_SIZE,
    z - e.tile.tz * TILE_SIZE,
  ];
  const waterAt = (e: Entry, x: number, z: number): number | null => {
    const [lx, lz] = local(e, x, z);
    const A = e.tile.areas;
    for (let i = 0; i < A.count; i++) {
      const kind = A.kind[i] ?? 0;
      if (kind !== AreaKind.water && kind !== AreaKind.river && kind !== AreaKind.pool) continue;
      const rings: number[][] = [];
      for (let r = A.rings[i] ?? 0; r < (A.rings[i + 1] ?? 0); r++) {
        const ring: number[] = [];
        for (
          let v = e.tile.areaRings.vertices[r] ?? 0;
          v < (e.tile.areaRings.vertices[r + 1] ?? 0);
          v++
        ) {
          ring.push((e.tile.areaVertices.x[v] ?? 0) * UNIT, (e.tile.areaVertices.z[v] ?? 0) * UNIT);
        }
        rings.push(ring);
      }
      if (pointInRings(rings, lx, lz)) return (A.surface[i] ?? 0) * UNIT;
    }
    return null;
  };
  const groundHeight = (x: number, z: number): number => {
    const e = at(x, z);
    if (!e) return 0;
    const [lx, lz] = local(e, x, z);
    return groundAt(e.tile.ground, lx, lz);
  };

  const resolve = (p: Vec3, margin: number): Vec3 | null => {
    let cur: Vec3 = { x: p.x, y: p.y, z: p.z };
    let moved = false;
    for (let iter = 0; iter < 6; iter++) {
      let fix: Vec3 | null = null;
      let least = Infinity;
      for (const f of feetNear(cur.x, cur.z)) {
        if (cur.x < f.minX - margin || cur.x > f.maxX + margin) continue;
        if (cur.z < f.minZ - margin || cur.z > f.maxZ + margin) continue;
        if (cur.y < f.y0 - margin || cur.y >= f.y1 + margin - 1e-6) continue;
        const side = pushOut(f.rings, cur.x, cur.z, margin);
        if (!side) continue;
        const up = f.y1 + margin - cur.y;
        const by = Math.min(up, side.by);
        if (by >= least) continue;
        least = by;
        fix =
          up <= side.by
            ? { x: cur.x, y: f.y1 + margin, z: cur.z }
            : { x: side.x, y: cur.y, z: side.z };
      }
      if (!fix) return moved ? cur : null;
      cur = fix;
      moved = true;
    }
    // 여백이 겹치는 좁은 골목: 건물 안에 있을 때만 지붕 위로 올린다
    let top = -Infinity;
    for (const f of feetNear(p.x, p.z)) {
      if (p.y < f.y0 || p.y > f.y1 || !pointInRings(f.rings, p.x, p.z)) continue;
      top = Math.max(top, f.y1);
    }
    return top > -Infinity ? { x: p.x, y: top + margin, z: p.z } : null;
  };

  const rayGround = (o: Vec3, d: Vec3, maxT: number): number | null => {
    const above = (t: number): number => o.y + d.y * t - groundHeight(o.x + d.x * t, o.z + d.z * t);
    if (above(0) <= 0) return 0;
    let prev = 0;
    let t = 0;
    while (t < maxT) {
      const h = above(t);
      if (h <= 0) {
        let lo = prev;
        let hi = t;
        for (let i = 0; i < 24; i++) {
          const mid = (lo + hi) / 2;
          if (above(mid) > 0) lo = mid;
          else hi = mid;
        }
        return hi;
      }
      if (d.y >= 0 && h > 400) return null;
      prev = t;
      t += Math.max(2, Math.min(60, h * 0.5));
    }
    return null;
  };

  const rayFoot = (f: Footprint, o: Vec3, d: Vec3, maxT: number): number | null => {
    let t0 = 0;
    let t1 = maxT;
    for (const [oo, dd, lo, hi] of [
      [o.x, d.x, f.minX, f.maxX],
      [o.y, d.y, f.y0, f.y1],
      [o.z, d.z, f.minZ, f.maxZ],
    ] as const) {
      if (Math.abs(dd) < 1e-9) {
        if (oo < lo || oo > hi) return null;
        continue;
      }
      const a = (lo - oo) / dd;
      const b = (hi - oo) / dd;
      t0 = Math.max(t0, Math.min(a, b));
      t1 = Math.min(t1, Math.max(a, b));
    }
    if (t0 > t1) return null;
    let best = Infinity;
    if (d.y < -1e-9) {
      const t = (f.y1 - o.y) / d.y;
      if (t >= 0 && pointInRings(f.rings, o.x + d.x * t, o.z + d.z * t)) best = t;
    }
    for (const r of f.rings) {
      for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
        const ax = r[j] ?? 0;
        const az = r[j + 1] ?? 0;
        const ex = (r[i] ?? 0) - ax;
        const ez = (r[i + 1] ?? 0) - az;
        const den = d.x * ez - d.z * ex;
        if (Math.abs(den) < 1e-9) continue;
        const t = ((ax - o.x) * ez - (az - o.z) * ex) / den;
        const s = ((ax - o.x) * d.z - (az - o.z) * d.x) / den;
        if (t < 0 || t >= best || s < 0 || s > 1) continue;
        const y = o.y + d.y * t;
        if (y >= f.y0 && y <= f.y1) best = t;
      }
    }
    return best <= maxT ? best : null;
  };

  const raycast = (o: Vec3, d: Vec3, maxT: number): SiteHit | null => {
    const ground = rayGround(o, d, maxT);
    let t = ground ?? maxT;
    let id: number | null = null;
    for (const feet of [solidFeet, ...[...entries.values()].map((e) => e.feet)]) {
      for (const f of feet) {
        const hit = rayFoot(f, o, d, t);
        if (hit !== null && hit < t) {
          t = hit;
          id = f.id;
        }
      }
    }
    const point = { x: o.x + d.x * t, y: o.y + d.y * t, z: o.z + d.z * t };
    if (id !== null) return { kind: 'building', id, point, t };
    return ground === null ? null : { kind: 'ground', point, t };
  };

  const nearestRoad = (x: number, z: number, maxDist: number): SiteRoad | null => {
    let best: SiteRoad | null = null;
    let least = maxDist;
    for (const e of around(x, z)) {
      const { roads: R, roadVertices: V, strings } = e.tile;
      const [lx, lz] = local(e, x, z);
      for (let i = 0; i < R.count; i++) {
        const kind = R.kind[i] ?? 0;
        if (kind > RoadKind.pedestrian || (R.flags[i] ?? 0) & RoadFlag.tunnel) continue;
        for (let v = R.vertices[i] ?? 0; v + 1 < (R.vertices[i + 1] ?? 0); v++) {
          const ax = (V.x[v] ?? 0) * UNIT;
          const az = (V.z[v] ?? 0) * UNIT;
          const dx = (V.x[v + 1] ?? 0) * UNIT - ax;
          const dz = (V.z[v + 1] ?? 0) * UNIT - az;
          const len = Math.hypot(dx, dz);
          if (len < 1e-6) continue;
          const t = Math.min(1, Math.max(0, ((lx - ax) * dx + (lz - az) * dz) / (len * len)));
          const px = ax + dx * t;
          const pz = az + dz * t;
          const dist = Math.hypot(lx - px, lz - pz);
          if (dist >= least) continue;
          least = dist;
          best = {
            name: strings[R.name[i] ?? 0] ?? '',
            kind: ROAD_NAME.get(kind) ?? '',
            x: x - lx + px,
            z: z - lz + pz,
            dirX: dx / len,
            dirZ: dz / len,
            width: (R.width[i] ?? 0) / 4,
            dist,
            oneway: ((R.flags[i] ?? 0) & RoadFlag.oneway) !== 0,
          };
        }
      }
    }
    return best;
  };

  const building = (id: number): SiteBuilding | null => {
    const mine = solidFeet.filter((f) => f.id === id);
    const first = mine[0] && solids[mine[0].row];
    if (first) {
      const y0 = Math.min(...mine.map((f) => f.y0));
      return {
        id,
        name: first.name,
        kind: first.kind,
        height: Math.max(...mine.map((f) => f.y1)) - y0,
        baseY: y0,
        ...centred({
          minX: Math.min(...mine.map((f) => f.minX)),
          maxX: Math.max(...mine.map((f) => f.maxX)),
          minZ: Math.min(...mine.map((f) => f.minZ)),
          maxZ: Math.max(...mine.map((f) => f.maxZ)),
        }),
        synthetic: false,
      };
    }
    for (const { tile, feet } of entries.values()) {
      const f = feet.find((q) => q.id === id);
      if (!f) continue;
      const B = tile.buildings;
      const landmark = landmarkOf(tile, f.row);
      // 이름 없는 전통 건물 가운데 마당을 두른 것
      const galleried = (q: Footprint): boolean =>
        B.kind[q.row] === BuildingKind.traditional && q.rings.length > 1;
      return {
        id,
        name:
          landmark?.name ??
          (tile.strings[B.name[f.row] ?? 0] ||
            (LANDMARK_IDS.get(id) ?? (galleried(f) ? '행각' : ''))),
        kind: KIND_NAME.get(B.kind[f.row] ?? 0) ?? 'unknown',
        height: landmark?.h ?? (B.height[f.row] ?? 0) / 10,
        baseY: (B.base[f.row] ?? 0) * UNIT,
        ...centred(f),
        synthetic: ((B.flags[f.row] ?? 0) & BuildingFlag.synthetic) !== 0,
      };
    }
    return null;
  };

  const placeName = (x: number, z: number): string => {
    let name = '';
    let least = PLACE_REACH;
    for (const { tile } of entries.values()) {
      const P = tile.points;
      for (let i = 0; i < P.count; i++) {
        if (P.kind[i] !== PointKind.place) continue;
        const px = (P.x[i] ?? 0) * UNIT + tile.tx * TILE_SIZE;
        const pz = (P.z[i] ?? 0) * UNIT + tile.tz * TILE_SIZE;
        const d = Math.hypot(px - x, pz - z);
        if (d >= least) continue;
        least = d;
        name = tile.strings[P.name[i] ?? 0] ?? '';
      }
    }
    return name;
  };

  const start = VIEWS[0];
  if (!start) throw new Error('world: no start view');
  const site: Site = {
    bounds,
    get maxHeight() {
      return maxHeight;
    },
    maxDistance: 6000,
    start,
    views: VIEWS,
    groundHeight(x, z) {
      const e = at(x, z);
      if (!e) return 0;
      const ground = groundHeight(x, z);
      return Math.max(ground, waterAt(e, x, z) ?? ground);
    },
    isWater(x, z) {
      const e = at(x, z);
      return e !== undefined && waterAt(e, x, z) !== null;
    },
    loaded(x, z) {
      const { tx, tz } = tileOf(x, z);
      const key = tileKey(tx, tz);
      return entries.has(key) || !listed.has(key);
    },
    nearestRoad,
    resolve,
    raycast,
    building,
    placeName,
    farLand: () => farLand(),
    progress: () => ({ ...progress }),
  };
  return {
    site,
    setSolids(list) {
      solids = list;
      solidFeet = list.flatMap((q, row) => {
        const outer = q.rings[0];
        if (!outer) return [];
        maxHeight = Math.max(maxHeight, q.y1);
        return [{ row, id: q.id, rings: q.rings, ...extent(outer), y0: q.y0, y1: q.y1 }];
      });
    },
    add(tile, roles) {
      entries.set(tileKey(tile.tx, tile.tz), { tile, feet: footprints(tile, roles) });
    },
    remove(key) {
      entries.delete(key);
    },
    has: (key) => entries.has(key),
    solids: () => solids,
    tile: (key) => entries.get(key)?.tile ?? null,
    setProgress(done, total) {
      progress.done = done;
      progress.total = total;
    },
    setFarLand(ready) {
      farLand = ready;
    },
  };
}
