import { describe, expect, it } from 'vitest';
import { bakeSearch, bridgesOf, mergeSpots, searchName } from '../scripts/world/search';
import type { Spot } from '../scripts/world/search';
import { TILE_SIZE, unproject } from '../src/world/format';
import { sampleTile } from '../src/world/format/sample';

const spot = (name: string, x: number, size: number): Spot => ({
  kind: 'complex',
  name,
  en: '',
  box: [x - size, 0, x + size, size],
  at: [x, 10, 0],
  size,
});

describe('search names', () => {
  it('drops block numbers and words that name nothing', () => {
    expect(searchName('이든하우스 B동')).toBe('이든하우스');
    expect(searchName('현대아파트 102동')).toBe('현대아파트');
    for (const name of ['102동', '9-20', 'B', '가동', '3단지', '본관', '화장실']) {
      expect(searchName(name)).toBe('');
    }
    for (const name of [
      '63빌딩',
      '관정빌딩',
      '신사동',
      '파크원 타워1',
      'SK서린빌딩',
      '목동',
      'KT',
    ]) {
      expect(searchName(name)).toBe(name);
    }
  });

  it('joins the blocks of one complex and keeps far namesakes apart', () => {
    const merged = mergeSpots([spot('현대', 0, 30), spot('현대', 600, 30), spot('현대', 300, 40)]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ at: [300, 10, 0], box: [-30, 0, 630, 40] });
    expect(mergeSpots([spot('현대', 0, 30), spot('현대', 900, 30)])).toHaveLength(2);
  });
});

describe('search file', () => {
  const place = (name: string, x: number) => ({ name, nameEn: '', x, z: 100, border: [] });
  const [a, b] = [unproject(100, 100), unproject(300, 100)];
  const tags = { man_made: 'bridge', name: '보기교' };
  const bridges = bridgesOf({
    nodes: new Map([
      [1, a],
      [2, b],
    ]),
    ways: new Map([[7, { nodes: [1, 2], tags }]]),
    relations: new Map(),
  });
  const search = bakeSearch(
    [sampleTile(0, 0)],
    { districts: [place('가운데구', 100), place('먼구', TILE_SIZE * 3)], dongs: [], river: [] },
    { stations: [{ name: '시청', x: 50, z: 50 }], lines: [] },
    bridges,
    new Set(),
  );

  it('keeps every column the same length with important kinds first', () => {
    const { names, en, kind, x, y, z, size } = search;
    for (const column of [en, kind, x, y, z, size]) expect(column).toHaveLength(names.length);
    expect(kind).toEqual([...kind].sort((p, q) => p - q));
    expect(names.slice(0, 2)).toEqual(['가운데구', '시청역']);
    expect(names).not.toContain('먼구'); // 땅 높이를 모르는 곳
    expect([...x, ...y, ...z, ...size].every(Number.isInteger)).toBe(true);
  });

  it('places a bridge at the middle of its outline', () => {
    const i = search.names.indexOf('보기교');
    expect([search.kinds[search.kind[i] ?? 0], search.x[i], search.size[i]]).toEqual([
      'bridge',
      200,
      100,
    ]);
  });
});
