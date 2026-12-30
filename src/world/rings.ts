import type { WorldIndexTile } from './format';
import { TILE_SIZE } from './format';

export type Level = 'near' | 'mid';

export interface RingKnobs {
  near: number; // m, 카메라에서 타일 상자까지
  mid: number;
  ground: number; // m, 보도와 골목, 작은 면까지 그리는 거리
  slack: number; // m, 이만큼 더 멀어져야 레벨을 내리거나 버린다
}

export interface Want {
  key: string;
  level: Level;
  dist: number;
}

export const tileKey = (tx: number, tz: number): string => `${tx}_${tz}`;

export function ringKnobs(quality: string): RingKnobs {
  if (quality === 'ci') return { near: 0, mid: 700, ground: 200, slack: 60 };
  if (quality === 'low') return { near: 0, mid: 1500, ground: 250, slack: 80 };
  if (quality === 'medium') return { near: 90, mid: 2200, ground: 350, slack: 60 };
  return { near: 130, mid: 3000, ground: 500, slack: 60 };
}

export function boxDistance(
  tile: { tx: number; tz: number },
  x: number,
  z: number,
  above: number, // m, 지붕 위로 뜬 높이
): number {
  const x0 = tile.tx * TILE_SIZE;
  const z0 = tile.tz * TILE_SIZE;
  const dx = Math.max(x0 - x, 0, x - x0 - TILE_SIZE);
  const dz = Math.max(z0 - z, 0, z - z0 - TILE_SIZE);
  return Math.hypot(dx, dz, Math.max(0, above));
}

// 가까운 것부터. held는 지금 그리고 있는 레벨이고, 경계에서 오락가락하지 않게 slack을 준다
export function selectTiles(
  tiles: readonly Pick<WorldIndexTile, 'tx' | 'tz'>[],
  held: ReadonlyMap<string, Level>,
  cam: { x: number; z: number; above: number },
  knobs: RingKnobs,
): Want[] {
  const out: Want[] = [];
  for (const t of tiles) {
    const key = tileKey(t.tx, t.tz);
    const now = held.get(key);
    // 위에서 볼 때는 높이가 거리를 다 먹지 않게 반만 센다: 1 km 상공에서도 발밑 도시가 남는다
    const flat = boxDistance(t, cam.x, cam.z, cam.above * 0.5);
    const near = boxDistance(t, cam.x, cam.z, cam.above);
    if (knobs.near > 0 && near <= knobs.near + (now === 'near' ? knobs.slack : 0)) {
      out.push({ key, level: 'near', dist: near });
    } else if (flat <= knobs.mid + (now ? knobs.slack : 0)) {
      out.push({ key, level: 'mid', dist: flat });
    }
  }
  return out.sort((a, b) => a.dist - b.dist);
}
