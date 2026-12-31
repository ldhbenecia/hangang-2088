// 워커도 쓰므로 배치 코드(signBase)와 떼어 둔다
export const Anim = {
  none: 0,
  flicker: 1,
  scroll: 2,
  broken: 3,
  fill: 4,
  frames: 5, // 셀에 나란히 든 그림 두 장을 번갈아
  strip: 6, // 셀 없이 간판 색으로 흐르는 LED 띠
  ticker: 7, // scroll에 LED 점 격자
} as const;
export type AnimMode = (typeof Anim)[keyof typeof Anim];
