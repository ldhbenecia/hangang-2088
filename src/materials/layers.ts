// three를 가져오지 않는다: 질감을 굽는 스크립트도 이 표를 쓴다
import { FLOOR_LAYERS } from './floor';
import type { MaterialLayer, MaterialSet } from './shared';
import { WALL_LAYERS } from './wall';

export { FLOOR } from './floor';
export { WALL } from './wall';
export * from './shared';

export const LAYERS: Readonly<Record<MaterialSet, readonly MaterialLayer[]>> = {
  floor: FLOOR_LAYERS,
  wall: WALL_LAYERS,
};

export type MaterialTier = 'high' | 'medium';
// px. 바닥과 벽을 합쳐 high 100 MB, medium 30 MB 안에 들게 벽은 한 단계 낮다
export const DETAIL_SIZE: Readonly<Record<MaterialSet, Readonly<Record<MaterialTier, number>>>> = {
  floor: { high: 1024, medium: 512 },
  wall: { high: 512, medium: 256 },
};

export const detailUrl = (set: MaterialSet, tier: MaterialTier, layer: MaterialLayer): string =>
  `assets/materials/${set}-${layer.file}-${DETAIL_SIZE[set][tier]}.webp`;
export const hueUrl = (set: MaterialSet): string => `assets/materials/${set}-hue.webp`;
