// three를 가져오지 않는다: 타일을 굽는 스크립트와 셰이더 문자열도 이 표를 쓴다
export type MaterialSet = 'floor' | 'wall';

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
} as const;

export const WALL = {
  redBrick: 0,
  brownBrick: 1,
  plaster: 2,
  tile: 3,
  concrete: 4,
  metal: 5,
  stone: 6,
} as const;

export interface MaterialLayer {
  file: string;
  period: number; // m, 질감이 되풀이되는 길이. 2의 거듭제곱만: 512 m 타일의 원점에서 이음매가 없다
  loose: boolean; // 줄눈이 없는 재질: 어긋나게 한 번 더 읽어 반복을 감춘다
}

export const LAYERS: Readonly<Record<MaterialSet, readonly MaterialLayer[]>> = {
  floor: [
    { file: 'asphalt-new', period: 2, loose: true },
    { file: 'asphalt-old', period: 4, loose: true },
    { file: 'paver-a', period: 2, loose: false },
    { file: 'paver-b', period: 2, loose: false },
    { file: 'granite', period: 2, loose: false },
    { file: 'curb', period: 1, loose: true },
    { file: 'concrete', period: 4, loose: true },
    { file: 'soil', period: 2, loose: true },
    { file: 'grass', period: 2, loose: true },
  ],
  wall: [
    { file: 'red-brick', period: 1, loose: false },
    { file: 'brown-brick', period: 2, loose: false },
    { file: 'plaster', period: 2, loose: true },
    { file: 'tile', period: 1, loose: false },
    { file: 'concrete', period: 2, loose: true },
    { file: 'metal', period: 2, loose: false },
    { file: 'stone', period: 2, loose: false },
  ],
};

export const MACRO_PERIOD = 64; // m, 큰 얼룩
export const LUMA_MAX = 3; // 밝기는 평균의 몇 배인지를 0..LUMA_MAX로 담는다
export const HUE_MAX = 2;
export const HUE_SIZE = 256;
export const DETAIL_SIZE = { high: 1024, medium: 512 } as const;
export type MaterialTier = keyof typeof DETAIL_SIZE;

export const detailUrl = (set: MaterialSet, tier: MaterialTier, layer: MaterialLayer): string =>
  `assets/materials/${set}-${layer.file}-${DETAIL_SIZE[tier]}.webp`;
export const hueUrl = (set: MaterialSet): string => `assets/materials/${set}-hue.webp`;
