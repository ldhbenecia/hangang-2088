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
