import { describe, expect, it } from 'vitest';
import type { WorldSubway } from '../src/world/format/subway';
import { LEVELS, planLines, planStations, type LineWorld } from '../src/world/future/lines';
import { rectsOverlap, type Rect } from '../src/world/future/siting';

const world = (o: Partial<LineWorld> = {}): LineWorld => ({
  covers: () => true,
  ground: () => 30,
  street: () => true,
  blocked: () => false,
  ...o,
});
const line = (name: string, path: number[], stops: [number, number][] = []) => ({
  name,
  colour: '#000000',
  routes: [{ loop: false, stops, path }],
});
const subway: WorldSubway = {
  stations: [
    { name: '보기', x: 0, z: 20 },
    { name: '먼 곳', x: 0, z: 700 },
  ],
  lines: [
    line('1호선', [-900, 0, 900, 0], [[0, 0], [1, 1]]), // prettier-ignore
    line('2호선', [0, -900, 0, 900]),
    line('GTX-A', [-900, 90, 900, 90]),
  ],
};

describe('지하철 노선을 따르는 튜브', () => {
  it('땅 위로 올릴 노선만 놓고, 만나는 자리에서만 한 층 넘어간다', () => {
    const [a, b, ...rest] = planLines(subway, world()).map((l) => l.tube);
    expect(rest).toEqual([]);
    expect([a?.name, b?.name]).toEqual(['1호선', '2호선']);
    const ys = (b?.pts ?? []).filter((_, i) => i % 3 === 1);
    expect(Math.max(...ys)).toBeCloseTo(30 + LEVELS[1]);
    expect(ys[0]).toBeCloseTo(30 + LEVELS[0]);
    expect(new Set((a?.pts ?? []).filter((_, i) => i % 3 === 1)).size).toBe(1);
  });

  it('막힌 곳은 옆으로 비켜 지나고, 넓게 막히면 끊는다', () => {
    const only = { ...subway, lines: subway.lines.slice(0, 1) };
    const wall = (d: number) => {
      const box: Rect = { x: 100, z: 0, w: 60, d, rot: 0 };
      return planLines(only, world({ blocked: (r) => rectsOverlap(r, box) }));
    };
    expect(wall(30)).toHaveLength(1);
    expect(wall(400)).toHaveLength(2);
  });

  it('역은 노선의 실제 역에서 가까운 튜브 위에만 선다', () => {
    const list = planStations(planLines(subway, world()), world());
    expect(list.map((s) => [s.name, s.line])).toEqual([['보기', '1호선']]);
  });
});
