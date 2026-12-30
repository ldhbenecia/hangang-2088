import { TileBuilder } from './builder';
import { groundAt } from './ground';
import { BuildingKind, HeightSource, PointKind, RoadFlag, RoadKind, AreaKind } from './kinds';
import { NodeFlag, Sidewalk } from './kinds';
import { GROUND_SAMPLES, TILE_SIZE, UNIT } from './projection';
import type { WorldTile } from './tile';

const q = (meters: number): number => Math.round(meters / UNIT);

type Ring = [number, number][];
type Segment = [[number, number], [number, number]];

// 실제 자료 없이 런타임을 만들고 시험하는 타일: 네거리 하나, 건물 넷, 공원, 연못, 가게 둘.
export function sampleTile(tx = 0, tz = 0): WorldTile {
  const ground = new Int16Array(GROUND_SAMPLES * GROUND_SAMPLES);
  for (let j = 0; j < GROUND_SAMPLES; j++) {
    for (let i = 0; i < GROUND_SAMPLES; i++) {
      ground[j * GROUND_SAMPLES + i] = q(30 + 4 * Math.sin((i / 32) * Math.PI * 2));
    }
  }
  const t = new TileBuilder(tx, tz, ground);
  const y = (x: number, z: number) => q(groundAt(ground, x, z));
  const node = (x: number, z: number, degree: number, flags: number) =>
    t.add('nodes', { x: q(x), z: q(z), y: y(x, z), degree, flags });
  const mid = TILE_SIZE / 2;
  const centre = node(mid, mid, 4, NodeFlag.signal);
  const ends = [node(0, mid, 1, NodeFlag.edge), node(mid, 0, 1, NodeFlag.edge)];
  ends.push(node(TILE_SIZE, mid, 1, NodeFlag.edge), node(mid, TILE_SIZE, 1, NodeFlag.edge));
  const road = (from: number, to: number, main: boolean, line: Segment) => {
    t.add('roads', {
      way: main ? 1 : 2,
      kind: main ? RoadKind.primary : RoadKind.residential,
      flags: main ? 0 : RoadFlag.oneway,
      layer: 0,
      lanes: main ? 6 : 2,
      width: (main ? 20 : 7) * 4,
      speed: main ? 50 : 30,
      sidewalk: Sidewalk.both,
      name: t.text(main ? '보기로' : '보기로1길'),
      nameEn: t.text(main ? 'Sample-ro' : 'Sample-ro 1-gil'),
      from,
      to,
    });
    const [a, b] = line;
    for (let s = 0; s <= 8; s++) {
      const x = a[0] + ((b[0] - a[0]) * s) / 8;
      const z = a[1] + ((b[1] - a[1]) * s) / 8;
      t.add('roadVertices', { x: q(x), z: q(z), y: y(x, z) });
    }
  };
  // prettier-ignore
  {
    road(ends[0] ?? 0, centre, true, [[0, mid], [mid, mid]]);
    road(centre, ends[2] ?? 0, true, [[mid, mid], [TILE_SIZE, mid]]);
    road(ends[1] ?? 0, centre, false, [[mid, 0], [mid, mid]]);
    road(centre, ends[3] ?? 0, false, [[mid, mid], [mid, TILE_SIZE]]);
  }
  const building = (id: number, kind: number, levels: number, name: string, rings: Ring[]) => {
    const outer = rings[0] ?? [];
    const index = t.add('buildings', {
      id,
      kind,
      flags: 0,
      height: Math.round(levels * 35),
      minHeight: 0,
      levels,
      heightSource: HeightSource.levels,
      base: Math.min(...outer.map(([x, z]) => y(x, z))),
      material: 0,
      roofShape: 0,
      roofHeight: 0,
      colour: 0,
      name: t.text(name),
      nameEn: 0,
      address: t.text(`보기로 ${id}`),
    });
    for (const ring of rings) {
      t.add('buildingRings', {});
      for (const [x, z] of ring) t.add('buildingVertices', { x: q(x), z: q(z) });
    }
    return index;
  };
  // 바깥 고리는 위에서 볼 때 시계 반대 방향, 구멍은 시계 방향
  // prettier-ignore
  {
    building(1, BuildingKind.office, 20, '보기 타워', [[[180, 180], [180, 235], [236, 235], [236, 180]]]);
    building(3, BuildingKind.house, 2, '', [[[270, 220], [270, 238], [282, 238], [282, 232], [290, 232], [290, 220]]]);
    building(4, BuildingKind.government, 5, '보기 청사', [
      [[280, 290], [280, 360], [350, 360], [350, 290]],
      [[300, 310], [330, 310], [330, 340], [300, 340]],
    ]);
  }
  const shops = building(2, BuildingKind.retail, 4, '', [
    [
      [200, 275],
      [200, 295],
      [240, 295],
      [240, 275],
    ],
  ]);
  const area = (id: number, kind: number, name: string, ring: Ring) => {
    t.add('areas', { id, kind, surface: kind === AreaKind.water ? q(28) : 0, name: t.text(name) });
    t.add('areaRings', {});
    for (const [x, z] of ring) t.add('areaVertices', { x: q(x), z: q(z) });
  };
  // prettier-ignore
  {
    area(10, AreaKind.park, '보기공원', [[20, 300], [20, 480], [180, 480], [180, 300]]);
    area(11, AreaKind.water, '', [[60, 360], [60, 420], [130, 420], [130, 360]]);
  }
  const point = (seed: number, kind: number, x: number, z: number, name: string, inside: number) =>
    t.add('points', {
      seed,
      kind,
      x: q(x),
      z: q(z),
      y: y(x, z),
      level: 0,
      building: inside,
      name: t.text(name),
      nameEn: 0,
      ref: kind === PointKind.subwayEntrance ? t.text('3') : 0,
    });
  point(21, PointKind.cafe, 210, 278, '보기 커피', shops + 1);
  point(22, PointKind.food, 230, 278, '보기 식당', shops + 1);
  point(23, PointKind.subwayEntrance, 300, 272, '보기역', 0);
  for (let i = 0; i < 6; i++) point(30 + i, PointKind.tree, 30 + i * 24, 310, '', 0);
  return t.build();
}
