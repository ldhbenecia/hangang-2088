// boot.ts도 읽으므로 다른 모듈을 import하지 않는다
export type WorldName = 'old' | 'real';

export const DEFAULT_WORLD: WorldName = 'old'; // ?world=가 없을 때 여는 도시. 기본 화면은 이 한 줄로 바뀐다

export function worldOf(search: string, fallback: WorldName = DEFAULT_WORLD): WorldName {
  const w = new URLSearchParams(search).get('world');
  return w === 'old' || w === 'real' ? w : fallback;
}

export const isRealWorld = (search: string): boolean => worldOf(search) === 'real';
