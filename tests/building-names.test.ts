import { describe, expect, it } from 'vitest';
import { CORPS } from '../src/city/archetypes';
import { generateLayout } from '../src/city/generate';
import { CITY } from '../src/city/layout';
import { buildCatalog } from '../src/neon/catalog';
import { CORP_EN } from '../src/neon/content';

const L = generateLayout(CITY.seed);
const REAL = new Set(['롯데월드타워', '63빌딩']); // 그 자리에 실제로 선 기업 건물
const HQ = /타워|사옥|본사|센터|빌딩/;

describe('building names', () => {
  it('never names an invented building after a real company', () => {
    for (const b of L.buildings) {
      if (b.tags.landmark && REAL.has(b.tags.name)) continue;
      for (const c of CORPS) {
        if (b.tags.name.includes(c)) expect(b.tags.name, `building ${b.id}`).not.toMatch(HQ);
      }
      if (b.tags.corp) expect(REAL.has(b.tags.name), b.tags.name).toBe(true);
    }
  });

  it('puts company crowns only on their own buildings', () => {
    const cat = buildCatalog(L);
    const corpKeys = new Set<string>(CORPS);
    for (const i of cat.byKind.crown) expect(corpKeys.has(cat.cells[i]!.key)).toBe(false);
    const corpCrowns = cat.cells.filter((c) => c.kind === 'crown' && corpKeys.has(c.key));
    for (const c of corpCrowns) expect(L.buildings.some((b) => b.tags.corp === c.key)).toBe(true);
    const megaCrowns = cat.cells.filter(
      (c) =>
        c.kind === 'crown' &&
        Object.values(CORP_EN).some((e) => c.text === e.name && c.sub === e.tag),
    );
    expect(megaCrowns.every((c) => corpKeys.has(c.key))).toBe(true);
  });
});
