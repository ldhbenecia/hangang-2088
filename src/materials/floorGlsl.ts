import { FLOOR_BAKED } from './bakedFloor';
import { FLOOR, FLOOR_LAYERS } from './floor';
import { surfaceGlsl } from './surfaceGlsl';

export const floorGlsl = (): string =>
  surfaceGlsl('floor', FLOOR_LAYERS, FLOOR_BAKED, FLOOR.concrete);
