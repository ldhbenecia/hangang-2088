import type { DistrictKind } from '../../city/types';
import {
  AreaKind,
  BuildingFlag,
  BuildingKind,
  PointKind,
  TILE_SIZE,
  UNIT,
  type WorldTile,
} from '../format';
import { pointInRings } from '../polygon';
import { areaRings } from './streets';

const CELL = 64; // m
const N = TILE_SIZE / CELL;

const NIGHT: ReadonlySet<number> = new Set([PointKind.bar, PointKind.food, PointKind.cafe]);
const SHOPS: ReadonlySet<number> = new Set([
  PointKind.shop,
  PointKind.convenience,
  PointKind.service,
  PointKind.pharmacy,
]);
const WORK: ReadonlySet<number> = new Set([
  BuildingKind.office,
  BuildingKind.commercial,
  BuildingKind.government,
  BuildingKind.hotel,
]);
const HOME: ReadonlySet<number> = new Set([BuildingKind.house, BuildingKind.traditional]);
const GREEN: ReadonlySet<number> = new Set([AreaKind.park, AreaKind.forest]);

export interface Mood {
  kind: DistrictKind; // 옷과 로봇의 색을 고르는 옛 도시의 구역 종류
  busy: number; // 0..1, 거리의 붐빔
}

// 가게와 건물의 종류로 64 m 칸마다 동네의 성격을 정한다
export function moodMap(tile: WorldTile): (x: number, z: number) => Mood {
  const grid = (): Float32Array => new Float32Array(N * N);
  const [night, shops, work, home, flats] = [grid(), grid(), grid(), grid(), grid()];
  const at = (x: number, z: number): number => {
    const c = (v: number): number => Math.min(N - 1, Math.max(0, Math.floor(v / CELL)));
    return c(z) * N + c(x);
  };
  const bump = (g: Float32Array, i: number, by: number): void => {
    g[i] = (g[i] ?? 0) + by;
  };
  const P = tile.points;
  for (let i = 0; i < P.count; i++) {
    const k = P.kind[i] ?? 0;
    const c = at((P.x[i] ?? 0) * UNIT, (P.z[i] ?? 0) * UNIT);
    if (NIGHT.has(k)) bump(night, c, k === PointKind.bar ? 3 : 1);
    if (SHOPS.has(k)) bump(shops, c, 1);
  }
  const B = tile.buildings;
  for (let i = 0; i < B.count; i++) {
    if ((B.flags[i] ?? 0) & BuildingFlag.part) continue;
    const k = B.kind[i] ?? 0;
    const v = tile.buildingRings.vertices[B.rings[i] ?? 0] ?? 0;
    const c = at(
      (tile.buildingVertices.x[v] ?? 0) * UNIT,
      (tile.buildingVertices.z[v] ?? 0) * UNIT,
    );
    if (WORK.has(k)) bump(work, c, 1 + (B.height[i] ?? 0) / 300);
    if (HOME.has(k)) bump(home, c, 1);
    if (k === BuildingKind.apartments) bump(flats, c, 2);
  }
  const zones: { kind: DistrictKind; rings: number[][] }[] = [];
  for (let i = 0; i < tile.areas.count; i++) {
    const k = tile.areas.kind[i] ?? 0;
    if (k === AreaKind.heritage) zones.unshift({ kind: 'palace', rings: areaRings(tile, i) });
    else if (GREEN.has(k)) zones.push({ kind: 'park', rings: areaRings(tile, i) });
  }
  const wide = (g: Float32Array, x: number, z: number): number => {
    let sum = 0;
    for (const dx of [-1, 0, 1])
      for (const dz of [-1, 0, 1]) {
        const [px, pz] = [x + dx * CELL, z + dz * CELL];
        if (px < 0 || pz < 0 || px > TILE_SIZE || pz > TILE_SIZE) continue;
        sum += (g[at(px, pz)] ?? 0) * (dx || dz ? 0.5 : 1);
      }
    return sum;
  };
  return (x, z) => {
    const zone = zones.find((q) => pointInRings(q.rings, x, z));
    const n = wide(night, x, z);
    const s = wide(shops, x, z);
    const w = wide(work, x, z);
    const h = wide(home, x, z);
    const f = wide(flats, x, z);
    const busy = Math.min(1, 0.12 + (n + s) / 45 + w / 60);
    if (zone) return { kind: zone.kind, busy: Math.min(0.5, busy) };
    if (n > 26) return { kind: 'nightlife', busy };
    if (w > 7 && w * 2 > s) return { kind: 'core', busy };
    if (s + n > 16) return { kind: 'sangga', busy };
    if (w > 3) return { kind: 'midtown', busy };
    if (f > h) return { kind: 'apartment', busy };
    return { kind: 'oldtown', busy };
  };
}
