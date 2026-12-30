import { buildTileBuildings } from './buildings';
import type { BuildingInput, BuildingUse, RoadInput, TileBuildingsMesh } from './buildings/types';
import {
  BuildingFlag,
  BuildingKind,
  BuildingMaterial,
  RoadFlag,
  RoadKind,
  RoofShape,
  TILE_SIZE,
  UNIT,
  groundAt,
  type WorldTile,
} from './format';
import { buildGround, type GroundMesh } from './ground/build';
import type { Level } from './rings';
import { ringsOf } from './store';

export interface TileJob {
  id: number;
  tx: number;
  tz: number;
  level: Level;
  ground: boolean; // 땅과 타일 자료는 처음 한 번만 보낸다
}

export interface TileResult {
  id: number;
  tile: WorldTile | null;
  ground: GroundMesh | null;
  buildings: TileBuildingsMesh | null;
  ms: number;
}

const USE: Partial<Record<number, BuildingUse>> = {
  [BuildingKind.house]: 'house',
  [BuildingKind.apartments]: 'apartment',
  [BuildingKind.office]: 'office',
  [BuildingKind.commercial]: 'office',
  [BuildingKind.retail]: 'shop',
  [BuildingKind.hotel]: 'hotel',
  [BuildingKind.school]: 'civic',
  [BuildingKind.hospital]: 'civic',
  [BuildingKind.government]: 'civic',
  [BuildingKind.religious]: 'religious',
  [BuildingKind.traditional]: 'heritage',
  [BuildingKind.culture]: 'civic',
  [BuildingKind.station]: 'station',
  [BuildingKind.industrial]: 'warehouse',
  [BuildingKind.parking]: 'parking',
  [BuildingKind.sports]: 'civic',
  [BuildingKind.shed]: 'shed',
  [BuildingKind.canopy]: 'canopy',
};

const ROOF: Partial<Record<number, 'flat' | 'gabled' | 'hipped'>> = {
  [RoofShape.flat]: 'flat',
  [RoofShape.gabled]: 'gabled',
  [RoofShape.hipped]: 'hipped',
  [RoofShape.pyramidal]: 'hipped',
};

const MATERIAL = new Map<number, string>(Object.entries(BuildingMaterial).map(([k, v]) => [v, k]));
const NEIGHBOUR_REACH = 20; // m, 이웃 타일의 길을 이만큼까지 건물에 알려 준다

const hex565 = (c: number): string => {
  const r = Math.round((((c >> 11) & 31) * 255) / 31);
  const g = Math.round((((c >> 5) & 63) * 255) / 63);
  const b = Math.round(((c & 31) * 255) / 31);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
};

export function roadRank(kind: number): number {
  if (kind <= RoadKind.primary) return 3;
  if (kind <= RoadKind.tertiary) return 2;
  return kind <= RoadKind.livingStreet || kind === RoadKind.busway ? 1 : 0;
}

export function buildingInputs(tile: WorldTile): BuildingInput[] {
  const B = tile.buildings;
  const out: BuildingInput[] = [];
  for (let i = 0; i < B.count; i++) {
    const flags = B.flags[i] ?? 0;
    const kind = B.kind[i] ?? 0;
    if (flags & BuildingFlag.hasParts) continue;
    const rings = ringsOf(tile, i, 0, 0);
    if (rings.length === 0) continue;
    const height = Math.max(2.4, (B.height[i] ?? 0) / 10);
    const b: BuildingInput = {
      id: B.id[i] ?? 0,
      rings,
      height,
      use: USE[kind] ?? 'unknown',
      baseY: (B.base[i] ?? 0) * UNIT,
    };
    const lift = (B.minHeight[i] ?? 0) / 10;
    if (lift > 0 && lift < height) b.minHeight = lift;
    if (B.levels[i]) b.levels = B.levels[i];
    const name = tile.strings[B.name[i] ?? 0];
    if (name) b.name = name;
    const roof = ROOF[B.roofShape[i] ?? 0];
    if (roof) b.roof = roof;
    if (B.roofHeight[i]) b.roofHeight = (B.roofHeight[i] ?? 0) / 10;
    if (B.material[i]) b.material = MATERIAL.get(B.material[i] ?? 0);
    if (B.colour[i]) b.colour = hex565(B.colour[i] ?? 0);
    out.push(b);
  }
  return out;
}

function roadInputs(tile: WorldTile, near: readonly WorldTile[]): RoadInput[] {
  const out: RoadInput[] = [];
  for (const t of [tile, ...near]) {
    const ox = (t.tx - tile.tx) * TILE_SIZE;
    const oz = (t.tz - tile.tz) * TILE_SIZE;
    const own = t === tile;
    for (let i = 0; i < t.roads.count; i++) {
      if ((t.roads.flags[i] ?? 0) & (RoadFlag.tunnel | RoadFlag.bridge)) continue;
      const pts: number[] = [];
      let close = own;
      for (let v = t.roads.vertices[i] ?? 0; v < (t.roads.vertices[i + 1] ?? 0); v++) {
        const x = (t.roadVertices.x[v] ?? 0) * UNIT + ox;
        const z = (t.roadVertices.z[v] ?? 0) * UNIT + oz;
        pts.push(x, z);
        const lo = -NEIGHBOUR_REACH;
        const hi = TILE_SIZE + NEIGHBOUR_REACH;
        close ||= x > lo && x < hi && z > lo && z < hi;
      }
      if (!close || pts.length < 4) continue;
      out.push({
        pts,
        halfWidth: (t.roads.width[i] ?? 0) / 8,
        rank: roadRank(t.roads.kind[i] ?? 0),
      });
    }
  }
  return out;
}

export function buildTile(
  tile: WorldTile,
  near: readonly WorldTile[],
  level: Level,
  withGround: boolean,
): Pick<TileResult, 'ground' | 'buildings'> {
  const byKey = new Map(near.map((t) => [`${t.tx}_${t.tz}`, t]));
  const heightAt = (x: number, z: number): number => {
    const tx = tile.tx + Math.floor(x / TILE_SIZE);
    const tz = tile.tz + Math.floor(z / TILE_SIZE);
    const t = byKey.get(`${tx}_${tz}`);
    if (!t) return groundAt(tile.ground, x, z);
    return groundAt(t.ground, x - (tx - tile.tx) * TILE_SIZE, z - (tz - tile.tz) * TILE_SIZE);
  };
  return {
    ground: withGround ? buildGround(tile, heightAt) : null,
    buildings: buildTileBuildings(
      { buildings: buildingInputs(tile), roads: roadInputs(tile, near), groundAt: heightAt },
      level,
    ),
  };
}
