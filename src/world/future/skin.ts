import { NEON } from '../../core/palette';

// 외피 종류. material.ts의 셰이더가 같은 번호를 읽는다
export const SKIN = {
  panel: 0, // 이음매만 있는 금속판
  glass: 1, // 층마다 길게 끊긴 빛의 띠가 흐르는 검은 유리
  ceramic: 2, // 엇갈려 붙인 큰 세라믹 판
  glow: 3, // 발광선. param이 세기
  farm: 4, // 생육등이 켜진 온실
  under: 5, // 덱과 매달린 덩어리의 밑면
  lift: 6, // 승강기가 오르내리는 유리 코어
  hive: 7, // 한 칸씩 끼운 주거 모듈
  garden: 8, // 테라스의 흙과 잎
  tube: 9, // 자기부상 튜브. 면 좌표는 선을 따라간 m, 둘레 0..20
} as const;
export type SkinType = (typeof SKIN)[keyof typeof SKIN];

export const HUE = { cyan: 0, magenta: 1, amber: 2, teal: 3, white: 4, red: 5, violet: 6 } as const;
export type Hue = (typeof HUE)[keyof typeof HUE];

export interface Skin {
  type: SkinType;
  hex: number; // sRGB
  seed: number; // 0..255
  hue: Hue;
  param: number; // 0..1
}

export const NIGHT_ONLY = 255; // glow의 seed. 낮에는 그리지 않는다
export const glow = (hue: Hue, strength = 0.5, seed = 0): Skin => ({
  type: SKIN.glow,
  hex: 0x101416,
  seed,
  hue,
  param: strength,
});

const HUE_HEX = [
  NEON.neonCyan.hex,
  NEON.neonMagenta.hex,
  NEON.neonAmber.hex,
  NEON.neonTeal.hex,
  NEON.neonWhite.hex,
  NEON.neonRed.hex,
  0x9a5cff,
];
export const hueHex = (h: Hue): number => HUE_HEX[h] ?? 0xffffff;
