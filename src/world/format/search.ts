// public/world/v0/search.json: 이름으로 찾는 자리. 중요한 이름이 앞에 오고, 열마다 배열 하나다.
export const SEARCH_KINDS = [
  'district',
  'station',
  'landmark',
  'mountain',
  'river',
  'bridge',
  'palace',
  'dong',
  'park',
  'campus',
  'road',
  'junction',
  'complex', // 아파트 단지
  'building',
] as const;
export type SearchKind = (typeof SEARCH_KINDS)[number];

export interface WorldSearch {
  kinds: readonly string[];
  names: string[];
  en: string[]; // 없으면 ''
  kind: number[]; // kinds의 번호
  x: number[]; // 기준점에서 잰 m의 정수
  y: number[]; // 땅의 해발 m. 다리는 상판, 산은 봉우리
  z: number[];
  size: number[]; // m. 건물은 높이, 나머지는 반지름
}
