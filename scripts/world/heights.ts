import { createRng } from '../../src/core/random';
import { BuildingKind, HeightSource } from '../../src/world/format/kinds';
import type { Tags } from './osm';
import { meters } from './tags';

const FLOOR: Record<number, number> = {
  [BuildingKind.house]: 3,
  [BuildingKind.apartments]: 2.9,
  [BuildingKind.office]: 3.9,
  [BuildingKind.commercial]: 3.7,
  [BuildingKind.retail]: 3.6,
  [BuildingKind.hotel]: 3.4,
  [BuildingKind.hospital]: 4,
  [BuildingKind.traditional]: 5,
  [BuildingKind.culture]: 4.5,
  [BuildingKind.station]: 6,
  [BuildingKind.industrial]: 5,
  [BuildingKind.sports]: 8,
  [BuildingKind.shed]: 2.8,
  [BuildingKind.canopy]: 4,
};
const floorHeight = (kind: number): number => FLOOR[kind] ?? 3.5;

export interface HeightInput {
  id: number;
  kind: number;
  area: number; // m²
  tags: Tags;
  roadDistance: number; // 가장 가까운 간선도로까지, m
  nearby: number | undefined; // 둘레에서 높이를 아는 건물의 중앙값, m
}
export interface HeightResult {
  height: number;
  levels: number;
  source: number;
}

const between = (area: number, table: [limit: number, low: number, high: number][]) =>
  table.find(([limit]) => area < limit) ?? table[table.length - 1] ?? [0, 1, 1];

export function buildingHeight(input: HeightInput): HeightResult {
  const { id, kind, area, tags, roadDistance, nearby } = input;
  const perFloor = floorHeight(kind);
  const levels = Number.parseFloat(tags['building:levels'] ?? '');
  const tagged = meters(tags.height);
  if (tagged !== undefined && tagged >= 2 && tagged <= 600) {
    const count = levels > 0 ? levels : tagged / perFloor;
    return { height: tagged, levels: clampLevels(count), source: HeightSource.tagged };
  }
  if (levels > 0 && levels <= 130) {
    return {
      height: Math.max(levels * perFloor + (levels > 3 ? 1.2 : 0.4), 2.5),
      levels: clampLevels(levels),
      source: HeightSource.levels,
    };
  }
  const rng = createRng(id);
  let range: [number, number, number];
  switch (kind) {
    case BuildingKind.shed:
    case BuildingKind.canopy:
      range = [0, 1, 1];
      break;
    case BuildingKind.traditional:
      return {
        height: Math.min(4 + Math.sqrt(area) * 0.22, 14) * rng.range(0.92, 1.08),
        levels: 1,
        source: HeightSource.estimated,
      };
    case BuildingKind.mast:
      return {
        height: Math.min(Math.max(Math.sqrt(area) * 3, 20), 60),
        levels: 1,
        source: HeightSource.estimated,
      };
    case BuildingKind.house:
      range = between(area, [[60, 1, 2], [130, 2, 3], [Infinity, 2, 4]]); // prettier-ignore
      break;
    case BuildingKind.apartments:
      range = between(area, [[280, 4, 5], [500, 5, 12], [Infinity, 12, 20]]); // prettier-ignore
      break;
    case BuildingKind.school:
    case BuildingKind.government:
      range = between(area, [[150, 1, 2], [500, 2, 4], [Infinity, 3, 6]]); // prettier-ignore
      break;
    case BuildingKind.religious:
    case BuildingKind.culture:
    case BuildingKind.station:
    case BuildingKind.sports:
    case BuildingKind.industrial:
      range = between(area, [[200, 1, 2], [900, 2, 3], [Infinity, 2, 4]]); // prettier-ignore
      break;
    case BuildingKind.office:
    case BuildingKind.hotel:
    case BuildingKind.hospital:
      range = between(area, [[150, 4, 6], [400, 6, 10], [900, 9, 15], [Infinity, 12, 20]]); // prettier-ignore
      break;
    case BuildingKind.retail:
      range = between(area, [[60, 1, 2], [130, 2, 4], [300, 3, 6], [800, 4, 9], [Infinity, 2, 6]]); // prettier-ignore
      break;
    default:
      range = between(area, [[60, 1, 2], [130, 2, 4], [300, 3, 6], [800, 4, 9], [Infinity, 6, 14]]); // prettier-ignore
  }
  let floors = rng.range(range[1], range[2] + 1);
  const follows = kind !== BuildingKind.shed && kind !== BuildingKind.canopy && area > 130;
  // 단지의 동들은 넓이와 상관없이 이웃 동과 높이가 비슷하다
  const complex = nearby !== undefined && tags.building === 'apartments';
  if (follows && roadDistance < 40) floors *= 1.35;
  if (follows && nearby !== undefined) {
    const pull = complex ? 0.85 : 0.3;
    floors = floors ** (1 - pull) * (nearby / perFloor) ** pull;
  }
  const count = Math.max(1, complex ? Math.round(floors) : Math.floor(floors));
  return {
    height: count * perFloor + (count > 3 ? 1.2 : 0.4),
    levels: clampLevels(count),
    source: HeightSource.estimated,
  };
}

const clampLevels = (levels: number) => Math.min(Math.max(Math.round(levels), 1), 255);
