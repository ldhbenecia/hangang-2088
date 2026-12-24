import { EXTENT_X, EXTENT_Z, HALF_X, HALF_Z } from './constants';
import { CITY_SEED } from './seed';
import type { Layout } from './types';

export const CITY = {
  extentX: EXTENT_X,
  extentZ: EXTENT_Z,
  halfX: HALF_X,
  halfZ: HALF_Z,
  seed: CITY_SEED,
  chunkSize: 400,
} as const;

// boot.ts가 앱 모듈보다 먼저 setLayout으로 한 번 싣는다. 모듈 평가 때는 undefined라 처음 쓸 때 읽는다
export let LAYOUT: Layout;

export function setLayout(layout: Layout): void {
  LAYOUT = layout;
}

export * from './types';
export { SKYLINE_PEAK, MEGA_MIN_H, RIVER_CLEARANCE } from './constants';
export {
  ZONES,
  zoneAt,
  zoneById,
  districtAt,
  bandEdgeZ,
  riversideHalfAt,
  TEHERAN,
} from './districts';
export { baseKind, baseKindOf, isUnbuilt, type BaseKind } from './kinds';
export { SNU_GATE, GWANAK_LIFT } from './gwanak';
export {
  RIVER,
  EMBANK_SLOPE,
  TERRAIN,
  HALF_X,
  ISLANDS,
  MOUNTAINS,
  MOUNTAIN_RANGES,
  SAETGANG,
  riverZ,
  riverFrame,
  riverOffset,
  riverWidthAt,
  parkWidthAt,
  waterSignedDistance,
  islandAt,
  isForest,
  riverCenterDistance,
  riverSignedDistance,
  isNorthOfRiver,
  terrainHeight,
  surfaceHeight,
} from './river';
export {
  highwayCurve,
  highwaySamples,
  onBridge,
  bridgeDeckY,
  MAX_DECK_THICKNESS,
  MIN_ROAD_CLEARANCE,
} from './highways';
export {
  buildingsInAabb,
  buildingContaining,
  buildingsAhead,
  raycastBuildings,
  buildingFaces,
  buildingTop,
  topTier,
  roadSurfaceY,
  ROAD_Y,
  HILL_ROAD_Y,
  allTiers,
  buildingVolumes,
  deckHeightAt,
  placeAt,
  ridgeHeight,
} from './queries';
export { toWorld, toLocal, sideNormal } from './math';
export { CORPS } from './archetypes';
export {
  PALACE_BUILDINGS,
  PALACE_AXIS,
  PALACE_AXIS_X,
  PALACE_GATE_HALF,
  palaceWallAt,
  palaceWallDistance,
} from './palace';
