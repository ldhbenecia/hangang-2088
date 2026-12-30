// 셰이더(facadeGlsl.ts)가 읽는 값. 새 세계의 워커도 쓰므로 three나 도시 배치를 import하지 않는다
export const FACADE = {
  plain: 0,
  curtain: 1,
  punched: 2,
  aptSouth: 3,
  aptCorridor: 4,
  emissive: 5,
  dong: 6,
  corrugated: 7,
  awning: 8,
  brick: 9,
  roof: 10, // aFace가 로컬 xz(m), aWin이 (폭, 깊이, 쓰임 a + 8b, 나눔선)
} as const;

export type FacadeType = (typeof FACADE)[keyof typeof FACADE];

// aWin.z로 읽는 진열창 종류
export const SHOP = {
  glass: 1,
  shutter: 2, // 낮에는 열고 밤에 내린 셔터
  kiosk: 3, // 무인 매장
  sash: 4, // 타일 턱과 미닫이문이 남은 낡은 상가
  lobby: 5,
  market: 6,
} as const;

export type ShopKind = (typeof SHOP)[keyof typeof SHOP];

export const NO_DOOR = 0.4; // 로비 종류에 더하면 셰이더가 문을 그리지 않는다
