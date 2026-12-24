import type { Color } from 'three';

// 워커가 싣고 메시가 읽는 배열 형식. 생성 코드(greenbelt.ts)가 첫 묶음에 딸려 오지 않게 따로 둔다
export const TREE_STRIDE = 8; // x, y, z, 무리 종류, 크기 배율, shade, 지면 기울기 dy/dx, dy/dz
export const PYLON_STRIDE = 4; // 줄 번호, x, y, z

// 카드 한 장이 나무 몇 그루의 무리다. 번호가 배열과 그림판의 열이다
export const CLUMP = {
  broad: 0, // 활엽수 셋
  edge: 1, // 활엽수 하나와 관목
  mixed: 2, // 활엽수와 침엽수
  conifer: 3, // 침엽수 셋
  shrub: 4, // 관목 무리
  single: 5, // 홀로 선 활엽수
} as const;

export interface ClumpBox {
  size: number; // m, 정사각형 카드의 변
  cy: number; // m, 카드 가운데 높이
  r: number; // m, 도로와 건물에서 떨어질 반경
}

export const CLUMP_BOXES: readonly ClumpBox[] = [
  { size: 18.5, cy: 5.3, r: 10 },
  { size: 16.5, cy: 4.3, r: 9 },
  { size: 18, cy: 6.6, r: 9 },
  { size: 18, cy: 6.9, r: 7.5 },
  { size: 8, cy: 0.9, r: 4 },
  { size: 13.5, cy: 4.7, r: 5.5 },
];

export const ATLAS_CELL = 128; // px
export const ATLAS_PITCH = [0.14, 0.9] as const; // rad, 줄마다 내려다보는 각. 아래 줄은 옆, 위 줄은 하늘에서

export interface TreeFill {
  sky: Color; // env.surfaceFill, 알베도에 곱한다
  night: Color; // env.fillColor, 발광으로 더한다
}

// 달과 도시 빛이 없는 산에서도 수관 윗면이 땅과 갈리게 한다. 위를 볼수록, 잎이 밝을수록 더 받는다
export const CANOPY_NIGHT = /* glsl */ `
float canopyNight( vec3 n, float leaf ) {
  float up = 0.5 + 0.5 * dot( n, normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz ) );
  return ( 0.5 + 1.3 * up * up ) * ( 0.55 + 0.9 * leaf );
}
`;

export const FIELD_SIZE = [110, 80] as const; // m, 필지 한 칸
export const FIELD_AXIS = [0.94, 0.34] as const; // 필지 격자의 회전(cos, sin)
export const FIELD_WARP = { u: 20, uLen: 170, v: 16, vLen: 210 } as const; // m, 농로가 곧은 격자로 보이지 않게 휜다. 셰이더도 같은 식을 쓴다

// 셰이더(groundDetail.ts)가 같은 번호를 읽는다
export const FIELD = {
  none: 0, // 농지가 아님: 숲이나 풀밭
  meadow: 1, // 묵은 땅
  paddy: 2, // 논
  dry: 3, // 밭
  greenhouse: 4,
  pond: 5, // 저수지
} as const;

// 농로 가로등. 칸 난수(G)를 섞어 share / 256의 필지에만 하나씩 선다
export const FIELD_LAMP = { u: 30, v: 4, share: 72 } as const;
export const hasFieldLamp = (roll: number): boolean => (roll * 37) % 256 < FIELD_LAMP.share;

export interface FieldCells {
  w: number;
  h: number;
  data: Uint8Array; // RGBA: FIELD, 난수 셋
}

export const FARM_STRIDE = 8; // 종류, x, y, z, 방향(rad), shade, 필지 u와 v 방향 기울기
export const FARM = {
  vault: 0, // 비닐하우스
  vaultLit: 1, // 밤에 불 켠 비닐하우스
  gable: 2, // 박공지붕 농가
  flat: 3, // 새로 지은 농가
  shed: 4, // 농기계 창고
  silo: 5,
  solar: 6, // 태양광 한 줄
  tower: 7, // 수직 농장
  glass: 8, // 자동화 온실. 필지 하나를 덮는다
  post: 10, // 농로의 태양광 가로등과 로봇 충전기
  agri: 9, // 농사를 겸하는 높은 태양광 한 줄
} as const;

export interface Plants {
  trees: Float32Array; // TREE_STRIDE
  farm: Float32Array; // FARM_STRIDE
}
