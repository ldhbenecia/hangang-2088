import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Point2 } from '../scripts/world/clip';
import { lineName, pickSections, stationName, trackBetween } from '../scripts/world/subway';
import type { WorldSubway } from '../src/world/format';

describe('subway tags', () => {
  it('names lines and keeps other cities apart', () => {
    const line = (name: string) => lineName({ name });
    expect(line('서울 지하철 2호선 성수지선: 신설동 → 성수')).toBe('2호선');
    expect(line('인천 도시철도 1호선: 계양 → 송도')).toBe('인천 1호선');
    expect(line('인천국제공항철도 일반열차: 서울역 → 인천')).toBe('공항철도');
    expect(line('수도권 광역급행철도 A선: 수서 → 동탄')).toBe('GTX-A');
    expect(line('수인·분당선 급행: 고색 → 왕십리')).toBe('수인·분당선');
    expect(line('KTX')).toBeUndefined();
  });

  it('drops the suffix and the byname of a station', () => {
    expect(stationName({ name: '이촌(국립중앙박물관)' })).toBe('이촌');
    expect(stationName({ name: '시청역' })).toBe('시청');
    expect(stationName({ name: '서울역' })).toBe('서울역');
  });
});

describe('picking sections', () => {
  const trip = (stops: string, loop = false) => ({ stops: stops.split(''), loop });
  const names = (trips: ReturnType<typeof trip>[]) =>
    pickSections(trips).map((s) => s.trip.stops.slice(s.from, s.to + 1).join(''));

  it('keeps each stretch once and a branch from where it leaves', () => {
    expect(names([trip('CBA'), trip('ABCDEF'), trip('ABCXY')])).toEqual(['ABCDEF', 'CXY']);
  });

  it('ignores trips that skip stations and keeps a loop closed', () => {
    expect(names([trip('ABCDEF'), trip('ACF')])).toEqual(['ABCDEF']);
    expect(pickSections([trip('ABCDEA', true)])[0]?.loop).toBe(true);
  });
});

describe('track between stations', () => {
  const points: Point2[] = [[0, 0], [50, 30], [100, 0], [5000, 0]]; // prettier-ignore
  const at = (node: number) => points[node] ?? [0, 0];

  it('follows the rails and falls back to a straight line where they are missing', () => {
    const edges = new Map([[0, [1]], [1, [0, 2]], [2, [1]]]); // prettier-ignore
    expect(trackBetween(0, 2, edges, at)).toEqual([0, 1, 2]);
    expect(trackBetween(0, 3, edges, at)).toEqual([0, 3]);
  });
});

describe('committed subway', () => {
  const { stations, lines } = JSON.parse(
    readFileSync('public/world/v0/subway.json', 'utf8'),
  ) as WorldSubway;
  const stopsOf = (line: string) =>
    (lines.find((l) => l.name === line)?.routes ?? []).map((r) =>
      r.stops.map(([station]) => stations[station]!.name),
    );

  it('runs line 2 around the city in order', () => {
    const [loop = [], ...branches] = stopsOf('2호선');
    expect(loop).toHaveLength(43);
    expect(loop.join(' ')).toContain('강남 역삼 선릉 삼성 종합운동장 잠실새내 잠실');
    expect(branches).toHaveLength(2);
  });

  it('puts every stop on its track near its station', () => {
    for (const { routes } of lines) {
      for (const { stops, path } of routes) {
        let last = -1;
        for (const [station, vertex] of stops) {
          const { x, z } = stations[station]!;
          expect(vertex).toBeGreaterThan(last);
          last = vertex;
          expect(Math.hypot(path[vertex * 2]! - x, path[vertex * 2 + 1]! - z)).toBeLessThan(450);
        }
        expect(last * 2).toBeLessThan(path.length);
      }
    }
  });
});
