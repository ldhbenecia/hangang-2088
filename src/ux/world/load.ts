import type { WorldPlaces } from '../../world/format/places';
import { indexPlaces, type PlaceIndex } from './places';

export async function loadPlaces(): Promise<PlaceIndex | null> {
  const url = new URL(`${import.meta.env.BASE_URL}world/v0/places.json`, document.baseURI);
  const res = await fetch(url);
  // 정적 서버는 없는 파일에 index.html을 돌려주기도 한다
  if (!res.ok || res.headers.get('content-type')?.includes('text/html')) return null;
  return indexPlaces((await res.json()) as WorldPlaces);
}
