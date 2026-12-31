import { describe, expect, it } from 'vitest';
import { RoadKind } from '../src/world/format';
import { sampleTile as sampleTileForTest } from '../src/world/format/sample';
import {
  extractBlocks,
  inRing,
  lotOf,
  ringArea,
  simplifyBlock,
  type Street,
} from '../src/world/future/blocks';
import { HUE } from '../src/world/future/skin';
import { packPlan, parsePlan, Role, rolesOf } from '../src/world/future/plan';
import { rectsOverlap, siteTowers, toLocal, toWorld, corners } from '../src/world/future/siting';
import { heightCap, kindOf, makePlan, scoreOf, type Facts } from '../src/world/future/zoning';
import { createRng } from '../src/core/random';

const street = (
  pts: [number, number][],
  half = 5,
  kind: number = RoadKind.residential,
): Street => ({
  pts: pts.map(([x, z]) => ({ x, z })),
  half,
  kind,
  name: '',
});

// 100 m 칸 2 × 2의 격자. 교차점마다 정점이 있다
function grid(): Street[] {
  const out: Street[] = [];
  for (const at of [0, 100, 200]) {
    const line = [0, 100, 200];
    out.push(street(line.map((v) => [v, at])));
    out.push(street(line.map((v) => [at, v])));
  }
  return out;
}

const facts = (o: Partial<Facts> = {}): Facts => ({
  built: 0.5,
  mean: 14,
  top: 20,
  plot: 300,
  kept: 0,
  heritage: 0,
  green: 0,
  water: 0,
  campus: 0,
  rail: 0,
  road: RoadKind.residential,
  station: 900,
  heritageAt: 2000,
  ...o,
});

describe('블록 뽑기', () => {
  it('격자에서 칸마다 블록 하나를 뽑고 바깥 면은 버린다', () => {
    const blocks = extractBlocks(grid());
    expect(blocks).toHaveLength(4);
    for (const b of blocks) {
      expect(ringArea(b.ring)).toBeCloseTo(-10000);
      expect(b.area).toBeCloseTo(10000);
    }
  });

  it('막다른 길은 블록을 가르지 않는다', () => {
    const blocks = extractBlocks([
      ...grid(),
      street([
        [100, 100],
        [140, 140],
        [150, 160],
      ]),
    ]);
    expect(blocks.map((b) => Math.round(b.area))).toEqual([10000, 10000, 10000, 10000]);
  });

  it('갈라진 차로 사이의 얇은 면을 버린다', () => {
    const far = street([
      [0, 0],
      [0, -10],
      [100, -10],
      [200, -10],
      [200, 0],
    ]);
    expect(extractBlocks([...grid(), far])).toHaveLength(4);
  });

  it('길 폭과 보도만큼 들인 땅은 블록 안에 있다', () => {
    for (const b of extractBlocks(grid())) {
      const lot = lotOf(simplifyBlock(b, 1));
      expect(lot).not.toBeNull();
      expect(-ringArea(lot ?? [])).toBeCloseTo(84 * 84, 0);
      for (const p of lot ?? []) expect(inRing(b.ring, p.x, p.z)).toBe(true);
    }
  });
});

describe('종류 고르기', () => {
  it('궁은 보존, 숲은 녹지, 골목은 옛 서울, 큰길 옆 높은 곳은 타워다', () => {
    const of = (f: Facts, pull = 0) => kindOf(f, scoreOf(f, pull), 6000);
    expect(of(facts({ heritage: 0.9, mean: 60 }), 0.4)).toBe('keep');
    expect(of(facts({ green: 0.8 }))).toBe('green');
    expect(of(facts({ mean: 7 }))).toBe('old');
    expect(of(facts({ mean: 50, road: RoadKind.primary, station: 60 }), 0.3)).toBe('tower');
  });

  it('궁 가까이의 낮고 작은 집들은 덱 없이 옛 서울로 남는다', () => {
    const f = facts({ mean: 7, plot: 110, heritageAt: 300, road: RoadKind.primary, station: 50 });
    expect(kindOf(f, 0.6, 6000)).toBe('old');
    expect(kindOf({ ...f, heritageAt: 3000 }, 0.6, 6000)).toBe('deck');
  });

  it('철길 위에는 타워를 세우지 않고 덱으로 덮는다', () => {
    const f = facts({ mean: 50, road: RoadKind.primary, station: 60 });
    expect(kindOf(f, scoreOf(f, 0.3), 6000)).toBe('tower');
    expect(kindOf({ ...f, rail: 0.7 }, scoreOf(f, 0.3), 6000)).toBe('deck');
  });

  it('궁에 가까울수록 낮다', () => {
    expect(heightCap(50)).toBeLessThan(heightCap(300));
    const f = facts({ mean: 50, road: RoadKind.primary, station: 60, heritageAt: 60 });
    expect(kindOf(f, scoreOf(f, 0.4), 6000)).toBe('deck');
  });
});

describe('타워 자리', () => {
  const ring = [
    { x: 0, z: 0 },
    { x: 0, z: 120 },
    { x: 160, z: 120 },
    { x: 160, z: 0 },
  ];

  it('땅 안에 겹치지 않게 서고 헐 수 없는 건물을 피한다', () => {
    const firm = {
      ring: [
        { x: 60, z: 60 },
        { x: 60, z: 118 },
        { x: 110, z: 118 },
        { x: 110, z: 60 },
      ],
      firm: true,
      area: 2900,
    };
    const sites = siteTowers(ring, [8, 30, 8, 8], 3, [], [firm], createRng(4));
    expect(sites.length).toBeGreaterThan(1);
    sites.forEach((r, i) => {
      for (const c of corners(r)) expect(inRing(ring, c.x, c.z)).toBe(true);
      expect(
        Math.abs(toLocal(r, 85, 90)[0]) < r.w / 2 && Math.abs(toLocal(r, 85, 90)[1]) < r.d / 2,
      ).toBe(false);
      for (const q of sites.slice(i + 1)) expect(rectsOverlap(r, q)).toBe(false);
    });
  });

  it('로컬 좌표는 왕복한다', () => {
    const r = { x: 30, z: -8, rot: 0.7 };
    const p = toWorld(r, 12, -5);
    const [u, v] = toLocal(r, p.x, p.z);
    expect(u).toBeCloseTo(12);
    expect(v).toBeCloseTo(-5);
  });
});

describe('계획', () => {
  const tiles = [0, 1, 2].flatMap((x) => [0, 1, 2].map((z) => sampleTileForTest(x, z)));

  it('같은 타일에서 같은 계획이 나오고 건물마다 역할이 하나다', () => {
    const plan = makePlan(tiles);
    expect(packPlan(plan)).toBe(packPlan(makePlan(tiles)));
    expect(plan.blocks.length).toBeGreaterThan(0);
    for (const t of tiles) {
      const r = rolesOf(plan, t.tx, t.tz);
      expect(r?.roles).toHaveLength(t.buildings.count);
      expect(r?.maxTop).toHaveLength(t.buildings.count);
    }
    expect(rolesOf(plan, 99, 99)).toBeNull();
  });

  it('줄여 적었다가 다시 읽어도 같다', () => {
    const plan = makePlan(tiles);
    const back = parsePlan(JSON.parse(packPlan(plan)));
    expect(back.blocks.map((b) => [b.kind, b.seed])).toEqual(
      plan.blocks.map((b) => [b.kind, b.seed]),
    );
    back.blocks.forEach((b, i) =>
      b.ring.forEach((p, k) => {
        expect(p.x).toBeCloseTo(plan.blocks[i]?.ring[k]?.x ?? NaN, 0);
      }),
    );
    const deck = { w: 20.4, d: 8, rot: -0.7, y: 41.5, plaza: false, seed: 7 };
    const decks = [
      { ...deck, x: -310.2, z: 95.7, block: 4 },
      { ...deck, x: 1204.5, z: -8, block: 2, plaza: true },
    ];
    const tubes = [
      {
        name: '4호선',
        hue: HUE.cyan,
        lift: 50,
        pts: [-5.5, 50, 9, 14.2, 51.3, -20, 30, 49, -41],
        posts: [0.5, 3, 4.1],
      },
    ];
    const waist = parsePlan(JSON.parse(packPlan({ ...plan, decks, tubes })));
    expect(waist.decks).toEqual(decks);
    expect(waist.tubes).toEqual(tubes);
    expect(() => parsePlan({ version: 99 })).toThrow();
  });

  it('덱 밑 건물의 maxTop은 deck 역할에만 붙는다', () => {
    const plan = makePlan(tiles);
    const key = Object.keys(plan.tiles)[0] ?? '';
    plan.tiles[key] = { roles: '0212', tops: [61, -1] };
    const [tx = 0, tz = 0] = key.split('_').map(Number);
    const r = rolesOf(plan, tx, tz);
    expect([...(r?.roles ?? [])]).toEqual([Role.old, Role.deck, Role.gone, Role.deck]);
    expect([...(r?.maxTop ?? [])]).toEqual([Infinity, 61, Infinity, Infinity]);
  });
});
