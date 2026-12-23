// three는 불투명 물체를 거리보다 재질 순으로 먼저 정렬해, 먼저 만든 지면이 건물에 가려질 픽셀까지 칠한다.
// 넓게 깔린 면을 맨 뒤에 그려 깊이 검사로 버린다. 하늘(sky.ts)보다는 앞이어야 한다
export const DRAW_LAST = { road: 50, water: 60, ground: 70 } as const;
