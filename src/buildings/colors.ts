// buildings 전용 알베도(sRGB hex). 공용 색은 lighting이 소유한 core/palette.ts에 있음
export const ROAD = {
  asphalt: 0x16181a,
  alley: 0x24262a,
  markWhite: 0x9a9c98,
  markYellow: 0x9a7a2a,
  pavement: 0x2c2e30,
  curb: 0x3c3e3e,
  band: 0x323431, // 대로 띠의 판석. wetSurface.ts가 이 밝기로 차도와 구분한다
  service: 0x15302d, // 서비스 차로의 색 포장
} as const;

export const STREET = {
  stairTread: 0x343634,
  stairRiser: 0x262828,
} as const;

export const TREE = {
  ginkgoBark: 0x221e18,
  ginkgoLeaf: 0x243416,
  planeBark: 0x36342c, // 얼룩 수피라 다른 줄기보다 밝음
  planeLeaf: 0x1a301c,
  cherryBark: 0x1c1416,
  cherryLeaf: 0x1e2f18, // 꽃이 진 잎. 붉은 기가 돌면 낮에 보라색 파라솔로 보인다
  shrub: 0x0c1810,
  grate: 0x1a1c1e,
  guard: 0x2a2e32,
  ring: 0x38d8d0,
  planterCurb: 0x3a3c3a,
  soil: 0x14110e,
} as const;

export const PROP_STREET = {
  metal: 0x34383c,
  benchWood: 0x4a3a2a,
  vendRed: 0x8a2228,
  vendBlue: 0x23407a,
  vendWhite: 0xb8bcbe,
  kiosk: 0x1e2226,
  pod: 0xa8b0b4,
  robot: 0xd0d4d6,
  scooterGreen: 0x2f8a4a,
  scooterOrange: 0xc86a1e,
  scooterWhite: 0xc8cccc,
  subwayWall: 0x5a5e5c,
  subwayStep: 0x4a4c4c,
  glass: 0x2a3a40,
  cartSteel: 0x8a8e8c,
  cartRed: 0x7a2a24,
  cartBlue: 0x2a4a6a,
  tarpOrange: 0xd8641e,
  tarpRed: 0xb02a22,
  tarpBlue: 0x2a5a9a,
  stool: 0xb8302a,
} as const;

export const FACADE_TINT = {
  apartment: 0x6b6e6c,
  hillHouse: [0x5a4a40, 0x4e5450, 0x5c5850, 0x3f4a4c],
  sangga: [0x3a3430, 0x34383a, 0x40383a, 0x2e3436],
  warehouse: [0x3c4a50, 0x504a3e, 0x3a3f42],
} as const;

export const PROP = {
  roofPlant: 0x2e3236,
  craneSteel: 0x4a3a1c,
  craneWeight: 0x2a2c2e,
  helipad: 0x1c2022,
  tankBase: 0x1e2022,
  tanks: [0x2c6f7a, 0x2a5a8c, 0x3a7a6a, 0x8a8f8c, 0x2f6a8a],
  tankGrey: 0x8a8f8c,
  hillTanks: [0x1f8a96, 0x2a6ab0, 0x2a8a9a, 0x3a5aa0],
  sanggaMetal: 0x2a2d30,
  acUnit: 0x8a8e8e,
  greyMetal: 0x3a3e40,
  fireEscape: 0x24272a,
  awnings: [0x5a1a1a, 0x1a4a44, 0x5a3a12, 0x1a2a4a],
  chimney: 0x4a4c4a,
  skylight: 0x4a5c62,
  chimneyBand: 0x6a1a1a,
  planters: [0x1c2a1c, 0x3a2a22],
  pole: 0x3a3a3a,
  outsideStair: 0x3a3c3c,
  exoSteel: 0x3a4046,
  trailDirt: 0x5e4a32,
  pavilionWood: 0x6a2e20,
  pavilionTile: 0x33383a,
  pavilionStone: 0x4a4842,
  pylonSteel: 0x7c8488,
  duct: 0x2a2e30,
  liftShaft: 0x123a40,
  rawConcrete: 0x5c5b56,
  rust: [0x5a3222, 0x6a3a1e, 0x4a2a1e, 0x3e3830],
  rustShade: 0x2a2826,
  serverWall: 0x2c3134,
  serverWalls: [0x2c3134, 0x45423c, 0x22303a, 0x4c5250], // 필지마다 하나
  serverRoofs: [0x6c7274, 0x4c5658, 0x76726a, 0x3c4a54],
  coolingTower: 0x8a8a84,
  pipeHot: 0x7a3a24,
  pipeCold: 0x2c5a6a,
  containers: [0x7a3a26, 0x2a4a6a, 0x5a5e58, 0x7a6a2a, 0x2c5a48],
  serverRoof: 0x6c7274, // 조감에서 녹슨 영등포, 검은 업무지구와 갈리는 흰 지붕
  serverFan: 0x1a1d1f,
  transformer: 0x4a5250,
  platform: 0x6a4a2a, // 옥상 평상
} as const;

export const PLAZA = {
  bench: 0x3a2c20,
  rubber: [0x7a2a22, 0x1f5a5a],
  play: [0xd8a020, 0x2a8ad8, 0xd8402a, 0x3ab04a],
  stone: 0x34383a,
  water: 0x06141a,
  tile: 0x23272a,
  plinth: 0x14181c,
  counter: 0x2a2622,
  walk: 0x3a3c3a,
  glass: 0x101418,
} as const;

export const HILL_ROOF = {
  green: [0x3e6e58, 0x4a7a5e, 0x356452], // 녹색 우레탄 방수 옥상
  concrete: 0x6a6a64,
  tar: 0x34363a,
  tile: 0x6a3428, // 박공 기와
  slate: 0x34506a, // 파란 칼라강판
} as const;

export const APT = {
  lawn: 0x1c3420, // 단지 잔디. 둔치 잔디(park)보다 조금 밝게
  paths: [0x3a3c3a, 0x4a3430, 0x48443a], // 회색 블록, 붉은 벽돌, 베이지 판석
  flowers: [0x8a2a3a, 0x8a6a1a, 0x5a2a6a, 0x9a4a1a],
  bedCurb: 0x4a4c48,
  gateStone: 0x5a5852,
  gateGlow: 0x5ad8e0,
  guardWall: 0x7a7c78,
  barRed: 0x9a2222,
  barWhite: 0xb0b2ae,
} as const;

export const FACADE_DAY = {
  frame: 0.2, // 낮 창틀 알베도(선형)
  slabBand: 0.25, // 낮 층 띠가 벽보다 밝은 비율
  // 유리 알베도는 선형
  glassNight: [0.012, 0.016, 0.02],
  glassDay: [0.045, 0.055, 0.065],
  concreteGain: 0.7,
  metalGain: 0.25,
  groundBounce: 1.5, // 아래를 보는 면이 받는 지면 반사광(하늘 채움 배율). 밤에는 하늘 채움이 0이라 꺼진다
} as const;

export const NIGHT_FILL = {
  // 선형 HDR, 블룸 문턱보다 훨씬 아래
  bounce: [0.012, 0.0075, 0.0035],
  bounceFalloff: 9,
} as const;

export const BRICK_GRAZE = {
  color: [0.21, 0.14, 0.085],
  falloff: 8,
  floor: 0.2,
} as const;
