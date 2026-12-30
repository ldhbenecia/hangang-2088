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
} as const;

export const SURFACE_COLORS: Record<keyof typeof Surface, number> = {
  land: 0x24231f,
  asphalt: 0x15181a,
  asphaltOld: 0x1c1e1e,
  paving: 0x3a3833,
  granite: 0x45443f,
  concrete: 0x34342f,
  soil: 0x2e271c,
  grass: 0x1c3420,
  forest: 0x14291a,
  gravel: 0x2b2a27,
  pitch: 0x2c3a2c,
  cycle: 0x3a221e,
  water: 0x07161b,
};

export const Mark = {
  lanes: 1, // 차선과 중앙선
  oneway: 2,
  zebra: 4,
  stopA: 8, // 앞 끝에 신호등
  stopB: 16,
  walk: 32, // 보도: 연석과 가로등 빛
} as const;
