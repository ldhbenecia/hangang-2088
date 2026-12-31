import { clamp } from '../../city/math';
import type { SearchKind, WorldSearch } from '../../world/format/search';
import type { Pose } from '../motion';

export interface Place {
  name: string;
  kind: string;
  x: number;
  y: number;
  z: number;
  size: number;
}

interface Entry extends Place {
  key: string;
  bare: string; // '역'을 뗀 이름
  en: string;
  words: string[]; // 영어 이름의 낱말. 'DDP'처럼 줄인 이름이 뒤에 붙어 있기도 하다
}

const KIND_TEXT: Readonly<Record<string, string>> = {
  station: '역',
  district: '구',
  dong: '동',
  landmark: '명소',
  building: '건물',
  complex: '아파트',
  bridge: '다리',
  mountain: '산',
  river: '물길',
  park: '공원',
  palace: '궁',
  campus: '학교',
  road: '길',
  junction: '교차로',
} satisfies Record<SearchKind, string>;
export const isTall = (kind: string): boolean => TALL.has(kind);
export const kindText = (kind: string): string => KIND_TEXT[kind] ?? '';

const HANGUL = 0xac00;
const HANGUL_END = 0xd7a3;
const FINALS = 28; // 받침의 수(없음 포함)
const SYLLABLES = 21 * FINALS; // 초성 하나의 글자 수
const INITIALS = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';

export const normalize = (s: string): string =>
  s
    .normalize('NFC') // macOS에서 붙여 넣은 글은 자모가 풀려 있기도 하다
    .toLowerCase()
    .replace(/[\s·.,()'-]+/g, '');

// q는 사용자가 치는 중인 글자: 초성만 있거나 받침이 아직 없을 수 있다
function sameLetter(q: string, t: string, typing: boolean): boolean {
  if (q === t) return true;
  const code = t.charCodeAt(0);
  if (code < HANGUL || code > HANGUL_END) return false;
  const initial = INITIALS.indexOf(q);
  if (initial >= 0) return Math.floor((code - HANGUL) / SYLLABLES) === initial;
  const own = q.charCodeAt(0) - HANGUL;
  if (!typing || own < 0 || own % FINALS !== 0) return false;
  return Math.floor((code - HANGUL) / FINALS) === own / FINALS;
}

function find(text: string, q: string): number {
  for (let i = 0; i + q.length <= text.length; i++) {
    let k = 0;
    while (k < q.length && sameLetter(q[k] as string, text[i + k] as string, k === q.length - 1))
      k++;
    if (k === q.length) return i;
  }
  return -1;
}

const LAST = new Set(['road', 'junction']); // 건물이나 역과 이름이 같으면 뒤로 간다

// 작을수록 가깝다. 맞지 않으면 -1
function rank(e: Entry, q: string): number {
  if (e.key === q || e.bare === q || e.en === q) return LAST.has(e.kind) ? 1 : 0;
  const at = find(e.key, q);
  if (at === 0 || e.words.includes(q)) return 2;
  if (q.length >= 2 && e.en.startsWith(q)) return 3;
  if (at > 0) return 4;
  return q.length >= 3 && e.en.includes(q) ? 5 : -1;
}

export function createSearch(
  data: WorldSearch,
  inside: (x: number, z: number) => boolean,
): (query: string, limit?: number) => Place[] {
  const entries: Entry[] = [];
  data.names.forEach((name, i) => {
    const x = data.x[i] ?? 0;
    const z = data.z[i] ?? 0;
    if (!inside(x, z)) return;
    const kind = data.kinds[data.kind[i] ?? -1] ?? '';
    const key = normalize(name);
    entries.push({
      name,
      kind,
      x,
      y: data.y[i] ?? 0,
      z,
      size: data.size[i] ?? 0,
      key,
      bare: kind === 'station' ? key.replace(/역$/, '') : key,
      en: normalize(data.en[i] ?? ''),
      words: (data.en[i] ?? '').toLowerCase().split(/[\s-]+/),
    });
  });
  return (query, limit = 8) => {
    const q = normalize(query);
    if (!q) return [];
    const byRank: Entry[][] = [[], [], [], [], [], []];
    for (const e of entries) {
      const r = rank(e, q);
      if (r >= 0) byRank[r]?.push(e);
    }
    return byRank.flat().slice(0, limit);
  };
}

const TALL = new Set(['building', 'landmark']);
const WIDE = new Set(['mountain', 'park', 'palace', 'campus', 'complex', 'district', 'dong']);

// 지금 보던 쪽에서 그 자리를 내려다본다
export function placePose(p: Place, from: Pose): Pose {
  const building = TALL.has(p.kind);
  const dist = building
    ? clamp(p.size * 2.4, 260, 1400) // 낮고 넓은 건물도 다 보이게
    : WIDE.has(p.kind)
      ? clamp(p.size * 2.2, 500, 3000)
      : clamp(p.size * 1.5, 320, 900);
  let dx = from.position.x - from.target.x;
  let dz = from.position.z - from.target.z;
  const len = Math.hypot(dx, dz);
  if (len < 1) [dx, dz] = [0, 1];
  else [dx, dz] = [dx / len, dz / len];
  const y = p.y + (building ? p.size * 0.45 : 10);
  return {
    target: { x: p.x, y, z: p.z },
    position: { x: p.x + dx * dist * 0.8, y: y + dist * 0.6, z: p.z + dz * dist * 0.8 },
  };
}
