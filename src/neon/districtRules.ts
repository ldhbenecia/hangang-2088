import type { Rng } from '../core/random';
import {
  baseKindOf,
  isUnbuilt,
  type BaseKind,
  type BuildingSpec,
  type DistrictKind,
} from '../city/layout';
import { baseArchetype, type BaseArchetype } from '../buildings/params';

export interface DistrictSigns {
  zone: [number, number]; // 부팅 때 구역별 점등 지연 범위
  street: boolean;
  shops: boolean; // 오피스 슬래브에도 상가처럼 저층 간판
  tubes: boolean;
  tubeScale?: number; // 튜브를 다는 건물 비율(없으면 1)
  vtext: boolean;
  holos: boolean;
  shopScale: number; // 1 = v2 밀도
  bladeScale?: number;
  vtextMinH?: number; // 세로 간판: 최소 높이, 대상 건물 높이 하한, 건물당 개수
  vtextFromH?: number;
  vtextCount?: number;
  media?: boolean; // 테헤란로 미디어 스크린
  banners?: boolean;
  alleyBlades?: boolean; // 홍대 골목 블레이드
  paint?: boolean; // 성수 창고 벽 페인트 글씨
  campus?: boolean; // 마곡 연구소 크라운
  sheets?: number; // 상가 2~4층 유리창 시트 글자와 가게 앞 입간판(값은 층마다 붙을 확률 배수)
  rows?: number; // 상권: 층 띠마다 간판이 줄짓고 모서리 돌출 간판이 층층이, 층별 안내판(값은 층마다 붙을 확률 배수)
}

const MIDTOWN: DistrictSigns = {
  zone: [0.3, 0.45],
  street: true,
  shops: false,
  tubes: true,
  vtext: true,
  holos: true,
  shopScale: 1,
};

const SANGGA: DistrictSigns = {
  zone: [0.4, 0.62],
  street: true,
  shops: true,
  tubes: false,
  vtext: true,
  holos: false,
  shopScale: 1,
};

const DARK: DistrictSigns = {
  zone: [0.62, 0.8],
  street: false,
  shops: false,
  tubes: false,
  vtext: false,
  holos: false,
  shopScale: 0,
};

// 키는 v2 base kind, 미건설 구역(궁궐, 공원)은 DARK
const DISTRICT_SIGNS: Readonly<Record<Exclude<BaseKind, 'palace' | 'park'>, DistrictSigns>> = {
  riverside: {
    zone: [0, 0.12],
    street: true,
    shops: false,
    tubes: false,
    vtext: true,
    holos: false,
    shopScale: 1,
  },
  core: { ...MIDTOWN, zone: [0.12, 0.35] },
  midtown: MIDTOWN,
  sangga: SANGGA,
  industrial: {
    zone: [0.5, 0.65],
    street: true,
    shops: false,
    tubes: false,
    vtext: true,
    holos: false,
    shopScale: 1,
  },
  hillside: DARK,
  apartment: {
    zone: [0.8, 0.95],
    street: true,
    shops: false,
    tubes: false,
    vtext: false,
    holos: false,
    shopScale: 1,
  },
};

// base kind가 같아도 분위기가 다른 구역(SEOUL.md 4.4)
const KIND_OVERRIDES: ReadonlyMap<string, Partial<DistrictSigns>> = new Map([
  ['oldtown', { shopScale: 0.3, vtext: false }],
  [
    'nightlife',
    {
      shopScale: 1.3,
      tubes: true,
      holos: true,
      vtextMinH: 8,
      vtextFromH: 9,
      vtextCount: 2,
      banners: true,
      alleyBlades: true,
    },
  ],
  ['brick', { shopScale: 0.68, bladeScale: 0.15, paint: true }],
  ['corridor', { media: true }],
]);

// 구역 분할(#207)로 생긴 주거·저층 위주 구역: 같은 kind의 도심보다 어둡게(ART_DIRECTION "어둠이 기본")
const QUIET_SANGGA: Partial<DistrictSigns> = { shopScale: 0.65, bladeScale: 0.5 };
const ZONE_OVERRIDES: ReadonlyMap<string, Partial<DistrictSigns>> = new Map([
  ['guro', { tubes: false, vtext: false, holos: false, shopScale: 0.15 }], // 서버 블록의 빛은 buildings의 상태등 띠
  ['hongdae', { rows: 1, sheets: 1 }],
  ['jongno', { rows: 0.3, sheets: 0.3 }], // 종로 대로변 상가, 한옥과 업무 빌딩은 그대로
  ['gangnam', { rows: 1, shops: true, sheets: 1 }], // 강남역 뒷길
  ['magok', { tubeScale: 0.25, vtext: false, holos: false, campus: true }],
  ['dongjak', { shopScale: 1.1, vtextFromH: 12, sheets: 1 }], // 노량진 고시촌: 학원·고시원 간판이 촘촘하다
  ['yeongdeungpo', { shopScale: 0.35, vtext: false }], // 문 닫은 철공소 거리
  [
    'gwanak',
    { street: true, shops: true, shopScale: 0.8, vtext: true, vtextMinH: 6, vtextFromH: 12 },
  ], // 캡슐 더미 사이 좁은 골목의 촘촘한 간판
  ['seodaemun', { ...QUIET_SANGGA, sheets: 1 }], // 신촌 학원가
  ['seongbuk', QUIET_SANGGA],
  ['dongdaemun-gu', QUIET_SANGGA],
]);

const signsByDistrict = new Map<string, DistrictSigns>();

export function districtSigns(district: DistrictKind, zoneId = ''): DistrictSigns {
  const key = `${district}|${zoneId}`;
  let rules = signsByDistrict.get(key);
  if (!rules) signsByDistrict.set(key, (rules = resolveDistrictSigns(district, zoneId)));
  return rules;
}

function resolveDistrictSigns(district: DistrictKind, zoneId: string): DistrictSigns {
  if (isUnbuilt(district)) return DARK;
  const zone = ZONE_OVERRIDES.get(zoneId);
  if (zone) return { ...resolveDistrictSigns(district, ''), ...zone };
  const base = baseKindOf(district);
  // 표에 없는 구역은 midtown(꺼지지 않게)
  const rules =
    base !== undefined && Object.hasOwn(DISTRICT_SIGNS, base)
      ? DISTRICT_SIGNS[base as keyof typeof DISTRICT_SIGNS]
      : MIDTOWN;
  const over = KIND_OVERRIDES.get(district);
  return over ? { ...rules, ...over } : rules;
}

export function zoneDelay(district: DistrictKind, rng: Rng): number {
  const [a, b] = districtSigns(district).zone;
  return rng.range(a, b);
}

// 간판 규칙은 v2 형태만 알아서 새 형태는 가장 가까운 형태로 본다
const SIGN_FORM: ReadonlyMap<string, BaseArchetype> = new Map<string, BaseArchetype>([
  ['taperTower', 'setbackTower'],
  ['mediaSlab', 'officeSlab'],
  ['lowOffice', 'officeSlab'],
  ['hanokRow', 'sangga'],
  ['palaceHall', 'pavilion'],
  ['brickWarehouse', 'sangga'],
  ['showroomBox', 'sangga'],
]);

export function signForm(b: BuildingSpec): BaseArchetype {
  const base = baseArchetype(b);
  return SIGN_FORM.get(base) ?? base;
}

export const TOWERS: ReadonlySet<BaseArchetype> = new Set([
  'setbackTower',
  'bracedTower',
  'cantileverTower',
  'twinTower',
]);
