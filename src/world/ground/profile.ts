// 2088년 큰길의 단면. 가운데(일방통행이면 왼쪽 끝)에서 바깥으로 셔틀 레일, 포드 차로, 충전 띠, 녹지와 보행 띠.
// 지오메트리(build.ts)와 셰이더(material.ts)가 같은 값을 쓴다
export const RAIL = 3; // m, 일방통행 차도의 레일 띠
export const RAIL_HALF = 1.7; // m, 양방향 차도에서 가운데부터 한쪽
export const CHARGE = 0.5; // m
export const POD_LANE = 3.3; // m
const MIN_SIDE = 1.6; // m
const MAX_LANES = 3;
export const POLE_GAP = 32; // m
export const MIN_BOULEVARD = 9; // m, 차도 전체 폭

export interface Profile {
  rail: number; // m
  lanes: number; // 한 방향의 포드 차로 수
  side: number; // m, 녹지와 보행 띠
}

export function boulevard(half: number, oneway: boolean): Profile | null {
  if (half * 2 < MIN_BOULEVARD) return null;
  const width = oneway ? half * 2 : half;
  const rail = oneway ? RAIL : RAIL_HALF;
  const room = width - rail - CHARGE - MIN_SIDE;
  if (room < POD_LANE) return null;
  const lanes = Math.min(MAX_LANES, Math.floor(room / POD_LANE));
  return { rail, lanes, side: width - rail - CHARGE - lanes * POD_LANE };
}
