import { WALL_BAKED } from './bakedWall';
import { floorGlsl } from './floorGlsl';
import type { MaterialSet } from './shared';
import { surfaceGlsl } from './surfaceGlsl';
import { WALL, WALL_LAYERS } from './wall';

export const materialGlsl = (set: MaterialSet): string =>
  set === 'floor' ? floorGlsl() : surfaceGlsl('wall', WALL_LAYERS, WALL_BAKED, WALL.plaster);
