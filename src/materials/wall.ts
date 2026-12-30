import type { MaterialLayer } from './shared';

// 번호는 정점 속성과 타일 자료에 저장된다. 순서를 바꾸지 말고 끝에만 더한다
export const WALL = {
  oldBrick: 0,
  brownBrick: 1,
  plaster: 2, // 벗겨지고 덧칠한 미장
  tile: 3,
  concrete: 4, // 얼룩진 콘크리트
  corrugated: 5,
  rust: 6,
  paintedRust: 7,
  metalPanel: 8,
  composite: 9, // 탄소·세라믹 구조재
  machinery: 10, // 판, 리벳, 환기 살이 섞인 설비 외피
  blackGlass: 11,
} as const;

export const WALL_LAYERS: readonly MaterialLayer[] = [
  { file: 'old-brick', period: 2, loose: false },
  { file: 'brown-brick', period: 2, loose: false },
  { file: 'plaster', period: 2, loose: true },
  { file: 'tile', period: 1, loose: false },
  { file: 'concrete', period: 2, loose: true },
  { file: 'corrugated', period: 2, loose: false },
  { file: 'rust', period: 2, loose: true },
  { file: 'painted-rust', period: 2, loose: true },
  { file: 'metal-panel', period: 4, loose: false },
  { file: 'composite', period: 2, loose: false },
  { file: 'machinery', period: 4, loose: false },
  { file: 'black-glass', period: 4, loose: false },
];
