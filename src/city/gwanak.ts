import { DEG } from './math';
import type { Vec2 } from './types';

// 서울대 정문(샤 모양 문): 캠퍼스 북쪽 끝, 남북으로 난 캠퍼스 중앙로 위에 걸친다. rotY는 캠퍼스 격자각과 같다
export const SNU_GATE = { x: -548, z: 892, rotY: 6 * DEG, span: 22 } as const; // span: 문 폭(m)

// 2088년 상상: 신림 산동네 위 관악산 공원 북쪽 끝 정류장에서 관악산 꼭대기까지 케이블 리프트
export const GWANAK_LIFT: readonly [Vec2, Vec2] = [
  { x: -600, z: 1190 },
  { x: -482, z: 1376 },
];
