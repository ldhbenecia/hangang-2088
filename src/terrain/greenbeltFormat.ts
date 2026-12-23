// 워커가 싣고 메시가 읽는 배열 형식. 생성 코드(greenbelt.ts)가 첫 묶음에 딸려 오지 않게 따로 둔다
export const TREE_STRIDE = 8; // x, y, z, r, h, shade, 지면 기울기 dy/dx, dy/dz
export const PYLON_STRIDE = 4; // 줄 번호, x, y, z

export type TreeKind = 'conifer' | 'broadleaf' | 'shrub';

// 메시는 데이터에 종류를 따로 싣지 않고 높이와 반경으로 되읽는다
export function treeKindOf(r: number, h: number): TreeKind {
  const k = h / r;
  return k > 1 ? 'conifer' : h < 6 ? 'shrub' : 'broadleaf';
}
