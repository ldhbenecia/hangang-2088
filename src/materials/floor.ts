import type { MaterialLayer } from './shared';

// 번호는 정점 속성과 타일 자료에 저장된다. 순서를 바꾸지 말고 끝에만 더한다
export const FLOOR = {
  asphaltNew: 0,
  asphaltOld: 1,
  paverA: 2,
  paverB: 3,
  granite: 4,
  curb: 5,
  concrete: 6,
  soil: 7,
  grass: 8,
  grating: 9,
  deckPlate: 10,
  deckCeramic: 11,
} as const;

export const FLOOR_LAYERS: readonly MaterialLayer[] = [
  { file: 'asphalt-new', period: 2, loose: true },
  { file: 'asphalt-old', period: 4, loose: true },
  { file: 'paver-a', period: 2, loose: false },
  { file: 'paver-b', period: 2, loose: false },
  { file: 'granite', period: 2, loose: false },
  { file: 'curb', period: 1, loose: true },
  { file: 'concrete', period: 4, loose: true },
  { file: 'soil', period: 2, loose: true },
  { file: 'grass', period: 2, loose: true },
  { file: 'grating', period: 1, loose: false },
  { file: 'deck-plate', period: 1, loose: false },
  { file: 'deck-ceramic', period: 2, loose: false },
];
