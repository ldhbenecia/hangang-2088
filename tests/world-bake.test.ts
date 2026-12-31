import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Grid, decodePng, fillVoids } from '../scripts/world/dem';
import { buildingHeight, likeness } from '../scripts/world/heights';
import { solveHeights } from '../scripts/world/network';
import {
  assembleRings,
  cleanRing,
  inPolygon,
  scanPolygon,
  simplifyLine,
} from '../scripts/world/polygon';
import type { Point2 } from '../scripts/world/clip';
import {
  classifyArea,
  classifyBuilding,
  classifyPoint,
  classifyRoad,
  buildingNames,
  cleanName,
  colourOf,
  isOwnGround,
  levelOf,
  meters,
} from '../scripts/world/tags';
import {
  AreaKind,
  BuildingKind,
  HeightSource,
  PointKind,
  RoadFlag,
  RoadKind,
} from '../src/world/format';

describe('names', () => {
  it('drops hanja and kana but keeps the Hangul around them', () => {
    expect(cleanName('토끼정 (\u505c)')).toBe('토끼정');
    expect(cleanName('종로(\u9418\u8def)', '종로')).toBe('종로');
    expect(cleanName('김소월 \u8a69\u7891')).toBe('');
    expect(cleanName('スシ', '스시')).toBe('스시');
    expect(cleanName('서울역 (공항철도)')).toBe('서울역 (공항철도)');
    expect(cleanName(undefined)).toBe('');
  });

  it('puts the Korean name of a building first', () => {
    const names = (name: string, ko?: string) =>
      buildingNames({ name, ...(ko && { 'name:ko': ko }) });
    expect(names('Conrad Seoul', '콘래드 서울')).toEqual({
      name: '콘래드 서울',
      en: 'Conrad Seoul',
    });
    expect(names('Lotte World Tower').name).toBe('롯데월드타워');
    expect(names('GS25', 'GS25')).toEqual({ name: 'GS25', en: '' });
    expect(names('63빌딩', '육삼빌딩').name).toBe('63빌딩');
  });
});

describe('ground that is empty on purpose', () => {
  it('covers islands and venues but not buildings or plain housing land', () => {
    expect(isOwnGround({ place: 'islet', amenity: 'theatre' })).toBe(true);
    expect(isOwnGround({ tourism: 'attraction' })).toBe(true);
    expect(isOwnGround({ building: 'yes', amenity: 'theatre' })).toBe(false);
    expect(isOwnGround({ landuse: 'residential' })).toBe(false);
  });
});

describe('road tags', () => {
  it('reads lanes, direction and structure', () => {
    const road = classifyRoad({ highway: 'primary_link', oneway: '-1', bridge: 'yes', lanes: '2' });
    expect(road).toMatchObject({ kind: RoadKind.primary, layer: 1, lanes: 2, reversed: true });
    expect(road?.flags).toBe(RoadFlag.oneway | RoadFlag.bridge | RoadFlag.link);
  });

  it('treats boardwalks and building passages as ground', () => {
    expect(classifyRoad({ highway: 'path', bridge: 'boardwalk' })).toMatchObject({
      flags: 0,
      layer: 0,
    });
    expect(classifyRoad({ highway: 'service', tunnel: 'building_passage' })?.flags).toBe(0);
  });

  it('ignores nonsense widths and roads that are not built', () => {
    expect(classifyRoad({ highway: 'footway', width: '0.3' })?.width).toBe(2.5);
    expect(classifyRoad({ highway: 'construction' })).toBeUndefined();
    expect(meters('12 m')).toBe(12);
    expect(meters('넓음')).toBeUndefined();
  });
});

describe('building, area and point tags', () => {
  it('uses the tag first and the name second', () => {
    expect(classifyBuilding({ building: 'hotel', name: '무슨 빌딩' })).toBe(BuildingKind.hotel);
    expect(classifyBuilding({ building: 'yes', name: '남산아파트' })).toBe(BuildingKind.apartments);
    expect(classifyBuilding({ building: 'commercial' })).toBe(BuildingKind.commercial);
    expect(classifyBuilding({ building: 'yes' })).toBe(BuildingKind.unknown);
    const tower = { building: 'yes', man_made: 'tower', 'tower:type': 'communication' };
    expect(classifyBuilding(tower)).toBe(BuildingKind.mast);
    expect(classifyBuilding({ ...tower, tourism: 'attraction' })).not.toBe(BuildingKind.mast);
    expect(classifyBuilding({ ...tower, 'tower:type': 'bell_tower' })).not.toBe(BuildingKind.mast);
  });

  it('separates palaces, rivers and covered areas', () => {
    expect(classifyArea({ historic: 'castle', leisure: 'park' })).toBe(AreaKind.heritage);
    expect(classifyArea({ natural: 'water', water: 'river' })).toBe(AreaKind.river);
    expect(classifyArea({ amenity: 'parking', parking: 'underground' })).toBeUndefined();
  });

  it('drops shops without a usable name', () => {
    expect(classifyPoint({ amenity: 'cafe' })).toBeUndefined();
    expect(classifyPoint({ amenity: 'cafe', name: '커피집' })).toBe(PointKind.cafe);
    expect(classifyPoint({ natural: 'tree' })).toBe(PointKind.tree);
    expect(levelOf({ level: '2;3' })).toBe(2);
    expect(levelOf({ 'addr:floor': '3' })).toBe(2);
  });

  it('packs colours and keeps zero for none', () => {
    expect(colourOf({ 'building:colour': '#fff' })).toBe(0xffff);
    expect(colourOf({ 'building:colour': '#000000' })).toBe(1);
    expect(colourOf({})).toBe(0);
  });
});

describe('building heights', () => {
  const input = {
    id: 42,
    kind: BuildingKind.office,
    area: 500,
    tags: {},
    roadDistance: 10,
    nearby: undefined,
  };

  it('prefers the measured height, then the floors', () => {
    const tagged = buildingHeight({ ...input, tags: { height: '48', 'building:levels': '12' } });
    expect(tagged).toEqual({ height: 48, levels: 12, source: HeightSource.tagged });
    const levels = buildingHeight({ ...input, tags: { 'building:levels': '10' } });
    expect(levels.source).toBe(HeightSource.levels);
    expect(levels.height).toBeCloseTo(40.2);
    const typo = buildingHeight({ ...input, tags: { height: '0' } });
    expect(typo.source).toBe(HeightSource.estimated);
  });

  it('lets shops follow measured buildings that are near and of a like size', () => {
    expect(likeness(20, 300, 300)).toBeGreaterThan(likeness(80, 300, 300));
    expect(likeness(20, 300, 300)).toBeGreaterThan(likeness(20, 300, 3000));
    const shop = { ...input, kind: BuildingKind.commercial, area: 600 };
    const beside = (height: number) =>
      buildingHeight({ ...shop, alike: { height, weight: 2 } }).height;
    expect(beside(60)).toBeGreaterThan(beside(12) * 2);
    const far = buildingHeight({ ...shop, alike: { height: 200, weight: 0.01 } });
    expect(far).toEqual(buildingHeight(shop));
  });

  it('estimates the same value for the same building and never zero', () => {
    expect(buildingHeight(input)).toEqual(buildingHeight(input));
    for (const kind of Object.values(BuildingKind)) {
      for (let id = 0; id < 40; id++) {
        const { height } = buildingHeight({ ...input, id, kind, area: 5 + id * 40, nearby: 9 });
        expect(height).toBeGreaterThan(2);
        expect(height).toBeLessThan(130);
      }
    }
  });
});

describe('road heights', () => {
  const place = (x: number, ground: number) => ({ x, z: 0, ground });

  it('lifts a bridge between its banks and leaves the ground roads alone', () => {
    const places = new Map([
      [1, place(-100, 12)],
      [2, place(0, 10)],
      [3, place(200, 0)],
      [4, place(400, 20)],
    ]);
    const { y, raised } = solveHeights(
      [
        { nodes: [1, 2], layer: 0, raised: false },
        { nodes: [2, 3, 4], layer: 1, raised: true },
      ],
      places,
    );
    expect(y.get(1)).toBe(12);
    expect(y.get(2)).toBe(10);
    expect(y.get(4)).toBe(20);
    expect(y.get(3)).toBeCloseTo(15 + 6, 1);
    expect([...raised]).toEqual([3]);
  });

  it('keeps short bridges low and digs underpasses', () => {
    const places = new Map([
      [1, place(0, 10)],
      [2, place(10, 5)],
      [3, place(20, 10)],
    ]);
    const solve = (layer: number) =>
      solveHeights([{ nodes: [1, 2, 3], layer, raised: true }], places).y.get(2);
    expect(solve(1)).toBeCloseTo(10.7, 1);
    expect(solve(-1)).toBeCloseTo(4.3, 1);
  });
});

describe('polygons', () => {
  it('joins way pieces in any direction and counts the open ones', () => {
    const { rings, open } = assembleRings([
      [1, 2, 3],
      [5, 4, 3],
      [5, 1],
      [8, 9],
    ]);
    expect(rings).toEqual([[1, 2, 3, 4, 5]]);
    expect(open).toBe(1);
  });

  it('knows holes and drops points on a straight wall', () => {
    const outer: Point2[] = [
      [0, 0],
      [0, 100],
      [50, 100],
      [100, 100],
      [100, 0],
    ];
    const hole: Point2[] = [
      [40, 40],
      [60, 40],
      [60, 60],
      [40, 60],
    ];
    expect(inPolygon([outer, hole], 20, 20)).toBe(true);
    expect(inPolygon([outer, hole], 50, 50)).toBe(false);
    expect(cleanRing(outer, 1)).toHaveLength(4);
    expect(simplifyLine([...outer], 200)).toEqual([outer[0], outer[4]]);
  });
});

describe('elevation tiles', () => {
  it('undoes every PNG row filter', () => {
    const rows = [
      [0, 10, 20, 30, 11, 22, 33],
      [1, 5, 5, 5, 1, 1, 1],
      [2, 1, 1, 1, 1, 1, 1],
      [3, 2, 2, 2, 2, 2, 2],
      [4, 1, 1, 1, 1, 1, 1],
    ];
    const chunk = (type: string, body: Uint8Array) => {
      const out = Buffer.alloc(body.length + 12);
      out.writeUInt32BE(body.length, 0);
      out.write(type, 4, 'latin1');
      out.set(body, 8);
      return out;
    };
    const head = Buffer.alloc(13);
    head.writeUInt32BE(2, 0);
    head.writeUInt32BE(5, 4);
    head.set([8, 2, 0, 0, 0], 8);
    const data = deflateSync(Buffer.from(rows.flat()));
    const png = Buffer.concat([Buffer.alloc(8), chunk('IHDR', head), chunk('IDAT', data)]);
    const { width, rgb } = decodePng(png);
    expect(width).toBe(2);
    // prettier-ignore
    expect([...rgb]).toEqual([
      10, 20, 30, 11, 22, 33,
      5, 5, 5, 6, 6, 6,
      6, 6, 6, 7, 7, 7,
      5, 5, 5, 8, 8, 8,
      6, 6, 6, 9, 9, 9,
    ]);
  });
});

describe('polygon scan', () => {
  it('visits the same grid points as the point test, holes left out', () => {
    const outer: Point2[] = [
      [-31, -22],
      [-40, 55],
      [3, 20],
      [47, 61],
      [38, -35],
    ];
    const hole: Point2[] = [
      [0, -10],
      [12, -9],
      [10, 5],
    ];
    const seen = new Set<string>();
    scanPolygon([outer, hole], 4, [1.5, 0.5], (i, j) => seen.add(`${i},${j}`));
    let expected = 0;
    for (let i = -20; i < 20; i++) {
      for (let j = -20; j < 20; j++) {
        const inside = inPolygon([outer, hole], i * 4 + 1.5, j * 4 + 0.5);
        expect(seen.has(`${i},${j}`)).toBe(inside);
        if (inside) expected++;
      }
    }
    expect(seen.size).toBe(expected);
  });
});

describe('elevation voids', () => {
  it('fills the dropouts and their smeared rim from the ground around them', () => {
    const like = new Grid(0, 0, 20, 20);
    const raw = Grid.from(like, (c, r) =>
      c === 9 && r > 4 ? -5800 : c === 10 && r > 4 ? -15 : 40,
    );
    const filled = fillVoids(raw);
    expect(Math.min(...filled.data)).toBeCloseTo(40);
    expect(Math.max(...filled.data)).toBeCloseTo(40);
    expect(() => fillVoids(Grid.from(like, () => -999))).toThrow();
  });
});
