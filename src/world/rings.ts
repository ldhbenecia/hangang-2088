import type { BuildLevel, TilePart } from './buildings/types';
import type { WorldIndexTile } from './format';
import { TILE_SIZE } from './format';

export type Level = BuildLevel;

export interface RingKnobs {
  near: number; // m, 카메라에서 조각 상자까지
  mid: number; // m, 이 안의 타일만 네 조각으로 나눈다
  far: number;
  slack: number; // m, 이만큼 더 멀어져야 레벨을 내리거나 버린다
}

// 그리는 단위. 먼 타일은 통째로 하나(whole), 가까운 타일은 256 m 조각 넷(0..3)
export type Slot = 'whole' | 0 | 1 | 2 | 3;

export interface Want {
  id: string;
  key: string;
  slot: Slot;
  level: Level;
  dist: number;
}

const QUARTER = TILE_SIZE / 2;
export const QUARTERS = [0, 1, 2, 3] as const;

export const tileKey = (tx: number, tz: number): string => `${tx}_${tz}`;
export const slotId = (key: string, slot: Slot): string => `${key}#${slot}`;

export function partOf(slot: Slot): TilePart | undefined {
  if (slot === 'whole') return undefined;
  const x0 = (slot % 2) * QUARTER;
  const z0 = Math.floor(slot / 2) * QUARTER;
  return { x0, z0, x1: x0 + QUARTER, z1: z0 + QUARTER };
}

export function ringKnobs(quality: string): RingKnobs {
  if (quality === 'ci') return { near: 0, mid: 150, far: 700, slack: 60 };
  if (quality === 'low') return { near: 0, mid: 250, far: 1500, slack: 80 };
  if (quality === 'medium') return { near: 90, mid: 350, far: 2200, slack: 60 };
  return { near: 130, mid: 500, far: 3000, slack: 60 };
}

export function boxDistance(
  tile: { tx: number; tz: number },
  x: number,
  z: number,
  above: number, // m, 지붕 위로 뜬 높이
  part: TilePart = { x0: 0, z0: 0, x1: TILE_SIZE, z1: TILE_SIZE },
): number {
  const ox = tile.tx * TILE_SIZE;
  const oz = tile.tz * TILE_SIZE;
  const dx = Math.max(ox + part.x0 - x, 0, x - ox - part.x1);
  const dz = Math.max(oz + part.z0 - z, 0, z - oz - part.z1);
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
    const split = QUARTERS.some((q) => held.has(slotId(key, q)));
    // 위에서 볼 때는 높이가 거리를 다 먹지 않게 반만 센다: 1 km 상공에서도 발밑 도시가 남는다
    const flat = boxDistance(t, cam.x, cam.z, cam.above * 0.5);
    if (flat <= knobs.mid + (split ? knobs.slack : 0)) {
      for (const slot of QUARTERS) {
        const id = slotId(key, slot);
        const part = partOf(slot);
        const reach = knobs.near + (held.get(id) === 'near' ? knobs.slack : 0);
        const close = knobs.near > 0 && boxDistance(t, cam.x, cam.z, cam.above, part) <= reach;
        const dist = boxDistance(t, cam.x, cam.z, cam.above * 0.5, part);
        out.push({ id, key, slot, level: close ? 'near' : 'mid', dist });
      }
      continue;
    }
    const kept = split || held.has(slotId(key, 'whole'));
    // 높이 뜰수록 지평선이 멀어진다
    if (flat <= knobs.far + cam.above + (kept ? knobs.slack : 0)) {
      out.push({ id: slotId(key, 'whole'), key, slot: 'whole', level: 'far', dist: flat });
    }
  }
  return out.sort((a, b) => a.dist - b.dist);
}
