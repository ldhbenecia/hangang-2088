import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RoadKind } from '../src/world/format';
import { ringArea, type P2, type Street } from '../src/world/future/blocks';
import { buildCell, buildModel } from '../src/world/future/build';
import { parsePlan, type PlanBlock, type PlanDeck } from '../src/world/future/plan';
import { rectsOverlap, ringHitsRect } from '../src/world/future/siting';
import {
  chainStreets,
  planDeckLinks,
  planDecks,
  planStations,
  planTubes,
  TUBE_LIFT,
  type WaistHouse,
} from '../src/world/future/waist';

const square = (x: number, z: number, s: number): P2[] => [
  { x: x - s, z: z + s },
  { x: x + s, z: z + s },
  { x: x + s, z: z - s },
  { x: x - s, z: z - s },
];
const block = (id: number, x: number, o: Partial<PlanBlock> = {}): PlanBlock => ({
  id,
  kind: 'deck',
  seed: 77 + id,
  ring: square(x, 0, 60),
  low: 30,
  high: 30,
  height: 0,
  deckY: 64,
  front: 30,
  ...o,
});
const widths = [30, 12, 8, 8];
const house = (x: number, z: number, top: number, keep = false): WaistHouse => ({
  x,
  z,
  top,
  keep,
  ring: square(x, z, 8),
});
const way = (name: string, pts: [number, number][], kind: number = RoadKind.primary): Street => ({
  name,
  kind,
  half: 12,
  pts: pts.map(([x, z]) => ({ x, z })),
});

describe('덱', () => {
  it('블록의 일부만 덮고 땅 안에 머문다', () => {
    const decks = planDecks([block(0, 0)], [widths], [[]], [], []);
    const covered = decks.reduce((n, d) => n + d.w * d.d, 0);
    expect(covered / Math.abs(ringArea(block(0, 0).ring))).toBeGreaterThan(0.12);
    expect(covered / Math.abs(ringArea(block(0, 0).ring))).toBeLessThan(0.4);
    expect(decks.every((d) => Math.abs(d.x) < 60 && Math.abs(d.z) < 60)).toBe(true);
  });

  it('덱보다 높은 건물, 보존 건물의 둘레, 타워를 피한다', () => {
    const tall = house(0, 50, 90);
    const low = house(-40, 50, 45);
    const old = house(50, -50, 40, true);
    const tower = { x: -50, z: -20, w: 30, d: 30, rot: 0 };
    const decks = planDecks([block(0, 0)], [widths], [[tall, low]], [old], [tower]);
    expect(decks.length).toBeGreaterThan(0);
    for (const d of decks) {
      expect(ringHitsRect(tall.ring, d)).toBe(false);
      expect(ringHitsRect(old.ring, { ...d, w: d.w + 40, d: d.d + 40 })).toBe(false);
      expect(rectsOverlap(d, tower)).toBe(false);
    }
    expect(decks.some((d) => ringHitsRect(low.ring, d))).toBe(true);
  });

  it('다리는 이웃 블록 한 쌍에 하나이고 높이가 크게 다르면 놓지 않는다', () => {
    const two = [block(0, 0), block(1, 150)];
    const all = planDecks(two, [widths, widths], [[], []], [], []);
    expect(planDeckLinks(all, [])).toHaveLength(1);
    const lifted = all.map((d): PlanDeck => (d.block === 1 ? { ...d, y: d.y + 20 } : d));
    expect(planDeckLinks(lifted, [])).toHaveLength(0);
  });
});

describe('자기부상 튜브', () => {
  const road = [
    way('보기로', [
      [300, 0],
      [600, 0],
    ]),
    way('보기로', [
      [0, 0],
      [300, 0],
    ]),
    way('보기로', [
      [600, 20],
      [0, 20],
    ]),
    way(
      '골목',
      [
        [0, 90],
        [900, 90],
      ],
      RoadKind.residential,
    ),
  ];

  it('같은 이름의 길을 이어 큰길마다 한 가닥만 놓는다', () => {
    expect(chainStreets(road)).toHaveLength(2);
    const tubes = planTubes(road, () => 30, [], []);
    expect(tubes).toHaveLength(1);
    const ys = tubes[0]?.pts.filter((_, i) => i % 3 === 1) ?? [];
    expect(ys.every((y) => Math.abs(y - 30 - TUBE_LIFT) < 1e-6)).toBe(true);
  });

  it('역은 지하철역에서 가까운 튜브 위에만 선다', () => {
    const tubes = planTubes(road, () => 30, [], []);
    const list = planStations(tubes, [
      { name: '보기', x: 300, z: 40 },
      { name: '먼 곳', x: 300, z: 700 },
    ]);
    expect(list.map((s) => s.name)).toEqual(['보기']);
  });
});

describe('구워 둔 계획', () => {
  const plan = parsePlan(JSON.parse(readFileSync('public/world/v0/plan.json', 'utf8')));

  it('허리가 있고 모든 칸이 유한한 메시로 나온다', () => {
    expect(plan.decks.length).toBeGreaterThan(500);
    expect(plan.stations.some((s) => s.name === '종각')).toBe(true);
    const model = buildModel(plan);
    let triangles = 0;
    for (const c of model.cells) {
      const m = buildCell(model, c, 'far');
      triangles += (m?.index.length ?? 0) / 3;
      expect(m?.position.every(Number.isFinite)).toBe(true);
    }
    expect(triangles).toBeLessThan(700_000);
  });
});
