import { LAYOUT, placeAt, type BuildingSpec, type Layout } from '../city/layout';
import type { SiteBuilding } from '../core/site';

// 문자열 키: 새 레이아웃이 ux보다 먼저 아키타입이나 종류를 추가할 수 있다.
export const ARCHETYPE_KO: Readonly<Record<string, string>> = {
  setbackTower: '셋백 타워',
  cylinderTower: '원통 타워',
  bracedTower: '브레이싱 타워',
  cantileverTower: '캔틸레버 타워',
  twinTower: '쌍둥이 타워',
  officeSlab: '업무 빌딩',
  sangga: '상가 건물',
  apartmentSlab: '판상형 아파트',
  hillHouse: '산동네 주택',
  warehouse: '창고',
  pavilion: '강변 매점',
  taperTower: '테이퍼 타워',
  mediaSlab: '미디어 슬래브',
  lowOffice: '저층 업무',
  hanokRow: '기와 상가',
  palaceHall: '전각',
  brickWarehouse: '벽돌 창고',
  showroomBox: '쇼룸',
  skeleton: '미완공 골조',
  serverBlock: '데이터센터',
  marketHall: '시장',
  gosiwon: '고시원',
};

export const DISTRICT_KO: Readonly<Record<string, string>> = {
  core: '도심',
  midtown: '업무지구',
  sangga: '상가',
  hillside: '산동네',
  apartment: '아파트 단지',
  industrial: '공업지역',
  riverside: '강변',
  megacore: '고층 중심',
  corridor: '간선 업무축',
  oldtown: '옛 도심',
  palace: '궁궐',
  brick: '벽돌 창고가',
  nightlife: '유흥가',
  showroom: '쇼룸 거리',
  campus: '대학 캠퍼스',
  datacenter: '데이터센터 단지',
  park: '공원',
};

export const ARCHETYPE_FALLBACK = '건물';

export const DISTRICT_FALLBACK = '구역';

const own = (table: Readonly<Record<string, string>>, key: string): string | undefined =>
  Object.hasOwn(table, key) ? table[key] : undefined;

export function archetypeLabel(archetype: string): string {
  return own(ARCHETYPE_KO, archetype) ?? ARCHETYPE_FALLBACK;
}

const PALACE_PART_KO: Readonly<Record<string, string>> = { gate: '문', pavilion: '정자' };

// 랜드마크는 tier 아키타입이 아니라 고유 형태로 그려지므로 아키타입 이름이 맞지 않는다
export const LANDMARK_KO: Readonly<Record<string, string>> = {
  'yeouido-assembly': '의사당',
  'dongdaemun-plaza': '전시·문화시설',
  heunginjimun: '성문',
  sungnyemun: '성문',
  'seoul-station': '옛 역사',
  'jongno-tower': '고층 업무·전망',
  'yeongdong-hall': '전시·컨벤션',
  'sangam-stadium': '경기장',
  'jamsil-stadium': '경기장',
  'yongsan-apex': '초고층 업무',
  'yeouido-gold': '초고층 업무',
  'yeouido-parc1': '초고층 업무',
  'jamsil-blade': '초고층 전망탑',
  'noryangjin-market': '수산시장',
};

export function buildingKindLabel(b: Pick<BuildingSpec, 'archetype' | 'tags'>): string {
  const lm = b.tags.landmark;
  const part = b.tags.palacePart;
  return (
    (lm && own(LANDMARK_KO, lm)) ||
    (part && own(PALACE_PART_KO, part)) ||
    archetypeLabel(b.archetype)
  );
}

export function zoneLabel(L: Pick<Layout, 'districts'>, zoneId: string, kind: string): string {
  const name = L.districts.find((z) => z.id === zoneId)?.name;
  return name || own(DISTRICT_KO, kind) || DISTRICT_FALLBACK;
}

export interface CardInfo {
  zone: string;
  name: string;
  sub: string;
  height: string;
  floors: string;
  archetype: string;
}

export function buildingCard(
  b: BuildingSpec,
  L: Pick<Layout, 'districts' | 'places'> = LAYOUT,
): CardInfo {
  const place = placeAt(L, b.x, b.z);
  const zone =
    place && place.landmark !== b.tags.landmark ? place.name : zoneLabel(L, b.zoneId, b.district);
  const sub: string[] = [];
  if (b.tags.corp) sub.push(b.tags.corp);
  if (b.tags.complex) sub.push(b.tags.dong ? `${b.tags.complex} ${b.tags.dong}동` : b.tags.complex);
  else if (b.tags.dong) sub.push(`${b.tags.dong}동`);
  if (b.tags.cross) sub.push('옥상 십자가');
  return {
    zone: zone.toUpperCase(),
    name: b.tags.name,
    sub: sub.join(' · '),
    height: `${Math.round(b.h + b.spireH)} m`,
    floors: `${b.floors}층`,
    archetype: buildingKindLabel(b),
  };
}

// 새 세계의 건물과 동네 이름
export interface SiteSubject {
  site: SiteBuilding;
  zone: string;
}

export type CardSubject = BuildingSpec | SiteSubject;

// world/format/kinds.ts의 BuildingKind 이름
export const SITE_KIND_KO: Readonly<Record<string, string>> = {
  house: '주택',
  apartments: '공동주택',
  office: '업무 빌딩',
  commercial: '상업 건물',
  retail: '상가 건물',
  hotel: '호텔',
  school: '학교',
  hospital: '병원',
  government: '관공서',
  religious: '종교 시설',
  traditional: '전통 건축',
  culture: '문화 시설',
  station: '역',
  industrial: '공장·창고',
  parking: '주차장',
  sports: '체육 시설',
  shed: '부속 건물',
  canopy: '지붕 구조물',
  mast: '철탑', // 통신탑과 송전탑
  tower: '초고층 타워', // 여기부터는 world/future/solids.ts가 붙인다
  arc: '거대 구조물',
  deck: '보행 덱',
  tube: '자기부상 튜브',
  skybridge: '공중 다리',
};

const NO_FLOORS = new Set(['canopy', 'mast', 'deck', 'tube', 'skybridge']);
const FLOOR_M = 3.6; // m, 층수 자료가 없을 때의 층 높이

export function siteCard({ site: b, zone }: SiteSubject): CardInfo {
  const kind = own(SITE_KIND_KO, b.kind) ?? ARCHETYPE_FALLBACK;
  const aloft = b.kind === 'station' && b.id < 0; // 공중의 자기부상 역. 땅의 역 건물은 OSM 번호라 양수다
  return {
    zone,
    name: b.name || kind,
    sub: '',
    height: `${Math.round(b.height)} m`,
    floors:
      aloft || NO_FLOORS.has(b.kind)
        ? '없음'
        : `약 ${Math.max(1, Math.round(b.height / FLOOR_M))}층`,
    archetype: kind,
  };
}

export const cardOf = (s: CardSubject): CardInfo => ('site' in s ? siteCard(s) : buildingCard(s));
