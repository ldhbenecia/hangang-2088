import {
  AreaKind,
  BuildingKind,
  BuildingMaterial,
  PointKind,
  RoadFlag,
  RoadKind,
  RoofShape,
  Sidewalk,
} from '../../src/world/format/kinds';
import type { Tags } from './osm';

const HAN = /[\u2e80-\u2fdf\u3005-\u3007\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
const KANA = /[\u3040-\u30ff]/;
const foreign = (s: string) => HAN.test(s) || KANA.test(s);

export function cleanName(name: string | undefined, korean?: string): string {
  if (!name) return '';
  let text = name;
  if (foreign(text) && korean && !foreign(korean)) text = korean;
  if (foreign(text)) {
    text = text.replace(/[([（［][^)\]）］]*[)\]）］]/g, (group) => (foreign(group) ? '' : group));
  }
  text = text.replace(/\s+/g, ' ').trim();
  return foreign(text) || text.length > 60 ? '' : text;
}

export const nameOf = (tags: Tags): string => cleanName(tags.name, tags['name:ko']);
export const englishOf = (tags: Tags): string => cleanName(tags['name:en']);

const HANGUL = /[가-힣]/;
const KNOWN_AS: Record<string, string> = { 'Lotte World Tower': '롯데월드타워' }; // 한글 이름이 다른 윤곽에만 적혀 있다

// name이 영어뿐이면 한글 이름을 앞세우고 적혀 있던 이름은 영문 이름으로 넘긴다
export function buildingNames(tags: Tags): { name: string; en: string } {
  const [name, en] = [nameOf(tags), englishOf(tags)];
  if (!name || HANGUL.test(name)) return { name, en };
  const korean = KNOWN_AS[name] ?? cleanName(tags['name:ko']);
  return HANGUL.test(korean) && !korean.includes('㈜')
    ? { name: korean, en: en || name }
    : { name, en };
}

export function meters(value: string | undefined): number | undefined {
  const match = /^\s*(\d+(?:\.\d+)?)\s*(?:m|미터)?\s*$/.exec(value ?? '');
  return match?.[1] === undefined ? undefined : Number(match[1]);
}

const ROADS: Record<string, number> = {
  motorway: RoadKind.motorway,
  trunk: RoadKind.trunk,
  primary: RoadKind.primary,
  secondary: RoadKind.secondary,
  tertiary: RoadKind.tertiary,
  unclassified: RoadKind.unclassified,
  residential: RoadKind.residential,
  living_street: RoadKind.livingStreet,
  service: RoadKind.service,
  busway: RoadKind.busway,
  track: RoadKind.track,
  pedestrian: RoadKind.pedestrian,
  footway: RoadKind.footway,
  cycleway: RoadKind.cycleway,
  path: RoadKind.path,
  steps: RoadKind.steps,
};

const LANES: Record<number, [twoWay: number, oneWay: number]> = {
  [RoadKind.motorway]: [6, 3],
  [RoadKind.trunk]: [6, 3],
  [RoadKind.primary]: [6, 3],
  [RoadKind.secondary]: [4, 2],
  [RoadKind.tertiary]: [2, 2],
  [RoadKind.unclassified]: [2, 1],
  [RoadKind.residential]: [2, 1],
  [RoadKind.busway]: [2, 1],
};
const LANE_WIDTH: Record<number, number> = {
  [RoadKind.motorway]: 3.5,
  [RoadKind.trunk]: 3.3,
  [RoadKind.primary]: 3.2,
  [RoadKind.secondary]: 3.1,
  [RoadKind.busway]: 3.3,
};
const FIXED_WIDTH: Record<number, number> = {
  [RoadKind.livingStreet]: 5,
  [RoadKind.service]: 4,
  [RoadKind.track]: 3,
  [RoadKind.pedestrian]: 6,
  [RoadKind.footway]: 2.5,
  [RoadKind.cycleway]: 2.5,
  [RoadKind.path]: 1.5,
  [RoadKind.steps]: 2.5,
};
const SIDEWALKS: Record<string, number> = {
  no: Sidewalk.none,
  none: Sidewalk.none,
  left: Sidewalk.left,
  right: Sidewalk.right,
  both: Sidewalk.both,
  yes: Sidewalk.both,
  separate: Sidewalk.separate,
};

export interface RoadInfo {
  kind: number;
  flags: number;
  layer: number;
  lanes: number;
  width: number; // m
  speed: number;
  sidewalk: number;
  reversed: boolean;
}

export function layerOf(tags: Tags): number {
  const layer = Number.parseInt(tags.layer ?? '', 10);
  if (Number.isFinite(layer)) return Math.min(Math.max(layer, -9), 9);
  if (tags.bridge && !['no', 'boardwalk'].includes(tags.bridge)) return 1;
  return tags.tunnel && !['no', 'building_passage'].includes(tags.tunnel) ? -1 : 0;
}

export function classifyRoad(tags: Tags): RoadInfo | undefined {
  const highway = tags.highway ?? '';
  const link = highway.endsWith('_link');
  const kind = ROADS[link ? highway.slice(0, -5) : highway];
  if (kind === undefined || tags.indoor === 'yes') return undefined;
  const oneway =
    ['yes', '1', 'true', '-1'].includes(tags.oneway ?? '') ||
    (tags.oneway !== 'no' &&
      (kind === RoadKind.motorway || ['roundabout', 'circular'].includes(tags.junction ?? '')));
  const layer = layerOf(tags);
  let flags = 0;
  if (oneway) flags |= RoadFlag.oneway;
  if (tags.bridge && !['no', 'boardwalk'].includes(tags.bridge)) flags |= RoadFlag.bridge;
  if (tags.tunnel && !['no', 'building_passage'].includes(tags.tunnel)) flags |= RoadFlag.tunnel;
  if (link) flags |= RoadFlag.link;
  if (['roundabout', 'circular'].includes(tags.junction ?? '')) flags |= RoadFlag.roundabout;
  if (tags.footway === 'crossing' || tags.cycleway === 'crossing') flags |= RoadFlag.crossing;
  if (tags.area === 'yes') flags |= RoadFlag.area;
  const tagged = Number.parseInt(tags.lanes ?? '', 10);
  const guess = link ? 1 : (LANES[kind]?.[oneway ? 1 : 0] ?? 0);
  const lanes = LANES[kind] && tagged > 0 && tagged <= 16 ? tagged : guess;
  let width = FIXED_WIDTH[kind] ?? lanes * (LANE_WIDTH[kind] ?? 3) + (link ? 1.5 : 0);
  if (kind === RoadKind.residential && !tags.lanes) width = oneway ? 4.5 : 6;
  const measured = meters(tags.width);
  if (measured !== undefined && measured >= 1 && measured <= 60) {
    width = measured;
    flags |= RoadFlag.widthTagged;
  }
  const speed = Number.parseInt(tags.maxspeed ?? '', 10);
  return {
    kind,
    flags,
    layer,
    lanes,
    width,
    speed: speed > 0 && speed <= 120 ? speed : 0,
    sidewalk: SIDEWALKS[tags.sidewalk ?? tags['sidewalk:both'] ?? ''] ?? Sidewalk.unknown,
    reversed: tags.oneway === '-1',
  };
}

const BUILDINGS: Record<string, number> = {
  house: BuildingKind.house,
  detached: BuildingKind.house,
  terrace: BuildingKind.house,
  semidetached_house: BuildingKind.house,
  bungalow: BuildingKind.house,
  apartments: BuildingKind.apartments,
  dormitory: BuildingKind.apartments,
  office: BuildingKind.office,
  company: BuildingKind.office,
  commercial: BuildingKind.commercial,
  retail: BuildingKind.retail,
  kiosk: BuildingKind.shed,
  supermarket: BuildingKind.retail,
  hotel: BuildingKind.hotel,
  school: BuildingKind.school,
  university: BuildingKind.school,
  college: BuildingKind.school,
  kindergarten: BuildingKind.school,
  hospital: BuildingKind.hospital,
  public: BuildingKind.government,
  civic: BuildingKind.government,
  government: BuildingKind.government,
  fire_station: BuildingKind.government,
  church: BuildingKind.religious,
  cathedral: BuildingKind.religious,
  chapel: BuildingKind.religious,
  temple: BuildingKind.religious,
  shrine: BuildingKind.traditional,
  mosque: BuildingKind.religious,
  religious: BuildingKind.religious,
  gatehouse: BuildingKind.traditional,
  gate: BuildingKind.traditional,
  city_gate: BuildingKind.traditional,
  palace: BuildingKind.traditional,
  pavilion: BuildingKind.traditional,
  train_station: BuildingKind.station,
  station: BuildingKind.station,
  transportation: BuildingKind.station,
  industrial: BuildingKind.industrial,
  warehouse: BuildingKind.industrial,
  manufacture: BuildingKind.industrial,
  parking: BuildingKind.parking,
  garage: BuildingKind.parking,
  garages: BuildingKind.parking,
  stadium: BuildingKind.sports,
  sports_hall: BuildingKind.sports,
  sports_centre: BuildingKind.sports,
  shed: BuildingKind.shed,
  guardhouse: BuildingKind.shed,
  service: BuildingKind.shed,
  container: BuildingKind.shed,
  greenhouse: BuildingKind.shed,
  toilets: BuildingKind.shed,
  roof: BuildingKind.canopy,
  shelter: BuildingKind.canopy,
};

const BUILDING_NAMES: [RegExp, number][] = [
  [/아파트|맨션|빌라|연립|주택|오피스텔/, BuildingKind.apartments],
  [/호텔|호스텔|모텔|게스트하우스/, BuildingKind.hotel],
  [/학교|대학|유치원|어린이집/, BuildingKind.school],
  [/병원|의료원/, BuildingKind.hospital],
  [/교회|성당|사찰|법당/, BuildingKind.religious],
  [/주민센터|구청|시청|청사|경찰|소방|대사관|법원|우체국/, BuildingKind.government],
  [/박물관|미술관|극장|도서관|문화|아트센터/, BuildingKind.culture],
  [/빌딩|타워|센터|사옥/, BuildingKind.office],
  [/시장|상가|플라자|쇼핑|백화점|마트/, BuildingKind.retail],
];

const isMast = (tags: Tags): boolean =>
  ['tower', 'mast'].includes(tags.man_made ?? '') &&
  !tags.tourism && // 남산서울타워 같은 전망탑
  (tags['tower:type'] === 'communication' || tags['tower:construction'] === 'lattice');

// 태그와 이름만으로 정한다. 알 수 없으면 unknown이고, 둘레를 보는 추정은 heights.ts가 한다.
export function classifyBuilding(tags: Tags): number {
  if (isMast(tags)) return BuildingKind.mast;
  if (tags['building:part'] && !tags.building) return BuildingKind.unknown;
  const direct = BUILDINGS[tags.building ?? ''];
  if (direct !== undefined && direct !== BuildingKind.commercial) return direct;
  const { amenity = '', tourism = '', healthcare = '' } = tags;
  if (['museum', 'gallery'].includes(tourism)) return BuildingKind.culture;
  if (['theatre', 'cinema', 'library', 'arts_centre'].includes(amenity))
    return BuildingKind.culture;
  if (['hotel', 'motel', 'hostel', 'guest_house'].includes(tourism)) return BuildingKind.hotel;
  if (['school', 'university', 'college', 'kindergarten'].includes(amenity))
    return BuildingKind.school;
  if (amenity === 'hospital' || healthcare === 'hospital') return BuildingKind.hospital;
  if (amenity === 'place_of_worship') return BuildingKind.religious;
  if (['police', 'fire_station', 'townhall', 'courthouse', 'embassy'].includes(amenity)) {
    return BuildingKind.government;
  }
  if (tags.office === 'government' || tags.office === 'diplomatic') return BuildingKind.government;
  if (amenity === 'parking') return BuildingKind.parking;
  const name = nameOf(tags);
  for (const [pattern, kind] of BUILDING_NAMES) if (pattern.test(name)) return kind;
  if (tags.office) return BuildingKind.office;
  if (tags.shop || ['restaurant', 'cafe', 'bar', 'fast_food', 'marketplace'].includes(amenity)) {
    return BuildingKind.retail;
  }
  return direct ?? BuildingKind.unknown;
}

export const isCommonHousing = (tags: Tags): boolean => tags.building === 'residential';

const MATERIALS: Record<string, number> = {
  brick: BuildingMaterial.brick,
  concrete: BuildingMaterial.concrete,
  glass: BuildingMaterial.glass,
  mirror: BuildingMaterial.glass,
  stone: BuildingMaterial.stone,
  marble: BuildingMaterial.stone,
  granite: BuildingMaterial.stone,
  metal: BuildingMaterial.metal,
  steel: BuildingMaterial.metal,
  aluminium: BuildingMaterial.metal,
  wood: BuildingMaterial.wood,
  plaster: BuildingMaterial.plaster,
  cement_block: BuildingMaterial.concrete,
  tiles: BuildingMaterial.tile,
};
export const materialOf = (tags: Tags): number =>
  MATERIALS[tags['building:material'] ?? ''] ?? BuildingMaterial.unknown;

const ROOFS: Record<string, number> = {
  flat: RoofShape.flat,
  gabled: RoofShape.gabled,
  hipped: RoofShape.hipped,
  'half-hipped': RoofShape.hipped,
  'hipped-and-gabled': RoofShape.hipped, // 팔작지붕
  pyramidal: RoofShape.pyramidal,
  dome: RoofShape.dome,
  round: RoofShape.round,
  skillion: RoofShape.skillion,
};
export const roofOf = (tags: Tags): number => ROOFS[tags['roof:shape'] ?? ''] ?? RoofShape.unknown;

const COLOURS: Record<string, number> = {
  white: 0xf5f5f5,
  black: 0x202020,
  gray: 0x808080,
  grey: 0x808080,
  silver: 0xc0c0c0,
  red: 0xb03030,
  maroon: 0x7a2a2a,
  brown: 0x7a5236,
  beige: 0xe6dcc0,
  yellow: 0xd8c050,
  green: 0x4a7a4a,
  blue: 0x3a5a9a,
};
export function colourOf(tags: Tags): number {
  const text = (tags['building:colour'] ?? '').toLowerCase();
  const hex = /^#([0-9a-f]{6})$/.exec(text)?.[1] ?? /^#([0-9a-f]{3})$/.exec(text)?.[1];
  const rgb = hex
    ? Number.parseInt(hex.length === 3 ? hex.replace(/./g, '$&$&') : hex, 16)
    : COLOURS[text];
  if (rgb === undefined) return 0;
  const packed = ((rgb >> 8) & 0xf800) | ((rgb >> 5) & 0x07e0) | ((rgb >> 3) & 0x1f);
  return packed === 0 ? 1 : packed; // 0은 '없음'이다
}

const LANDUSE: Record<string, number> = {
  residential: AreaKind.residential,
  commercial: AreaKind.commercial,
  retail: AreaKind.commercial,
  industrial: AreaKind.industrial,
  military: AreaKind.military,
  railway: AreaKind.railway,
  construction: AreaKind.construction,
  brownfield: AreaKind.construction,
  greenfield: AreaKind.construction,
  farmland: AreaKind.farmland,
  farmyard: AreaKind.farmland,
  greenhouse_horticulture: AreaKind.farmland,
  orchard: AreaKind.farmland,
  cemetery: AreaKind.cemetery,
  forest: AreaKind.forest,
  grass: AreaKind.grass,
  meadow: AreaKind.grass,
  greenery: AreaKind.grass,
  recreation_ground: AreaKind.park,
  village_green: AreaKind.grass,
  flowerbed: AreaKind.garden,
  reservoir: AreaKind.water,
  basin: AreaKind.water,
};
const LEISURE: Record<string, number> = {
  park: AreaKind.park,
  garden: AreaKind.garden,
  pitch: AreaKind.pitch,
  track: AreaKind.pitch,
  playground: AreaKind.playground,
  swimming_pool: AreaKind.pool,
  golf_course: AreaKind.grass,
};
const NATURAL: Record<string, number> = {
  wood: AreaKind.forest,
  scrub: AreaKind.scrub,
  heath: AreaKind.scrub,
  shrubbery: AreaKind.scrub,
  grassland: AreaKind.grass,
  sand: AreaKind.sand,
  beach: AreaKind.sand,
  bare_rock: AreaKind.rock,
  rock: AreaKind.rock,
  water: AreaKind.water,
};

export function classifyArea(tags: Tags): number | undefined {
  if (tags.building || tags.indoor === 'yes') return undefined;
  if (tags.location === 'underground' || tags.covered === 'yes') return undefined;
  if (Number.parseInt(tags.layer ?? '0', 10) < 0 || tags.tunnel === 'yes') return undefined;
  if (tags.natural === 'water') {
    const river = ['river', 'canal', 'stream'].includes(tags.water ?? '');
    return river ? AreaKind.river : AreaKind.water;
  }
  if (tags.waterway === 'riverbank') return AreaKind.river;
  if (tags.amenity === 'fountain') return AreaKind.pool;
  if (tags.leisure && LEISURE[tags.leisure] !== undefined) {
    if (tags.leisure !== 'park' || !['castle', 'palace'].includes(tags.historic ?? '')) {
      return LEISURE[tags.leisure];
    }
  }
  if (['castle', 'palace', 'royal_palace'].includes(tags.historic ?? '')) return AreaKind.heritage;
  if (tags.amenity === 'parking' && !['underground', 'multi-storey'].includes(tags.parking ?? '')) {
    return AreaKind.parking;
  }
  if (
    ['school', 'university', 'college', 'hospital', 'kindergarten'].includes(tags.amenity ?? '')
  ) {
    return AreaKind.campus;
  }
  if ((tags.highway === 'pedestrian' || tags.highway === 'footway') && tags.area === 'yes') {
    return AreaKind.plaza;
  }
  if (tags.place === 'square') return AreaKind.plaza;
  return NATURAL[tags.natural ?? ''] ?? LANDUSE[tags.landuse ?? ''];
}

// 집이 없어도 빈 동네가 아닌 터: 섬, 공연장, 관광지, 유적, 관공서
export function isOwnGround(tags: Tags): boolean {
  if (tags.building || tags.indoor === 'yes') return false;
  if (['island', 'islet'].includes(tags.place ?? '')) return true;
  return [tags.amenity, tags.tourism, tags.historic, tags.healthcare].some(Boolean);
}

const AMENITY: Record<string, number> = {
  restaurant: PointKind.food,
  fast_food: PointKind.food,
  food_court: PointKind.food,
  cafe: PointKind.cafe,
  ice_cream: PointKind.cafe,
  bar: PointKind.bar,
  pub: PointKind.bar,
  nightclub: PointKind.bar,
  karaoke_box: PointKind.bar,
  bank: PointKind.bank,
  atm: PointKind.bank,
  bureau_de_change: PointKind.bank,
  pharmacy: PointKind.pharmacy,
  hospital: PointKind.medical,
  clinic: PointKind.medical,
  doctors: PointKind.medical,
  dentist: PointKind.medical,
  veterinary: PointKind.medical,
  theatre: PointKind.culture,
  cinema: PointKind.culture,
  library: PointKind.culture,
  arts_centre: PointKind.culture,
  school: PointKind.school,
  university: PointKind.school,
  kindergarten: PointKind.school,
  language_school: PointKind.school,
  townhall: PointKind.government,
  post_office: PointKind.government,
  courthouse: PointKind.government,
  fire_station: PointKind.government,
  place_of_worship: PointKind.religious,
  police: PointKind.police,
  fuel: PointKind.fuel,
  parking: PointKind.parking,
  toilets: PointKind.toilet,
  bench: PointKind.bench,
};
const SERVICE_SHOPS = ['hairdresser', 'beauty', 'laundry', 'dry_cleaning', 'massage', 'locksmith'];
const NAMELESS = new Set<number>([
  PointKind.tree,
  PointKind.signal,
  PointKind.crossing,
  PointKind.busStop,
  PointKind.subwayEntrance,
  PointKind.toilet,
  PointKind.bench,
  PointKind.lamp,
  PointKind.fuel,
  PointKind.parking,
  PointKind.convenience,
  PointKind.pharmacy,
]);

function pointKind(tags: Tags): number | undefined {
  if (tags.natural === 'tree') return PointKind.tree;
  if (tags.natural === 'peak') return PointKind.peak;
  if (tags.railway === 'subway_entrance') return PointKind.subwayEntrance;
  if (tags.railway === 'station') return PointKind.station;
  if (tags.highway === 'traffic_signals' || tags.crossing === 'traffic_signals') {
    return tags.highway === 'crossing' ? PointKind.crossing : PointKind.signal;
  }
  if (tags.highway === 'crossing') return PointKind.crossing;
  if (tags.highway === 'bus_stop') return PointKind.busStop;
  if (tags.highway === 'street_lamp') return PointKind.lamp;
  if (['quarter', 'neighbourhood', 'suburb'].includes(tags.place ?? '')) return PointKind.place;
  if (tags.shop) {
    if (tags.shop === 'convenience') return PointKind.convenience;
    if (['coffee', 'bakery', 'pastry', 'confectionery'].includes(tags.shop)) return PointKind.cafe;
    return SERVICE_SHOPS.includes(tags.shop) ? PointKind.service : PointKind.shop;
  }
  const amenity = AMENITY[tags.amenity ?? ''];
  if (amenity !== undefined) return amenity;
  if (['hotel', 'motel', 'hostel', 'guest_house'].includes(tags.tourism ?? ''))
    return PointKind.hotel;
  if (['museum', 'gallery'].includes(tags.tourism ?? '')) return PointKind.culture;
  if (['monument', 'memorial', 'statue'].includes(tags.historic ?? '')) return PointKind.monument;
  if (tags.tourism === 'artwork') return PointKind.monument;
  if (tags.office === 'government' || tags.office === 'diplomatic') return PointKind.government;
  if (tags.office) return PointKind.office;
  return tags.healthcare || tags.craft ? PointKind.service : undefined;
}

export function classifyPoint(tags: Tags): number | undefined {
  const kind = pointKind(tags);
  if (kind === undefined || (!NAMELESS.has(kind) && !nameOf(tags))) return undefined;
  return kind;
}

export const isShopfront = (kind: number): boolean =>
  (kind >= PointKind.shop && kind <= PointKind.medical) || kind === PointKind.service;

// '1;2'나 '3-4'는 첫 층을 쓴다. OSM의 0층이 한국의 1층이다.
export function levelOf(tags: Tags): number {
  const level = Number.parseInt(tags.level ?? '', 10);
  if (Number.isFinite(level)) return Math.min(Math.max(level, -9), 120);
  const floor = Number.parseInt(tags['addr:floor'] ?? '', 10);
  return Number.isFinite(floor) ? Math.min(Math.max(floor > 0 ? floor - 1 : floor, -9), 120) : 0;
}

const USEFUL = [
  'highway',
  'building',
  'building:part',
  'landuse',
  'leisure',
  'natural',
  'waterway',
  'railway',
  'amenity',
  'shop',
  'tourism',
  'historic',
  'office',
  'craft',
  'healthcare',
  'barrier',
  'place',
];
export const usefulTags = (tags: Tags): boolean => USEFUL.some((key) => tags[key] !== undefined);
