// 값만 둔다(three, rng 없음): 앱이 읽어도 레이아웃 생성기가 첫 로드 번들에 끌려오지 않는다
import type { Vec2 } from './types';

export const HALF_X = 2200; // m, 400 m 청크 11열(80개 예산)
export const CORE_HALF_X = 2000; // m, 확장 전 지도 끝: 기존 구역과 시드 루프를 여기에 묶어 배치를 그대로 둔다
export const HALF_Z = 1300;
export const EXTENT_X = HALF_X * 2;
export const EXTENT_Z = HALF_Z * 2;
export const SKYLINE_PEAK: Vec2 = { x: -380, z: -80 };
export const MEGA_MIN_H = 250;
export const RIVER_CLEARANCE = 5; // m, 건물이 강 가장자리에서 띄우는 거리

export const SIDEWALK: Record<string, number> = {
  // 구역 종류별 인도 폭(m)
  core: 4,
  midtown: 4,
  sangga: 2,
  hillside: 1,
  apartment: 6,
  industrial: 4,
  megacore: 5,
  corridor: 4,
  oldtown: 2,
  palace: 10,
  brick: 2,
  nightlife: 1.5,
  showroom: 4,
  campus: 3,
  datacenter: 4,
};
