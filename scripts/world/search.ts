import {
  AreaKind,
  BuildingFlag,
  BuildingKind,
  PointKind,
  RoadFlag,
  RoadKind,
  TILE_SIZE,
  UNIT,
  groundAt,
  project,
} from '../../src/world/format';
import type { WorldPlaces, WorldSubway, WorldTile } from '../../src/world/format';
import { SEARCH_KINDS } from '../../src/world/format/search';
import type { SearchKind, WorldSearch } from '../../src/world/format/search';
import type { OsmData, Tags } from './osm';
import { englishOf, nameOf } from './tags';

export interface Spot {
  kind: SearchKind;
  name: string;
  en: string;
  box: [x0: number, z0: number, x1: number, z1: number];
  at: [x: number, y: number, z: number]; // 이름표를 세울 자리
  size: number;
}

const APART = 250; // m. 같은 이름이 이보다 떨어져 있으면 다른 곳이다
const RADIUS: Partial<Record<SearchKind, number>> = { district: 2500, dong: 500, station: 120 };
const GENERIC =
  /^(본관|별관|신관|구관|동관|서관|남관|북관|강당|체육관|기숙사|화장실|쉼터|정자|경비실|관리사무소|관리동|상가|상가동|근린공원|주차장|놀이터|어린이놀이터|식당|창고|경로당|교회|성당|학교|병원|아파트|빌라|주택|공원|공영주차장|주민센터|유치원|어린이집)$/;
const UNIT_NAME =
  /^(제?\s*[\dA-Za-z가나다라마바사아자차카타파하]?[\d\s\-~,.]*)(동|관|호|호관|차|단지|층|블럭|블록)?$/; // '102동', 'B', '9-20', '가동'
const BUILDING_NUMBER = /(\s*(제?\s*\d+|[A-Za-z])|\s+[가나다라마바사아자차카타파하])\s*동$/; // '이든하우스 B동'. '신사동'은 남긴다
const DISPLAYED_AREAS: Record<number, SearchKind> = {
  [AreaKind.residential]: 'complex',
  [AreaKind.campus]: 'campus',
  [AreaKind.heritage]: 'palace',
  [AreaKind.park]: 'park',
  [AreaKind.garden]: 'park',
  [AreaKind.forest]: 'park',
  [AreaKind.plaza]: 'park',
  [AreaKind.river]: 'river',
  [AreaKind.water]: 'river',
};
// 이름난 건물로 앞에 올릴 것. 다른 이름은 en에 붙이고, 지도의 높이가 틀린 것은 여기의 값(m)을 쓴다
const FAMOUS: ReadonlyMap<string, { alias?: string; height?: number }> = new Map([
  ['롯데월드타워', {}],
  ['63빌딩', {}],
  ['동대문디자인플라자', { alias: 'DDP' }],
  ['국회의사당', {}],
  ['흥인지문', { alias: 'Dongdaemun Gate' }],
  ['코엑스', { alias: 'COEX' }],
  ['서울월드컵경기장', {}],
  ['세빛섬', {}],
  ['전쟁기념관', { alias: 'War Memorial of Korea' }],
  ['남산서울타워', { alias: 'N Seoul Tower', height: 236 }],
]);
const POINTS: Record<number, SearchKind> = {
  [PointKind.signal]: 'junction',
  [PointKind.place]: 'dong',
  [PointKind.peak]: 'mountain',
};
// 이보다 작은 것은 뺀다: 어린이공원, 한두 동짜리 빌라, 2층 이하의 집
const SMALLEST: Partial<Record<SearchKind, number>> = {
  road: 200,
  river: 150,
  park: 90,
  complex: 45,
};
const HOMES: ReadonlySet<number> = new Set([
  BuildingKind.house,
  BuildingKind.shed,
  BuildingKind.canopy,
]);
const ANNEX =
  /(어린이집|유치원|급식실|식당|기숙사|강의동|연구동|실험동|경로당|관리동|관리사무소|창고|주차장|화장실|초소|교육관|선교관|쉼터|별관|부속동)$/;
const ROAD_NAME = /[가-힣\d]+(로|길)$/;

// 동 번호와 흔한 말을 뗀 이름. 찾을 만한 이름이 아니면 ''
export function searchName(name: string): string {
  const text = name.replace(BUILDING_NUMBER, '').trim();
  return text.length < 2 || UNIT_NAME.test(text) || GENERIC.test(text) ? '' : text;
}

const gap = (a: Spot['box'], b: Spot['box']): number =>
  Math.hypot(Math.max(a[0] - b[2], b[0] - a[2], 0), Math.max(a[1] - b[3], b[1] - a[3], 0));

// 타일에 잘린 면, 단지의 여러 동, 끊어 그린 길을 이름 하나로 잇는다
export function mergeSpots(spots: readonly Spot[]): Spot[] {
  const named = new Map<string, Spot[]>();
  for (const spot of spots) {
    const key = `${spot.kind}|${spot.name}`;
    const list = named.get(key) ?? [];
    let own: Spot = { ...spot, box: [...spot.box] };
    for (let i = 0; i < list.length;) {
      const other = list[i];
      if (!other || gap(own.box, other.box) > APART) {
        i++;
        continue;
      }
      const [big, small] = other.size >= own.size ? [other, own] : [own, other];
      const [a, b] = [big.box, small.box];
      own = {
        ...big,
        en: big.en || small.en,
        box: [
          Math.min(a[0], b[0]),
          Math.min(a[1], b[1]),
          Math.max(a[2], b[2]),
          Math.max(a[3], b[3]),
        ],
      };
      list.splice(i, 1);
      i = 0; // 커진 자리가 앞의 것과 닿을 수 있다
    }
    list.push(own);
    named.set(key, list);
  }
  return [...named.values()].flat();
}

function spotsOf(tile: WorldTile, landmarks: ReadonlySet<number>): Spot[] {
  const [ox, oz] = [tile.tx * TILE_SIZE, tile.tz * TILE_SIZE];
  const clampTile = (v: number) => Math.min(Math.max(v, 0), TILE_SIZE);
  const text = (id: number | undefined) => tile.strings[id ?? 0] ?? '';
  const out: Spot[] = [];
  const add = (
    kind: SearchKind,
    name: string,
    en: string,
    xs: readonly number[],
    zs: readonly number[],
    size?: number,
    height?: number,
  ) => {
    const box: Spot['box'] = [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)];
    const [x, z] = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
    const y = height ?? groundAt(tile.ground, clampTile(x), clampTile(z));
    out.push({
      kind,
      name,
      en,
      box: [box[0] + ox, box[1] + oz, box[2] + ox, box[3] + oz],
      at: [x + ox, y, z + oz],
      size: size ?? Math.hypot(box[2] - box[0], box[3] - box[1]) / 2,
    });
  };
  const span = (column: Int16Array, from = 0, to = 0) =>
    Array.from(column.subarray(from, to), (v) => v * UNIT);

  const { buildings: b, areas: a, points: p, roads: r } = tile;
  for (let i = 0; i < b.count; i++) {
    const name = searchName(text(b.name[i]));
    const famous = FAMOUS.get(name);
    const own = landmarks.has(b.id[i] ?? 0) || famous !== undefined;
    const [en, alias] = [text(b.nameEn[i]), famous?.alias ?? ''];
    if (!name || (b.flags[i] ?? 0) & BuildingFlag.part) continue;
    const ring = b.rings[i] ?? 0;
    const [from, to] = [tile.buildingRings.vertices[ring], tile.buildingRings.vertices[ring + 1]];
    const home = b.kind[i] === BuildingKind.apartments;
    if (!own && (HOMES.has(b.kind[i] ?? 0) || ANNEX.test(name))) continue;
    add(
      own ? 'landmark' : home ? 'complex' : 'building',
      name,
      alias && !en.includes(alias) ? `${en} ${alias}`.trim() : en,
      span(tile.buildingVertices.x, from, to),
      span(tile.buildingVertices.z, from, to),
      home && !own ? undefined : (famous?.height ?? (b.height[i] ?? 0) / 10),
    );
  }
  for (let i = 0; i < a.count; i++) {
    const kind = DISPLAYED_AREAS[a.kind[i] ?? 0];
    const name = searchName(text(a.name[i]));
    if (!kind || !name) continue;
    const ring = a.rings[i] ?? 0;
    const [from, to] = [tile.areaRings.vertices[ring], tile.areaRings.vertices[ring + 1]];
    add(kind, name, '', span(tile.areaVertices.x, from, to), span(tile.areaVertices.z, from, to));
  }
  for (let i = 0; i < p.count; i++) {
    const kind = POINTS[p.kind[i] ?? 0];
    const raw = text(p.name[i]);
    const name = kind === 'dong' ? raw : searchName(raw);
    if (!kind || !name) continue;
    const [x, z] = [(p.x[i] ?? 0) * UNIT, (p.z[i] ?? 0) * UNIT];
    add(kind, name, text(p.nameEn[i]), [x], [z], kind === 'mountain' ? 400 : RADIUS[kind] ?? 60); // prettier-ignore
  }
  for (let i = 0; i < r.count; i++) {
    const name = text(r.name[i]);
    const road = r.kind[i] ?? 0;
    const flags = r.flags[i] ?? 0;
    if (!name || road > RoadKind.tertiary || flags & (RoadFlag.link | RoadFlag.tunnel)) continue;
    if (!ROAD_NAME.test(name)) continue;
    const [from = 0, to = 0] = [r.vertices[i], r.vertices[i + 1]];
    const y = (tile.roadVertices.y[(from + to) >> 1] ?? 0) * UNIT;
    const [xs, zs] = [span(tile.roadVertices.x, from, to), span(tile.roadVertices.z, from, to)];
    add('road', name, text(r.nameEn[i]), xs, zs, undefined, y);
  }
  return out;
}

export interface Bridge {
  name: string;
  nameEn: string;
  x: number;
  z: number;
  size: number;
}

// 길에는 다리 이름이 없어(길 이름이 적힌다) 다리 윤곽을 따로 읽는다
export const isBridge = (tags: Tags): boolean => tags.man_made === 'bridge' && nameOf(tags) !== '';

export function bridgesOf(osm: OsmData): Bridge[] {
  const ways = [...osm.ways.values()].filter((way) => isBridge(way.tags));
  const relations = [...osm.relations.values()].map(({ tags, members }) => ({
    tags,
    nodes: members.flatMap((m) => osm.ways.get(m.ref)?.nodes ?? []),
  }));
  return [...ways, ...relations].flatMap(({ tags, nodes }) => {
    const points = nodes.flatMap((id) => {
      const node = osm.nodes.get(id);
      return node ? [project(node.lat, node.lon)] : [];
    });
    if (!points.length) return [];
    const [xs, zs] = [points.map((p) => p.x), points.map((p) => p.z)];
    const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
    const size = Math.hypot(x1 - x0, z1 - z0) / 2;
    const at = { x: (x0 + x1) / 2, z: (z0 + z1) / 2 };
    return [{ name: nameOf(tags), nameEn: englishOf(tags), ...at, size }];
  });
}

// 가까운 다리 구간의 상판 높이. 없으면 땅 높이를 쓴다
function deckHeights(tiles: readonly WorldTile[]): (x: number, z: number) => number | undefined {
  const cells = new Map<string, number>();
  const key = (x: number, z: number) => `${Math.floor(x / 64)},${Math.floor(z / 64)}`;
  for (const { tx, tz, roads, roadVertices: v } of tiles) {
    for (let i = 0; i < roads.count; i++) {
      if (!((roads.flags[i] ?? 0) & RoadFlag.bridge)) continue;
      for (let k = roads.vertices[i] ?? 0; k < (roads.vertices[i + 1] ?? 0); k++) {
        const at = key(
          tx * TILE_SIZE + (v.x[k] ?? 0) * UNIT,
          tz * TILE_SIZE + (v.z[k] ?? 0) * UNIT,
        );
        cells.set(at, Math.max(cells.get(at) ?? -Infinity, (v.y[k] ?? 0) * UNIT));
      }
    }
  }
  return (x, z) => {
    let best: number | undefined;
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        const y = cells.get(key(x + dx * 64, z + dz * 64));
        if (y !== undefined && y > (best ?? -Infinity)) best = y;
      }
    }
    return best;
  };
}

export function bakeSearch(
  tiles: readonly WorldTile[],
  places: WorldPlaces,
  subway: WorldSubway,
  bridges: readonly Bridge[],
  landmarks: ReadonlySet<number>,
): WorldSearch {
  const grounds = new Map(tiles.map((t) => [`${t.tx},${t.tz}`, t]));
  const heightAt = (x: number, z: number): number | undefined => {
    const [tx, tz] = [Math.floor(x / TILE_SIZE), Math.floor(z / TILE_SIZE)];
    const tile = grounds.get(`${tx},${tz}`);
    return tile && groundAt(tile.ground, x - tx * TILE_SIZE, z - tz * TILE_SIZE);
  };
  const deckAt = deckHeights(tiles);
  const label = (kind: SearchKind, p: { name: string; nameEn?: string; x: number; z: number }) => {
    const y = heightAt(p.x, p.z);
    if (y === undefined) return [];
    const spot: Spot = {
      kind,
      name: p.name,
      en: p.nameEn ?? '',
      box: [p.x, p.z, p.x, p.z],
      at: [p.x, y, p.z],
      size: RADIUS[kind] ?? 60,
    };
    return [spot];
  };
  const spots = mergeSpots([
    ...places.districts.flatMap((p) => label('district', p)),
    ...places.dongs.flatMap((p) => label('dong', p)),
    ...subway.stations.flatMap((s) =>
      label('station', { ...s, name: s.name.endsWith('역') ? s.name : `${s.name}역` }),
    ),
    ...bridges.flatMap((b): Spot[] => {
      const y = deckAt(b.x, b.z) ?? heightAt(b.x, b.z);
      if (y === undefined) return [];
      const [x0, x1, z0, z1] = [b.x - b.size, b.x + b.size, b.z - b.size, b.z + b.size];
      const { name, nameEn, x, z, size } = b;
      return [{ kind: 'bridge', name, en: nameEn, box: [x0, z0, x1, z1], at: [x, y, z], size }];
    }),
    ...tiles.flatMap((t) => spotsOf(t, landmarks)),
  ]);
  // 잘린 조각을 이은 뒤에는 가장 큰 조각의 자리에 선다. 반지름은 이은 넓이로 다시 잰다
  const sized = spots.map((s) => {
    const spread = Math.hypot(s.box[2] - s.box[0], s.box[3] - s.box[1]) / 2;
    return ['building', 'landmark', 'bridge'].includes(s.kind)
      ? s
      : { ...s, size: Math.max(s.size, spread) };
  });
  const kept = sized.filter((s) => s.size >= (SMALLEST[s.kind] ?? 0));
  const order = (s: Spot) => SEARCH_KINDS.indexOf(s.kind);
  kept.sort(
    (a, b) => order(a) - order(b) || b.size - a.size || (a.name < b.name ? -1 : 1) || a.at[0] - b.at[0],
  ); // prettier-ignore
  const round = (axis: 0 | 1 | 2) => kept.map((s) => Math.round(s.at[axis]));
  return {
    kinds: SEARCH_KINDS,
    names: kept.map((s) => s.name),
    en: kept.map((s) => s.en),
    kind: kept.map(order),
    x: round(0),
    y: round(1),
    z: round(2),
    size: kept.map((s) => Math.round(s.size)),
  };
}
