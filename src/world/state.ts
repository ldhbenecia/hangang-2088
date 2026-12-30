import type { WorldIndex } from './format';
import type { Plan } from './future/plan';
import type { WorldStore } from './store';

export interface WorldState {
  index: WorldIndex;
  store: WorldStore;
  plan: Plan | null; // 2088년의 계획. 없으면 옛 건물이 모두 남는다
  base: string | null; // 타일 폴더의 절대 주소. null이면 예시 타일
}

// prepare.ts가 부팅 때 채우고 index.ts가 읽는다
export const world: { state: WorldState | null } = { state: null };
