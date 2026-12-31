import { describe, expect, it } from 'vitest';
import { createSearch, normalize, placePose } from '../src/ux/world/search';
import type { WorldSearch } from '../src/world/format/search';

const rows: [name: string, en: string, kind: string, x: number, size: number][] = [
  ['시청역', 'City Hall', 'station', 0, 0],
  ['강남역', 'Gangnam', 'station', 5000, 0],
  ['종로구', 'Jongno-gu', 'district', 100, 2500],
  ['서울특별시청', 'Seoul City Hall', 'building', 20, 60],
  ['종로타워', 'Jongno Tower', 'building', 300, 132],
  ['종각역', 'Jonggak', 'station', 310, 0],
  ['코엑스', '', 'junction', 600, 60],
  ['코엑스', 'COEX', 'building', 620, 40],
  ['한강대교', 'Hangang Bridge', 'bridge', 400, 1005],
  ['동대문디자인플라자', 'Dongdaemun Design Plaza DDP', 'landmark', 720, 20],
  ['DDP 패션몰', '', 'building', 700, 19],
  ['N서울타워', 'N Seoul Tower', 'building', 900, 236],
  ['Lotte World Tower', '', 'landmark', 1000, 555],
];
const kinds = ['station', 'district', 'building', 'bridge', 'landmark', 'junction'];
const data: WorldSearch = {
  kinds,
  names: rows.map((r) => r[0]),
  en: rows.map((r) => r[1]),
  kind: rows.map((r) => kinds.indexOf(r[2])),
  x: rows.map((r) => r[3]),
  y: rows.map(() => 30),
  z: rows.map(() => 0),
  size: rows.map((r) => r[4]),
};
const search = createSearch(data, (x) => x < 4000);
const names = (q: string): string[] => search(q).map((p) => p.name);

describe('going to a place by name', () => {
  it('puts the exact name first, then names that start with it', () => {
    expect(names('시청')).toEqual(['시청역', '서울특별시청']);
    expect(names('종로')).toEqual(['종로구', '종로타워']);
  });

  it('puts a building before a crossing of the same name', () => {
    expect(search('코엑스').map((p) => p.kind)).toEqual(['building', 'junction']);
  });

  it('matches initials and a syllable that is still being typed', () => {
    expect(names('ㅈㄱ')).toEqual(['종각역']);
    expect(names('종ㄹ')).toEqual(['종로구', '종로타워']);
    expect(names('하')).toEqual(['한강대교']);
    expect(names('하대')).toEqual([]); // 받침은 마지막 글자에서만 빠질 수 있다
  });

  it('ignores spaces, case and split jamo', () => {
    expect(names('n 서울 타워')).toEqual(['N서울타워']);
    expect(names('종각'.normalize('NFD'))).toEqual(['종각역']);
    expect(normalize('을지로 3가')).toBe('을지로3가');
  });

  it('finds English names', () => {
    expect(names('jongno')).toEqual(['종로구', '종로타워']);
    expect(names('tower')).toEqual(['종로타워', 'N서울타워', 'Lotte World Tower']);
    expect(names('LOTTE w')).toEqual(['Lotte World Tower']);
  });

  it('finds a short name inside the English one', () => {
    expect(names('ddp')).toEqual(['동대문디자인플라자', 'DDP 패션몰']);
  });

  it('leaves out places without tiles and empty queries', () => {
    expect(names('강남')).toEqual([]);
    expect(names(' ')).toEqual([]);
  });

  it('stands back by the size of the place, on the side it was seen from', () => {
    const from = { position: { x: 0, y: 100, z: 50 }, target: { x: 0, y: 0, z: 0 } };
    const tower = placePose(search('종로타워')[0]!, from);
    const gu = placePose(search('종로구')[0]!, from);
    expect(tower.position.x).toBeCloseTo(300);
    expect(tower.position.z).toBeGreaterThan(100);
    expect(gu.position.y).toBeGreaterThan(tower.position.y);
  });
});
