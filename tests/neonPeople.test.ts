import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { DistrictKind } from '../src/city/types';
import { HERO_MAX, NEAR_MAX, PED_MAX } from '../src/neon/pedestrians';
import { LODS, buildPeople, sewOutfit } from '../src/neon/peopleBodies';
import { decodePeople, encodePeople } from '../src/neon/peopleFormat';
import { ACCENTS, OUTFIT_NAMES, lookOf } from '../src/neon/peopleLook';
import { OUTFITS } from '../src/neon/peopleOutfits';
import { Part, plainKit } from '../src/neon/peopleSewing';

const file = readFileSync('public/assets/life/people.bin');
const buffer = new Uint8Array(file).buffer;
const kits = decodePeople(buffer);
const TRIS = [3700, 1700, 490]; // 단계마다 한 사람의 상한
const seeds = Array.from({ length: 600 }, (_, i) => (i * 0.6180339887) % 1);
// 의수, 의족, 눈의 렌즈, 목과 관자놀이의 포트, 외골격이 있는 차림
const ALTERED = new Set([
  'poncho',
  'hanbok',
  'worker',
  'clubber',
  'punk',
  'suit',
  'bladerunner',
  'cyborg',
  'elder',
]);

describe('2088년의 사람', () => {
  it('구운 몸은 남녀 두 단계이고 다시 담아도 같다', () => {
    expect(kits.length).toBe(2);
    const flat = kits.flatMap((s) => s.flatMap((k) => [k.suit, k.head, k.hands]));
    expect([...encodePeople(flat)]).toEqual([...file]);
  });

  it('실루엣이 12가지 이상이고 배치가 쓰는 이름 순서와 같다', () => {
    expect(OUTFITS.length).toBeGreaterThanOrEqual(12);
    expect(OUTFITS.map((o) => o.name)).toEqual([...OUTFIT_NAMES]);
  });

  it('모든 옷의 모든 단계가 유한한 좌표와 단위 법선으로 되어 있고 삼각형 상한 안이다', () => {
    const total = TRIS.map(
      (t, i) => t * ([HERO_MAX, NEAR_MAX - HERO_MAX, PED_MAX - NEAR_MAX][i] ?? 0),
    );
    expect(total.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(310000);
    for (const o of OUTFITS)
      for (let lod = 0; lod < LODS; lod++) {
        const B = sewOutfit(o, kits[o.female ? 1 : 0]?.[lod] ?? plainKit(), lod);
        const label = `${o.name} ${lod}`;
        expect(B.part.length % 3, label).toBe(0);
        expect(B.part.length / 3, label).toBeLessThanOrEqual(TRIS[lod] ?? 0);
        let bad = 0;
        for (let i = 0; i < B.part.length; i++) {
          const [x = NaN, y = NaN, z = NaN] = B.pos.slice(i * 3, i * 3 + 3);
          const n = Math.hypot(...B.nrm.slice(i * 3, i * 3 + 3));
          if (!(Math.hypot(x, z) < 0.75 && y >= -0.01 && y < 2.2 && Math.abs(n - 1) < 1e-3)) bad++;
        }
        expect(bad, label).toBe(0);
        expect(B.part.includes(Part.glow), label).toBe(true);
      }
  });

  it('에셋이 없어도 같은 옷을 입힌다', () => {
    const t = buildPeople(null);
    expect(t.start.length).toBe(OUTFITS.length);
    expect(t.lods.flat().every(([, n]) => n > 0 && n < 65536)).toBe(true);
    expect(t.data.every(Number.isFinite)).toBe(true);
  });

  it('같은 사람은 늘 같은 차림이고 동네마다 차림이 다르며, 몸을 고친 사람이 셋에 하나쯤이다', () => {
    const share = (kind: DistrictKind): Map<string, number> => {
      const m = new Map<string, number>();
      for (const s of seeds) {
        const l = lookOf(kind, s, true, false);
        expect(lookOf(kind, s, true, false)).toEqual(l);
        expect(l.accent).toBeLessThan(ACCENTS.length);
        const name = OUTFIT_NAMES[l.outfit] ?? '';
        m.set(name, (m.get(name) ?? 0) + 1 / seeds.length);
      }
      return m;
    };
    const [night, office, palace, works] = (
      ['nightlife', 'core', 'palace', 'industrial'] as const
    ).map(share);
    expect(night?.size).toBeGreaterThanOrEqual(12);
    expect(night?.get('trench') ?? 0).toBeLessThan(office?.get('trench') ?? 0);
    expect(palace?.get('hanbok') ?? 0).toBeGreaterThan(0.1);
    expect(works?.get('worker') ?? 0).toBeGreaterThan(0.25);
    for (const m of [night, office]) {
      const altered = [...(m ?? [])].reduce((n, [k, v]) => n + (ALTERED.has(k) ? v : 0), 0);
      expect(altered).toBeGreaterThan(0.25);
      expect(altered).toBeLessThan(0.5);
    }
  });

  it('이웃한 사람끼리 차림이 겹치는 일이 드물다', () => {
    const looks = seeds.map((s) => {
      const l = lookOf('nightlife', s, true, false);
      return `${l.outfit},${l.top}`;
    });
    const same = looks.filter((l, i) => i > 0 && l === looks[i - 1]).length;
    expect(same / looks.length).toBeLessThan(0.05);
  });
});
