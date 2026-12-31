// boot.ts도 읽으므로 다른 모듈을 import하지 않는다
export type WorldName = 'old' | 'real';

export const DEFAULT_WORLD: WorldName = 'real'; // ?world=가 없을 때 여는 도시. 기본 화면은 이 한 줄로 바뀐다

export function worldOf(search: string, fallback: WorldName = DEFAULT_WORLD): WorldName {
  const q = new URLSearchParams(search);
  const w = q.get('world');
  if (w === 'old' || w === 'real') return w;
  return q.has('cam') || q.has('district') ? 'old' : fallback; // 옛 도시에만 있는 자리라 전에 공유한 주소가 그대로 열린다
}

export const isRealWorld = (search: string): boolean => worldOf(search) === 'real';
