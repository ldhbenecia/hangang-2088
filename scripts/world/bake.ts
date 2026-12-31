import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { TileBuilder } from '../../src/world/format/builder';
import { packTile } from '../../src/world/format/codec';
import {
  AreaKind,
  BuildingFlag,
  BuildingKind,
  HeightSource,
  LineKind,
  NodeFlag,
  PointKind,
  RoadFlag,
  RoadKind,
} from '../../src/world/format/kinds';
import {
  GROUND_SAMPLES,
  GROUND_STEP,
  ORIGIN,
  TILE_SIZE,
  UNIT,
  project,
} from '../../src/world/format/projection';
import { packWide } from '../../src/world/format/wide';
import { FORMAT_VERSION, WIDE_FILE, tilePath } from '../../src/world/format/tile';
import type { WorldIndex, WorldTile } from '../../src/world/format/tile';
import { TILE_UNITS, homeTile, orient, ringArea, splitArea, splitLine } from './clip';
import type { Point2, Point3 } from './clip';
import { Grid, bareEarth, fillVoids } from './dem';
import type { Sampler } from './dem';
import { buildingHeight, likeness } from './heights';
import { infill } from './infill';
import { hiddenOf, isPodium, isTiledRoof, nestingOf } from './nested';
import { solveHeights } from './network';
import type { NetworkWay, Place } from './network';
import type { OsmData, Tags } from './osm';
import {
  SpatialGrid,
  assembleRings,
  cleanRing,
  inPolygon,
  ringDistance,
  scanPolygon,
  segmentDistance,
} from './polygon';
import {
  classifyArea,
  buildingNames,
  classifyBuilding,
  classifyPoint,
  classifyRoad,
  colourOf,
  englishOf,
  isCommonHousing,
  isOwnGround,
  isShopfront,
  layerOf,
  levelOf,
  materialOf,
  meters,
  nameOf,
  roofOf,
} from './tags';
import type { RoadInfo } from './tags';
import { bakeWide } from './wide';

export interface TileRange {
  x0: number;
  z0: number;
  x1: number; // 끝은 넣지 않는다
  z1: number;
  keep?: (tx: number, tz: number) => boolean;
}

type Polygon = Point2[][]; // UNIT 정수
interface Building {
  id: number;
  relation: boolean;
  part: boolean;
  hasParts: boolean;
  tags: Tags;
  rings: Polygon;
  area: number; // m²
  cx: number; // UNIT
  cz: number;
  kind: number;
  height: number;
  levels: number;
  source: number;
  heritage: boolean;
  synthetic?: boolean;
  parent?: Building;
  tile: { tx: number; tz: number };
  index: number;
}
interface Area {
  id: number;
  kind: number;
  name: string;
  rings: Polygon;
}

const TERRAIN_CREDIT =
  'Terrain Tiles: Mapzen; SRTM and GMTED2010 courtesy of the U.S. Geological Survey; ETOPO1 U.S. National Oceanic and Atmospheric Administration';
const GRID_MARGIN = 24; // 칸
const DEEP_WATER = 12; // m. 물가에서 이만큼 들어온 땅만 물 밑으로 내린다
const MAX_STRAIGHT = 16; // m. 지형을 따라가도록 긴 직선을 나누는 길이
const POINT_REACH = 8; // m. 이만큼 떨어진 가게는 그 건물에 붙인다

// 이름난 곳인데 건물에 이름이 없다. 번호 앞의 w는 way, r은 relation
const LANDMARK_TAGS: ReadonlyMap<string, Tags> = new Map<string, Tags>([
  ['r2241251', { building: 'stadium', name: '서울월드컵경기장', 'building:levels': '6' }],
  ['w414267182', { name: '세빛섬', tourism: 'museum', 'building:levels': '3' }],
  ['w320797228', { building: 'no' }], // 세빛섬의 나머지 두 섬. 랜드마크 형태가 섬 셋을 한꺼번에 그린다
  ['w320797229', { building: 'no' }],
  ['r2241252', { building: 'no' }], // 월드컵경기장 안쪽에 겹쳐 그린 윤곽
  ['w229891120', { name: '전쟁기념관' }],
  ['w229995726', { height: '8' }], // 전쟁기념관의 낮은 회랑 둘. 잰 값이 아니라 어림값이다
  ['w229995728', { height: '8' }],
]);

const units = (m: number): number => Math.round(m / UNIT);
const COVER_CELL = 40; // m
const OWN_GROUND_MAX = 1e6; // m². 여의도처럼 큰 섬에는 동네가 있다
const HOUSE_REACH = 200; // m
const ALLEY_CELL = 64; // m
const ALLEY_DENSITY = 0.012; // m/m². 둘레 192 m에 주거 도로가 440 m쯤
const HOUSES_NEARBY = 3;
const PODIUM = 12; // m
const ALIKE_REACH = 250; // m
const EMPTY_COVERAGE = 0.05; // 둘레 120 m의 건폐율이 이보다 낮으면 집이 안 찍힌 곳으로 본다
const LIVED_IN = new Set<number>([AreaKind.residential, AreaKind.commercial]);
const HOUSE_LIKE = new Set<number>([
  BuildingKind.house,
  BuildingKind.apartments,
  BuildingKind.retail,
]);
const major = new Set<number>([RoadKind.trunk, RoadKind.primary, RoadKind.secondary]);
const waters = new Set<number>([AreaKind.water, AreaKind.river, AreaKind.pool]);

function bounds(ring: readonly Point2[]): [number, number, number, number] {
  let [x0, z0, x1, z1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, z] of ring) {
    x0 = Math.min(x0, x);
    z0 = Math.min(z0, z);
    x1 = Math.max(x1, x);
    z1 = Math.max(z1, z);
  }
  return [x0, z0, x1, z1];
}

function centre(ring: readonly Point2[]): Point2 {
  const [x0, z0, x1, z1] = bounds(ring);
  return [(x0 + x1) / 2, (z0 + z1) / 2];
}

export interface BakeReport {
  tiles: number;
  bytes: number;
  largest: { path: string; bytes: number };
  counts: Record<string, number>;
  heights: Record<'tagged' | 'levels' | 'estimated', number>;
  carRoads: number;
  namedCarRoads: number;
  flaws: Record<string, string[]>;
  synthetic: number;
  districts: Record<string, DistrictReport>;
}

// 칸은 한 변 64 m다. 골목이 지나고 녹지, 학교 같은 터가 아닌 칸만 센다.
export interface DistrictReport {
  buildings: number;
  synthetic: number;
  cells: number;
  emptyCells: number;
}

export function bake(
  osm: OsmData,
  dem: Sampler,
  range: TileRange,
  outDir: string,
  source: string,
  districtOf: (x: number, z: number) => string = () => '',
  wideFile?: string,
): BakeReport {
  const flaws: Record<string, string[]> = {};
  const flaw = (type: string, detail: string) => (flaws[type] ??= []).push(detail);

  let since = performance.now();
  const mark = (stage: string) => {
    const now = performance.now();
    console.error(`${stage}: ${((now - since) / 1000).toFixed(1)} s`);
    since = now;
  };

  const placed = new Map<number, Point2>();
  const place = (id: number): Point2 | undefined => {
    let p = placed.get(id);
    if (!p) {
      const node = osm.nodes.get(id);
      if (!node) return undefined;
      const { x, z } = project(node.lat, node.lon);
      placed.set(id, (p = [units(x), units(z)]));
    }
    return p;
  };
  const trace = (ids: readonly number[]): Point2[] =>
    ids.map(place).filter((p): p is Point2 => p !== undefined);

  const polygons = (
    relation: { members: { type: string; ref: number; role: string }[] },
    id: number,
  ) => {
    const ways = (inner: boolean) =>
      relation.members
        .filter((m) => m.type === 'way' && (m.role === 'inner') === inner)
        .map((m) => osm.ways.get(m.ref)?.nodes ?? []);
    const outer = assembleRings(ways(false));
    const inner = assembleRings(ways(true));
    if (outer.open) flaw('닫히지 않은 다각형', `relation ${id}`);
    const holes = inner.rings.map(trace);
    return outer.rings.map((ids): Polygon => {
      const ring = trace(ids);
      const mine = holes.filter((hole) => {
        const [first] = hole;
        return first && inPolygon([ring], first[0], first[1]);
      });
      return [ring, ...mine];
    });
  };

  // --- 면과 건물 모으기
  const grounds = new SpatialGrid<Polygon>(units(128)); // 지어낸 건물을 세우지 않는 터
  const addGround = (rings: Polygon) => {
    if (!rings[0] || Math.abs(ringArea(rings[0])) * UNIT ** 2 > OWN_GROUND_MAX) return;
    grounds.add(rings, ...bounds(rings[0]));
  };
  const areas: Area[] = [];
  let buildings: Building[] = [];
  const absorbed = new Set<number>();
  const heritageTags = (tags: Tags) =>
    Boolean(tags.heritage) ||
    [
      'castle',
      'palace',
      'city_gate',
      'citywalls',
      'building',
      'monument',
      'heritage_building',
      'shrine',
      'gate',
      'fort',
    ].includes(tags.historic ?? '');
  const addBuilding = (id: number, relation: boolean, tags: Tags, shape: Polygon) => {
    const rings = orient(
      shape.map((ring) => cleanRing(ring, 3)).filter((ring) => ring.length >= 3),
    );
    const [outer] = rings;
    if (!outer) return;
    const area = rings.reduce((sum, ring) => sum - ringArea(ring), 0) * UNIT * UNIT;
    if (area < 4) {
      flaw('4 m²보다 작은 건물', String(id));
      return;
    }
    const [cx, cz] = centre(outer);
    buildings.push({
      id,
      relation,
      part: !tags.building || tags.building === 'no',
      hasParts: false,
      tags,
      rings,
      area,
      cx,
      cz,
      kind: classifyBuilding(tags),
      height: 0,
      levels: 0,
      source: 0,
      heritage: heritageTags(tags),
      tile: homeTile(outer),
      index: -1,
    });
  };
  const isBuilding = (tags: Tags) => {
    if (tags.location === 'underground' || Number.parseInt(tags.layer ?? '0', 10) < 0) return false;
    if (['no', 'ruins', 'bunker', 'construction'].includes(tags.building ?? 'no')) {
      return Boolean(tags['building:part'] && tags['building:part'] !== 'no');
    }
    return true;
  };
  for (const [id, relation] of osm.relations) {
    const tags = { ...relation.tags, ...LANDMARK_TAGS.get(`r${id}`) };
    if (tags.type !== 'multipolygon') continue;
    if (isBuilding(tags)) {
      for (const shape of polygons(relation, id)) addBuilding(id, true, tags, shape);
      for (const m of relation.members) if (m.role !== 'inner') absorbed.add(m.ref);
      continue;
    }
    if (isOwnGround(tags)) polygons(relation, id).forEach(addGround);
    const kind = classifyArea(tags);
    if (kind === undefined) continue;
    for (const rings of polygons(relation, id)) areas.push({ id, kind, name: nameOf(tags), rings });
  }
  for (const [id, way] of osm.ways) {
    if (way.nodes.length < 4 || way.nodes[0] !== way.nodes.at(-1)) continue;
    const ring = trace(way.nodes.slice(0, -1));
    const tags = { ...way.tags, ...LANDMARK_TAGS.get(`w${id}`) };
    if (isBuilding(tags)) {
      if (!absorbed.has(id)) addBuilding(id, false, tags, [ring]);
      continue;
    }
    if (isOwnGround(way.tags)) addGround([ring]);
    const kind = classifyArea(way.tags);
    if (kind !== undefined) areas.push({ id, kind, name: nameOf(way.tags), rings: [ring] });
  }
  buildings.sort((a, b) => a.id - b.id);
  areas.sort((a, b) => a.kind - b.kind || a.id - b.id);

  const areaIndex = new SpatialGrid<Area>(units(128));
  for (const { kind, rings } of areas) {
    if (kind === AreaKind.river) for (const island of rings.slice(1)) addGround([island]);
  }
  for (const area of areas) {
    // 산이나 강은 꼭짓점이 수천 개라 타일로 나눠 찾는다
    for (const { shape } of splitArea(area.rings)) {
      if (shape[0]) areaIndex.add({ ...area, rings: shape }, ...bounds(shape[0]));
    }
  }
  const areasAt = (x: number, z: number) =>
    [...areaIndex.near(x, z, 0)].filter((area) => inPolygon(area.rings, x, z));

  const indexed = () => {
    const index = new SpatialGrid<Building>(units(32));
    for (const b of buildings) if (b.rings[0]) index.add(b, ...bounds(b.rings[0]));
    return index;
  };
  let buildingIndex = indexed();

  // --- 길
  interface Road {
    id: number;
    info: RoadInfo;
    tags: Tags;
    nodes: number[];
  }
  const roads: Road[] = [];
  const rails: { id: number; tags: Tags; nodes: number[]; kind: number }[] = [];
  const network: NetworkWay[] = [];
  const raisedWay = (tags: Tags) =>
    Boolean(
      (tags.bridge && !['no', 'boardwalk'].includes(tags.bridge)) ||
      (tags.tunnel && !['no', 'building_passage'].includes(tags.tunnel)),
    );
  for (const [id, way] of [...osm.ways].sort((a, b) => a[0] - b[0])) {
    const nodes = way.nodes.filter((node) => osm.nodes.has(node));
    if (nodes.length < 2) continue;
    const info = classifyRoad(way.tags);
    if (info) {
      if (info.reversed) nodes.reverse();
      roads.push({ id, info, tags: way.tags, nodes });
      network.push({ nodes, layer: info.layer, raised: raisedWay(way.tags) });
    } else if (way.tags.railway === 'rail' || way.tags.railway === 'subway') {
      const kind = way.tags.railway === 'rail' ? LineKind.rail : LineKind.subway;
      rails.push({ id, tags: way.tags, nodes, kind });
    }
  }
  const majorIndex = new SpatialGrid<[Point2, Point2]>(units(64));
  for (const road of roads) {
    if (!major.has(road.info.kind) || road.info.flags & RoadFlag.tunnel) continue;
    trace(road.nodes).forEach((b, i, line) => {
      const a = line[i - 1];
      if (a) majorIndex.add([a, b], ...bounds([a, b]));
    });
  }

  // --- 가게와 시설
  interface Poi {
    seed: number;
    kind: number;
    x: number;
    z: number;
    tags: Tags;
  }
  const pois: Poi[] = [];
  for (const [id, node] of osm.nodes) {
    const kind = node.tags && classifyPoint(node.tags);
    const p = kind === undefined ? undefined : place(id);
    if (node.tags && kind !== undefined && p) {
      pois.push({ seed: id % 2 ** 32, kind, x: p[0], z: p[1], tags: node.tags });
    }
  }
  for (const [id, way] of osm.ways) {
    if (way.tags.natural !== 'tree_row') continue;
    let left = 0;
    trace(way.nodes).forEach((b, i, line) => {
      const a = line[i - 1];
      if (!a) return;
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]) * UNIT;
      for (; left < length; left += 8) {
        const t = left / length;
        const at = [Math.round(a[0] + (b[0] - a[0]) * t), Math.round(a[1] + (b[1] - a[1]) * t)];
        const seed = (id * 131 + pois.length) % 2 ** 32;
        pois.push({ seed, kind: PointKind.tree, x: at[0] ?? 0, z: at[1] ?? 0, tags: {} });
      }
      left -= length;
    });
  }
  pois.sort((a, b) => a.kind - b.kind || a.seed - b.seed);
  const shopIndex = new SpatialGrid<Poi>(units(32));
  for (const poi of pois) if (isShopfront(poi.kind)) shopIndex.add(poi, poi.x, poi.z, poi.x, poi.z);

  // --- 건물의 종류, 높이, part
  for (const part of buildings) {
    if (!part.part) continue;
    const point = part.rings[0]?.[0];
    if (!point) continue;
    const hosts = [...buildingIndex.near(part.cx, part.cz, 0)].filter(
      (b) =>
        !b.part && b.area >= part.area * 0.9 && inPolygon([b.rings[0] ?? []], part.cx, part.cz),
    );
    const host = hosts.sort((a, b) => a.area - b.area)[0];
    if (host) part.parent = host;
    else flaw('바깥 윤곽이 없는 part', String(part.id));
  }
  const partArea = new Map<Building, number>();
  for (const { parent, area } of buildings) {
    if (parent) partArea.set(parent, (partArea.get(parent) ?? 0) + area);
  }
  for (const [host, area] of partArea) host.hasParts = area >= host.area * 0.6;

  const roadDistance = (x: number, z: number) => {
    let best = Infinity;
    for (const [a, b] of majorIndex.near(x, z, units(60))) {
      best = Math.min(best, segmentDistance(x, z, a, b));
    }
    return best * UNIT;
  };
  for (const b of buildings) {
    const ground = areasAt(b.cx, b.cz);
    const within = (kind: number) => ground.some((area) => area.kind === kind);
    if (within(AreaKind.heritage)) {
      b.heritage = true;
      if (b.kind === BuildingKind.unknown) b.kind = BuildingKind.traditional;
    }
    if (b.parent) {
      b.kind = b.parent.kind;
      b.heritage ||= b.parent.heritage;
    }
    if (b.kind !== BuildingKind.unknown) continue;
    if (isCommonHousing(b.tags))
      b.kind = b.area < 160 ? BuildingKind.house : BuildingKind.apartments;
    else if (within(AreaKind.campus) && b.area > 120) b.kind = BuildingKind.school;
    else {
      const shops = [...shopIndex.near(b.cx, b.cz, units(45))];
      const inside = shops.some((s) => inPolygon(b.rings, s.x, s.z));
      const busy = shops.length >= 8 || roadDistance(b.cx, b.cz) < 30;
      if (b.area < 14) b.kind = BuildingKind.shed;
      else if (inside) b.kind = b.area > 600 ? BuildingKind.commercial : BuildingKind.retail;
      else if (busy) b.kind = b.area > 400 ? BuildingKind.commercial : BuildingKind.retail;
      else if (within(AreaKind.commercial)) b.kind = BuildingKind.commercial;
      else if (b.area < 170) b.kind = BuildingKind.house;
      else if (b.area < 420) b.kind = BuildingKind.apartments;
    }
  }
  const nesting = nestingOf(buildings);
  for (const [b, inner] of nesting) {
    if (b.tags.building === 'yes' && isTiledRoof(b, inner)) b.kind = BuildingKind.traditional;
  }
  const knownIndex = new SpatialGrid<Building>(units(150));
  const setHeight = (
    b: Building,
    nearby: number | undefined,
    alike?: { height: number; weight: number },
  ) => {
    const result = buildingHeight({
      id: b.id,
      kind: b.kind,
      area: b.area,
      tags: b.tags,
      roadDistance: roadDistance(b.cx, b.cz),
      nearby,
      alike,
    });
    b.height = result.height;
    b.levels = result.levels;
    b.source = result.source;
  };
  for (const b of buildings) {
    setHeight(b, undefined);
    if (b.source !== HeightSource.estimated && !b.part) knownIndex.add(b, b.cx, b.cz, b.cx, b.cz);
  }
  for (const b of buildings) {
    if (b.source !== HeightSource.estimated) continue;
    const known: number[] = [];
    let [weight, sum] = [0, 0];
    for (const k of knownIndex.near(b.cx, b.cz, units(ALIKE_REACH))) {
      const distance = Math.hypot(k.cx - b.cx, k.cz - b.cz) * UNIT;
      if (k.kind === BuildingKind.traditional || distance > ALIKE_REACH) continue;
      if (distance < 150) known.push(k.height);
      const w = likeness(distance, b.area, k.area);
      weight += w;
      sum += w * Math.log(k.height);
    }
    known.sort((p, q) => p - q);
    const alike = weight > 0 ? { height: Math.exp(sum / weight), weight } : undefined;
    if (b.parent) {
      b.height = b.parent.height;
      b.levels = b.parent.levels;
    } else setHeight(b, known.length >= 3 ? known[known.length >> 1] : undefined, alike);
  }
  for (const [b, inner] of nesting) {
    if (isPodium(b, inner))
      [b.height, b.levels] = [Math.min(b.height, PODIUM), Math.min(b.levels, 3)];
  }
  const hidden = hiddenOf(nesting);
  buildings = buildings.filter((b) => !hidden.has(b));
  buildingIndex = indexed();
  mark('건물');
  // --- 집이 찍히지 않은 골목 채우기
  const coverage = new Map<string, number>();
  const cellKey = (x: number, z: number) =>
    `${Math.floor(x / COVER_CELL)},${Math.floor(z / COVER_CELL)}`;
  for (const b of buildings) {
    if (b.part) continue;
    const key = cellKey(b.cx * UNIT, b.cz * UNIT);
    coverage.set(key, (coverage.get(key) ?? 0) + b.area);
  }
  const shares = new Map<string, number>();
  const covered = (x: number, z: number): number => {
    const here = cellKey(x, z);
    const known = shares.get(here);
    if (known !== undefined) return known;
    let sum = 0;
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        sum += coverage.get(cellKey(x + i * COVER_CELL, z + j * COVER_CELL)) ?? 0;
      }
    }
    const share = sum / (9 * COVER_CELL ** 2);
    shares.set(here, share);
    return share;
  };
  const openLand = (x: number, z: number) => {
    const [ux, uz] = [units(x), units(z)];
    if (grounds.some(ux, uz, ux, uz, (rings) => inPolygon(rings, ux, uz))) return false;
    return !areaIndex.some(
      ux,
      uz,
      ux,
      uz,
      ({ kind, rings }) => !LIVED_IN.has(kind) && inPolygon(rings, ux, uz),
    );
  };
  const inRange = (x: number, z: number) => {
    const [tx, tz] = [Math.floor(x / TILE_SIZE), Math.floor(z / TILE_SIZE)];
    return (
      tx >= range.x0 &&
      tx < range.x1 &&
      tz >= range.z0 &&
      tz < range.z1 &&
      (range.keep?.(tx, tz) ?? true)
    );
  };

  const districts: Record<string, DistrictReport> = {};
  const districtNames = new Map<string, string>(); // 64 m 칸마다 가운데의 구
  const districtAt = (x: number, z: number) => {
    const [i, j] = [Math.floor(x / 64), Math.floor(z / 64)];
    const key = `${i},${j}`;
    let name = districtNames.get(key);
    if (name === undefined)
      districtNames.set(key, (name = districtOf((i + 0.5) * 64, (j + 0.5) * 64)));
    return (districts[name] ??= { buildings: 0, synthetic: 0, cells: 0, emptyCells: 0 });
  };
  const lived = new Set<string>();
  const infillRoads = roads
    .filter((road) => !(road.info.flags & (RoadFlag.tunnel | RoadFlag.bridge)))
    .map((road) => ({
      id: road.id,
      kind: road.info.kind,
      width: road.info.width,
      line: trace(road.nodes).map(([x, z]): Point2 => [x * UNIT, z * UNIT]),
    }))
    .filter((road) => road.line.some(([x, z]) => inRange(x, z)));
  for (const { kind, line } of infillRoads) {
    if (kind < RoadKind.tertiary || kind > RoadKind.livingStreet) continue;
    for (const [x, z] of line) {
      const cell = `${Math.floor(x / 64)},${Math.floor(z / 64)}`;
      if (lived.has(cell) || !inRange(x, z) || !openLand(x, z)) continue;
      lived.add(cell);
      const district = districtAt(x, z);
      district.cells++;
      if (covered(x, z) < EMPTY_COVERAGE) district.emptyCells++;
    }
  }
  const houses = new SpatialGrid<Building>(units(500));
  for (const b of buildings) {
    if (b.part || b.area < 40 || b.area > 260 || b.levels > 6) continue;
    if (!HOUSE_LIKE.has(b.kind)) continue;
    houses.add(b, b.cx, b.cz, b.cx, b.cz);
  }
  const alleys = new Map<string, number>(); // ALLEY_CELL 칸마다 주거 도로의 길이(m)
  for (const { kind, line } of infillRoads) {
    if (kind !== RoadKind.residential && kind !== RoadKind.livingStreet) continue;
    line.slice(1).forEach(([x, z], i) => {
      const [px, pz] = line[i] ?? [x, z];
      const key = `${Math.floor((x + px) / 2 / ALLEY_CELL)},${Math.floor((z + pz) / 2 / ALLEY_CELL)}`;
      alleys.set(key, (alleys.get(key) ?? 0) + Math.hypot(x - px, z - pz));
    });
  }
  const amongAlleys = (x: number, z: number): boolean => {
    const [i, j] = [Math.floor(x / ALLEY_CELL), Math.floor(z / ALLEY_CELL)];
    let length = 0;
    for (let di = -1; di <= 1; di++) {
      for (let dj = -1; dj <= 1; dj++) length += alleys.get(`${i + di},${j + dj}`) ?? 0;
    }
    return length / (3 * ALLEY_CELL) ** 2 > ALLEY_DENSITY;
  };
  const housing = new Map<string, boolean>(); // 32 m 칸마다 둘레에 실제 집이 있는지
  const amongHouses = (x: number, z: number): boolean => {
    const key = `${Math.floor(x / 32)},${Math.floor(z / 32)}`;
    let known = housing.get(key);
    if (known === undefined) {
      const [ux, uz, r] = [units(x), units(z), units(HOUSE_REACH)];
      let count = 0;
      known = houses.some(
        ux - r,
        uz - r,
        ux + r,
        uz + r,
        (b) => Math.hypot(b.cx - ux, b.cz - uz) < r && ++count >= HOUSES_NEARBY,
      );
      housing.set(key, known);
    }
    return known;
  };
  const housingLand = (x: number, z: number): boolean => {
    const [ux, uz] = [units(x), units(z)];
    const inside = ({ kind, rings }: Area) =>
      kind === AreaKind.residential && inPolygon(rings, ux, uz);
    return areaIndex.some(ux, uz, ux, uz, inside) || amongHouses(x, z) || amongAlleys(x, z);
  };
  const empty = (x: number, z: number) =>
    covered(x, z) < EMPTY_COVERAGE && openLand(x, z) && housingLand(x, z);
  const nearHouses = new Map<string, Building[]>();
  const sample = (x: number, z: number, pick: number) => {
    const key = `${Math.floor(x / 500)},${Math.floor(z / 500)}`;
    let list = nearHouses.get(key);
    if (!list) nearHouses.set(key, (list = [...houses.near(units(x), units(z), units(500))]));
    const house = list.length >= 20 ? list[Math.floor(pick * list.length)] : undefined;
    return house ?? { area: 70 + pick * 90, levels: 2 + Math.floor(pick * 3) };
  };
  const lots = infill({
    roads: infillRoads,
    outlines: buildings
      .filter((b) => !b.part)
      .map((b) => (b.rings[0] ?? []).map(([x, z]): Point2 => [x * UNIT, z * UNIT])),
    empty: (x, z) => inRange(x, z) && empty(x, z),
    sample,
  });
  for (const b of buildings) {
    if (!b.part && inRange(b.cx * UNIT, b.cz * UNIT))
      districtAt(b.cx * UNIT, b.cz * UNIT).buildings++;
  }
  for (const lot of lots) {
    const [outer] = orient([lot.ring.map(([x, z]): Point2 => [units(x), units(z)])]);
    if (!outer) continue;
    const [cx, cz] = centre(outer);
    districtAt(cx * UNIT, cz * UNIT).synthetic++;
    const shop = lot.roadKind <= RoadKind.tertiary;
    const kind = shop
      ? BuildingKind.retail
      : lot.area > 150
        ? BuildingKind.apartments
        : BuildingKind.house;
    const { height, levels } = buildingHeight({
      id: lot.id,
      kind,
      area: lot.area,
      tags: { 'building:levels': String(lot.levels) },
      roadDistance: Infinity,
      nearby: undefined,
    });
    const house: Building = {
      id: lot.id,
      relation: false,
      part: false,
      hasParts: false,
      tags: {},
      rings: [outer],
      area: lot.area,
      cx,
      cz,
      kind,
      height,
      levels,
      source: HeightSource.estimated,
      heritage: false,
      synthetic: true,
      tile: homeTile(outer),
      index: -1,
    };
    buildings.push(house);
    buildingIndex.add(house, ...bounds(outer)); // 둘레의 실제 가게가 이 건물에 붙는다
  }

  const drawn = buildings.filter(
    (b) => !b.part || !b.parent || b.parent.hasParts || b.height > b.parent.height + 1,
  );

  mark('채우기');
  // --- 지형
  const step = units(GROUND_STEP);
  const last = GROUND_SAMPLES - 1;
  const raw = new Grid(
    range.x0 * last - GRID_MARGIN,
    range.z0 * last - GRID_MARGIN,
    (range.x1 - range.x0) * last + 1 + GRID_MARGIN * 2,
    (range.z1 - range.z0) * last + 1 + GRID_MARGIN * 2,
  );
  const built = Grid.from(raw, () => 0);
  const tall = Grid.from(raw, () => 0);
  for (const b of buildings) {
    if (b.part) continue;
    const c = Math.round(b.cx / step) - raw.x0;
    const r = Math.round(b.cz / step) - raw.z0;
    if (c < 0 || r < 0 || c >= raw.cols || r >= raw.rows) continue;
    const spread = Math.max(Math.round(Math.sqrt(b.area) / GROUND_STEP / 2), 0);
    const share = b.area / GROUND_STEP ** 2 / (spread * 2 + 1) ** 2;
    for (let i = -spread; i <= spread; i++) {
      for (let j = -spread; j <= spread; j++) {
        const at =
          Math.min(Math.max(r + j, 0), raw.rows - 1) * raw.cols +
          Math.min(Math.max(c + i, 0), raw.cols - 1);
        built.data[at] = (built.data[at] ?? 0) + share;
        if (b.height > 20) tall.data[at] = (tall.data[at] ?? 0) + share;
      }
    }
  }
  for (let r = 0; r < raw.rows; r++) {
    for (let c = 0; c < raw.cols; c++) {
      raw.data[r * raw.cols + c] = dem((raw.x0 + c) * GROUND_STEP, (raw.z0 + r) * GROUND_STEP);
    }
  }
  const ground = bareEarth(fillVoids(raw), built, tall);
  const heightAt = (p: readonly number[]) => ground.sample((p[0] ?? 0) * UNIT, (p[1] ?? 0) * UNIT);

  const surfaceOf = (rings: Polygon): number => {
    const shore = (rings[0] ?? []).map(heightAt).sort((a, b) => a - b);
    return (shore[Math.floor(shore.length * 0.1)] ?? 0) - 0.4;
  };
  const surfaces = new Map<Area, number>();
  for (const area of areas) {
    if (!waters.has(area.kind) || !area.rings[0]) continue;
    const surface = surfaceOf(area.rings);
    surfaces.set(area, surface);
    const shore = new SpatialGrid<[Point2, Point2]>(units(DEEP_WATER * 2));
    for (const ring of area.rings) {
      ring.forEach((b, i) => {
        const a = ring.at(i - 1) ?? b;
        shore.add([a, b], ...bounds([a, b]));
      });
    }
    const deep = units(DEEP_WATER);
    scanPolygon(area.rings, step, [0, 0], (c, r) => {
      const [col, row] = [c - ground.x0, r - ground.z0];
      if (col < 0 || row < 0 || col >= ground.cols || row >= ground.rows) return;
      const [x, z] = [c * step, r * step];
      for (const [a, b] of shore.near(x, z, deep)) if (segmentDistance(x, z, a, b) < deep) return;
      const at = row * ground.cols + col;
      ground.data[at] = Math.min(ground.data[at] ?? 0, surface - 1.5);
    });
  }
  for (let i = 0; i < ground.data.length; i++) ground.data[i] = units(ground.data[i] ?? 0) * UNIT;

  mark('지형');
  // --- 길의 높이
  const places = new Map<number, Place>();
  for (const { nodes } of [...roads, ...rails]) {
    for (const id of nodes) {
      const p = place(id);
      if (p) places.set(id, { x: p[0] * UNIT, z: p[1] * UNIT, ground: heightAt(p) });
    }
  }
  const { y: roadY, raised } = solveHeights(network, places);
  const railNetwork = rails.map(({ nodes, tags }) => ({
    nodes,
    layer: layerOf(tags),
    raised: raisedWay(tags),
  }));
  const { y: railY } = solveHeights(railNetwork, places);

  // 땅 위 구간은 지형 칸을 건너며 뜨거나 묻히지 않게 잘게 나눈다.
  const drape = (
    ids: readonly number[],
    y: ReadonlyMap<number, number>,
    onGround: boolean,
  ): Point3[] => {
    const line: Point3[] = [];
    for (const id of ids) {
      const p = place(id);
      if (!p) continue;
      const b: Point3 = [p[0], p[1], units(y.get(id) ?? 0)];
      const a = line.at(-1);
      if (a && onGround) {
        const pieces = Math.ceil((Math.hypot(b[0] - a[0], b[1] - a[1]) * UNIT) / MAX_STRAIGHT);
        let skipped = 0;
        for (let k = 1; k < pieces; k++) {
          const t = k / pieces;
          const x = Math.round(a[0] + (b[0] - a[0]) * t);
          const z = Math.round(a[1] + (b[1] - a[1]) * t);
          const h = units(heightAt([x, z]));
          const from = line.at(-1) ?? a;
          const rest = pieces - k + 1 + skipped;
          const straight = from[2] + ((b[2] - from[2]) * (1 + skipped)) / rest;
          if (Math.abs(h - straight) > 2) {
            line.push([x, z, h]);
            skipped = 0;
          } else skipped++;
        }
      }
      line.push(b);
    }
    return line;
  };

  mark('길');
  // --- 타일에 담기
  const builders = new Map<string, TileBuilder>();
  const originUnits = (t: number) => t * TILE_UNITS;
  for (let tz = range.z0; tz < range.z1; tz++) {
    for (let tx = range.x0; tx < range.x1; tx++) {
      if (range.keep && !range.keep(tx, tz)) continue;
      const samples = new Int16Array(GROUND_SAMPLES * GROUND_SAMPLES);
      for (let r = 0; r < GROUND_SAMPLES; r++) {
        for (let c = 0; c < GROUND_SAMPLES; c++) {
          const h = ground.at(tx * last + c - ground.x0, tz * last + r - ground.z0);
          samples[r * GROUND_SAMPLES + c] = units(h);
        }
      }
      builders.set(`${tx},${tz}`, new TileBuilder(tx, tz, samples));
    }
  }
  const tileAt = (tx: number, tz: number) => builders.get(`${tx},${tz}`);

  const uses = new Map<number, number>();
  for (const { nodes } of roads) {
    nodes.forEach((id, i) => {
      const ends = i === 0 || i === nodes.length - 1 ? 1 : 2;
      uses.set(id, (uses.get(id) ?? 0) + ends);
    });
  }
  const signals = new Set<number>();
  for (const [id, node] of osm.nodes) if (node.tags?.highway === 'traffic_signals') signals.add(id);

  const nodeIds = new Map<string, number>();
  let carRoads = 0;
  let namedCarRoads = 0;
  for (const road of roads) {
    const { info, tags } = road;
    const name = nameOf(tags);
    if (info.kind <= RoadKind.residential) {
      carRoads++;
      if (name) namedCarRoads++;
      else if (major.has(info.kind) && !(info.flags & RoadFlag.link)) {
        flaw('이름 없는 큰길', `way ${road.id}`);
      }
    }
    const onGround = !raisedWay(tags);
    let start = 0;
    for (let i = 1; i < road.nodes.length; i++) {
      const id = road.nodes[i] ?? 0;
      if (i < road.nodes.length - 1 && (uses.get(id) ?? 0) <= 2) continue;
      const ids = road.nodes.slice(start, i + 1);
      const first = road.nodes[start] ?? 0;
      start = i;
      const pieces = splitLine(drape(ids, roadY, onGround));
      pieces.forEach(({ tx, tz, shape }, n) => {
        const t = tileAt(tx, tz);
        if (!t) return;
        const [ox, oz] = [originUnits(tx), originUnits(tz)];
        const node = (p: Point3 | undefined, osmId: number | undefined): number => {
          const [x, z, y] = p ?? [0, 0, 0];
          const key = `${tx},${tz}:${osmId ?? `${road.id}/${x}/${z}`}`;
          let index = nodeIds.get(key);
          if (index === undefined) {
            const degree = osmId === undefined ? 1 : (uses.get(osmId) ?? 1);
            let flags = 0;
            if (osmId === undefined) flags |= NodeFlag.edge;
            else {
              if (signals.has(osmId)) flags |= NodeFlag.signal;
              if (degree === 1) flags |= NodeFlag.deadEnd;
              if (raised.has(osmId)) flags |= NodeFlag.raised;
            }
            index = t.add('nodes', {
              x: x - ox,
              z: z - oz,
              y,
              degree: Math.min(degree, 255),
              flags,
            });
            nodeIds.set(key, index);
          }
          return index;
        };
        t.add('roads', {
          way: road.id,
          kind: info.kind,
          flags: info.flags,
          layer: info.layer,
          lanes: info.lanes,
          width: Math.min(Math.max(Math.round(info.width * 4), 1), 255),
          speed: info.speed,
          sidewalk: info.sidewalk,
          name: t.text(name),
          nameEn: t.text(englishOf(tags)),
          from: node(shape[0], n === 0 ? first : undefined),
          to: node(shape.at(-1), n === pieces.length - 1 ? id : undefined),
        });
        for (const [x, z, y] of shape) t.add('roadVertices', { x: x - ox, z: z - oz, y });
      });
    }
  }

  const addLine = (id: number, kind: number, layer: number, name: string, line: Point3[]) => {
    for (const { tx, tz, shape } of splitLine(line)) {
      const t = tileAt(tx, tz);
      if (!t) continue;
      t.add('lines', { id, kind, flags: 0, layer, name: t.text(name) });
      for (const [x, z, y] of shape) {
        t.add('lineVertices', { x: x - originUnits(tx), z: z - originUnits(tz), y });
      }
    }
  };
  for (const { id, kind, tags, nodes } of rails) {
    if (tags.tunnel && tags.tunnel !== 'no') continue;
    addLine(id, kind, layerOf(tags), nameOf(tags), drape(nodes, railY, !raisedWay(tags)));
  }
  const groundY = new Map<number, number>();
  const WALLS: Record<string, number> = {
    wall: LineKind.wall,
    retaining_wall: LineKind.wall,
    city_wall: LineKind.cityWall,
    fence: LineKind.barrier,
    hedge: LineKind.barrier,
  };
  for (const [id, way] of [...osm.ways].sort((a, b) => a[0] - b[0])) {
    const { tags } = way;
    let kind = WALLS[tags.barrier ?? ''];
    if (tags.historic === 'citywalls') kind = LineKind.cityWall;
    if (['stream', 'river', 'ditch', 'canal'].includes(tags.waterway ?? '') && layerOf(tags) >= 0) {
      kind = LineKind.stream;
    }
    if (kind === undefined) continue;
    for (const node of way.nodes) {
      const p = place(node);
      if (p) groundY.set(node, heightAt(p));
    }
    addLine(id, kind, 0, nameOf(tags), drape(way.nodes, groundY, true));
  }

  for (const b of drawn) {
    const t = tileAt(b.tile.tx, b.tile.tz);
    if (!t) continue;
    const [ox, oz] = [originUnits(b.tile.tx), originUnits(b.tile.tz)];
    const outline = b.parent?.rings[0] ?? b.rings[0] ?? [];
    const onRiver = areasAt(b.cx, b.cz).find(({ name }) => name === '한강');
    const surface = [...surfaces].find(([{ id }]) => id === onRiver?.id)?.[1]; // 물에 뜬 건물은 강바닥이 아니라 수면에 앉는다
    const base =
      surface === undefined ? Math.min(...outline.map((p) => units(heightAt(p)))) : units(surface);
    const under = meters(b.tags.min_height) ?? Number(b.tags['building:min_level'] ?? 0) * 3.5;
    const minHeight = under > 0 && under < b.height ? under : 0;
    const roof = meters(b.tags['roof:height']) ?? 0;
    const street = b.tags['addr:street'];
    const names = buildingNames(b.tags);
    b.index = t.add('buildings', {
      id: b.id,
      kind: b.kind,
      flags:
        (b.relation ? BuildingFlag.relation : 0) |
        (b.part ? BuildingFlag.part : 0) |
        (b.hasParts ? BuildingFlag.hasParts : 0) |
        (b.heritage ? BuildingFlag.heritage : 0) |
        (b.synthetic ? BuildingFlag.synthetic : 0),
      height: Math.round(b.height * 10),
      minHeight: Math.round(minHeight * 10),
      levels: b.levels,
      heightSource: b.source,
      base,
      material: materialOf(b.tags),
      roofShape: b.kind === BuildingKind.mast ? 0 : roofOf(b.tags),
      roofHeight: b.kind === BuildingKind.mast ? 0 : Math.min(Math.round(roof * 10), 255),
      colour: colourOf(b.tags),
      name: t.text(names.name),
      nameEn: t.text(names.en),
      address: t.text(
        street ? nameOf({ name: `${street} ${b.tags['addr:housenumber'] ?? ''}` }) : '',
      ),
    });
    for (const ring of b.rings) {
      t.add('buildingRings', {});
      for (const [x, z] of ring) t.add('buildingVertices', { x: x - ox, z: z - oz });
    }
  }

  for (const area of areas) {
    const long = (() => {
      const [x0, z0, x1, z1] = bounds(area.rings[0] ?? []);
      return Math.max(x1 - x0, z1 - z0) > TILE_UNITS;
    })();
    for (const { tx, tz, shape } of splitArea(area.rings)) {
      const t = tileAt(tx, tz);
      const [outer, ...holes] = shape.map((ring) => cleanRing(ring, 2));
      if (!t || !outer || Math.abs(ringArea(outer)) * UNIT * UNIT < 1) continue;
      const rings = orient([outer, ...holes.filter((hole) => hole.length >= 3)]);
      let surface = surfaces.get(area) ?? 0;
      if (area.kind === AreaKind.river && long && !area.name.includes('한강'))
        surface = surfaceOf(rings);
      t.add('areas', {
        id: area.id,
        kind: area.kind,
        surface: units(surface),
        name: t.text(area.name),
      });
      for (const ring of rings) {
        t.add('areaRings', {});
        for (const [x, z] of ring) {
          t.add('areaVertices', { x: x - originUnits(tx), z: z - originUnits(tz) });
        }
      }
    }
  }

  for (const poi of pois) {
    let host: Building | undefined;
    if (isShopfront(poi.kind) || poi.kind >= PointKind.hotel) {
      let best = units(POINT_REACH);
      for (const b of buildingIndex.near(poi.x, poi.z, best)) {
        if (b.part || b.index < 0) continue;
        const inside = inPolygon(b.rings, poi.x, poi.z);
        const distance = inside ? -1 : ringDistance(b.rings[0] ?? [], poi.x, poi.z);
        if (distance < best) [best, host] = [distance, b];
      }
    }
    const [tx, tz] = host
      ? [host.tile.tx, host.tile.tz]
      : [Math.floor(poi.x / TILE_UNITS), Math.floor(poi.z / TILE_UNITS)];
    const t = tileAt(tx, tz);
    if (!t) continue;
    t.add('points', {
      seed: poi.seed,
      kind: poi.kind,
      x: poi.x - originUnits(tx),
      z: poi.z - originUnits(tz),
      y: units(heightAt([poi.x, poi.z])),
      level: levelOf(poi.tags),
      building: host ? host.index + 1 : 0,
      name: t.text(nameOf(poi.tags)),
      nameEn: t.text(englishOf(poi.tags)),
      ref: t.text((poi.tags.ref ?? '').slice(0, 12)),
    });
  }

  mark('담기');
  mkdirSync(outDir, { recursive: true });
  if (wideFile) {
    const metric = (line: readonly Point2[]) => line.map(([x, z]): Point2 => [x * UNIT, z * UNIT]);
    const wide = bakeWide({
      bounds: {
        x0: range.x0 * TILE_SIZE,
        z0: range.z0 * TILE_SIZE,
        x1: range.x1 * TILE_SIZE,
        z1: range.z1 * TILE_SIZE,
      },
      groundAt: (x, z) => ground.sample(x, z),
      buildings: buildings
        .filter((b) => !b.part)
        .map((b) => ({ x: b.cx * UNIT, z: b.cz * UNIT, area: b.area, height: b.height })),
      areas: areas.map(({ kind, rings }) => ({ kind, rings: rings.map(metric) })),
      roads: roads
        .filter(({ info }) => major.has(info.kind) || info.kind === RoadKind.motorway)
        .filter(({ info }) => !(info.flags & RoadFlag.tunnel))
        .map(({ info, nodes }) => ({ kind: info.kind, line: metric(trace(nodes)) })),
      water: areas.filter(({ kind }) => waters.has(kind)).map(({ rings }) => rings.map(metric)),
    });
    writeFileSync(wideFile, deflateRawSync(packWide(wide), { level: 9 }));
  }

  mark('거친 자료');
  // --- 쓰기
  rmSync(join(outDir, 'tiles'), { recursive: true, force: true });
  mkdirSync(join(outDir, 'tiles'), { recursive: true });
  const index: WorldIndex = {
    version: FORMAT_VERSION,
    origin: ORIGIN,
    tileSize: TILE_SIZE,
    unit: UNIT,
    groundSamples: GROUND_SAMPLES,
    attribution: ['© OpenStreetMap contributors', TERRAIN_CREDIT],
    source,
    ...wideEntry(outDir),
    tiles: [],
  };
  const report: BakeReport = {
    tiles: 0,
    bytes: 0,
    largest: { path: '', bytes: 0 },
    counts: {},
    heights: { tagged: 0, levels: 0, estimated: 0 },
    carRoads,
    namedCarRoads,
    flaws,
    synthetic: lots.length,
    districts,
  };
  for (const [key, builder] of builders) {
    const [tx = 0, tz = 0] = key.split(',').map(Number);
    const tile = builder.build();
    const file = deflateRawSync(packTile(tile), { level: 9 });
    const path = tilePath({ tx, tz });
    writeFileSync(join(outDir, path), file);
    const hash = hashOf(file);
    index.tiles.push({ tx, tz, bytes: file.length, hash, bounds: tileBounds(tile) });
    report.tiles++;
    report.bytes += file.length;
    if (file.length > report.largest.bytes) report.largest = { path, bytes: file.length };
    for (const table of ['nodes', 'roads', 'buildings', 'areas', 'lines', 'points'] as const) {
      report.counts[table] = (report.counts[table] ?? 0) + tile[table].count;
    }
    tile.buildings.flags.forEach((flags, i) => {
      if (flags & BuildingFlag.part) return;
      const at = tile.buildings.heightSource[i];
      report.heights[
        at === HeightSource.tagged ? 'tagged' : at === HeightSource.levels ? 'levels' : 'estimated'
      ]++;
    });
  }
  mark('쓰기');
  const tiles = index.tiles.map((tile) => `    ${JSON.stringify(tile)}`).join(',\n');
  const head = JSON.stringify({ ...index, tiles: [] }, null, 2);
  writeFileSync(
    join(outDir, 'index.json'),
    `${head.replace('"tiles": []', `"tiles": [\n${tiles}\n  ]`)}\n`,
  );
  return report;
}

function wideEntry(outDir: string): Pick<WorldIndex, 'wide'> {
  const path = join(outDir, WIDE_FILE);
  if (!existsSync(path)) return {};
  const file = readFileSync(path);
  return { wide: { bytes: file.length, hash: hashOf(file) } };
}

const hashOf = (file: Uint8Array): string =>
  createHash('sha256').update(file).digest('hex').slice(0, 10);

function tileBounds(tile: WorldTile): WorldIndex['tiles'][number]['bounds'] {
  let [x0, y0, z0, x1, y1, z1] = [0, Infinity, 0, TILE_SIZE, -Infinity, TILE_SIZE];
  for (const h of tile.ground) {
    y0 = Math.min(y0, h * UNIT);
    y1 = Math.max(y1, h * UNIT);
  }
  tile.buildingVertices.x.forEach((x, i) => {
    const z = tile.buildingVertices.z[i] ?? 0;
    x0 = Math.min(x0, x * UNIT);
    x1 = Math.max(x1, x * UNIT);
    z0 = Math.min(z0, z * UNIT);
    z1 = Math.max(z1, z * UNIT);
  });
  tile.buildings.height.forEach((h, i) => {
    y1 = Math.max(y1, (tile.buildings.base[i] ?? 0) * UNIT + h / 10);
  });
  for (const y of tile.roadVertices.y) {
    y0 = Math.min(y0, y * UNIT);
    y1 = Math.max(y1, y * UNIT);
  }
  return [
    Math.floor(x0),
    Math.floor(y0),
    Math.floor(z0),
    Math.ceil(x1),
    Math.ceil(y1),
    Math.ceil(z1),
  ];
}
