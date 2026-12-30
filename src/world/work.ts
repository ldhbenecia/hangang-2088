import { buildTileBuildings } from './buildings';
import { inputFromTile } from './buildings/fromTile';
import type { TileBuildingsMesh, TilePart } from './buildings/types';
import { TILE_SIZE, groundAt, type WorldTile } from './format';
import type { TileRoles } from './future/plan';
import { buildGround, type GroundMesh } from './ground/build';
import type { Level } from './rings';

export interface TileJob {
  id: number;
  tx: number;
  tz: number;
  level: Level;
  part?: TilePart; // 없으면 타일 전체
  roles: TileRoles | null; // null이면 모두 옛 건물
  ground: boolean; // 땅과 타일 자료는 처음 한 번만 보낸다
}

export interface TileResult {
  id: number;
  tile: WorldTile | null;
  ground: GroundMesh | null;
  buildings: TileBuildingsMesh | null;
  ms: number;
}

export function buildTile(
  tile: WorldTile,
  near: readonly WorldTile[],
  level: Level,
  withGround: boolean,
  roles: TileRoles | null = null,
  part?: TilePart,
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
      {
        ...inputFromTile(tile, roles ?? undefined, near),
        groundAt: heightAt,
      },
      level,
      part,
    ),
  };
}
