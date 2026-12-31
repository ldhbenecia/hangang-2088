import { FLOOR } from '../../materials/layers';

// 셰이더의 색 표와 순서가 같다(material.ts)
export const Surface = {
  land: 0,
  asphalt: 1,
  asphaltOld: 2,
  paving: 3,
  granite: 4,
  concrete: 5,
  soil: 6,
  grass: 7,
  forest: 8,
  gravel: 9,
  pitch: 10,
  cycle: 11,
  water: 12,
  metal: 13, // 가드와 폴
  lamp: 14,
} as const;

// 재질 라이브러리의 바닥 층(src/materials/layers.ts). -1은 질감 없음
export const SURFACE_FLOOR: Record<keyof typeof Surface, number> = {
  land: FLOOR.concrete,
  asphalt: FLOOR.asphaltNew,
  asphaltOld: FLOOR.asphaltOld,
  paving: FLOOR.paverA,
  granite: FLOOR.granite,
  concrete: FLOOR.concrete,
  soil: FLOOR.soil,
  grass: FLOOR.grass,
  forest: FLOOR.grass,
  gravel: FLOOR.soil,
  pitch: FLOOR.concrete,
  cycle: FLOOR.asphaltNew,
  water: -1,
  metal: -1,
  lamp: -1,
};

export const SURFACE_COLORS: Record<keyof typeof Surface, number> = {
  land: 0x171b1d,
  asphalt: 0x0e1113,
  asphaltOld: 0x161819,
  paving: 0x262a2d,
  granite: 0x2f3437,
  concrete: 0x23292c,
  soil: 0x2e271c,
  grass: 0x1c3420,
  forest: 0x14291a,
  gravel: 0x2b2a27,
  pitch: 0x2c3a2c,
  cycle: 0x3a221e,
  water: 0x07161b,
  metal: 0x14181b,
  lamp: 0x101010,
};

export const Mark = {
  lanes: 1, // 차선과 중앙선
  oneway: 2,
  zebra: 4,
  stopA: 8, // 앞 끝에 신호등
  stopB: 16,
  walk: 32, // 보도: 연석의 빛 띠
  artery: 64, // 큰길: 멀리서도 빛의 줄기로 남는다
  boulevard: 128, // profile.ts의 단면을 쓴다
} as const;
