import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import { ATLAS_WIDTH, buildCatalog } from '../src/neon/catalog';

describe('neon sign atlas packing', () => {
  const cat = buildCatalog(LAYOUT);

  it('fits four 512 px cells per row and stays well under the 16.7 Mpx canvas limit', () => {
    expect(cat.width).toBe(ATLAS_WIDTH);
    const wide = cat.cells.filter((c) => c.pw === 512);
    const rows = new Map<number, number>();
    for (const c of wide) rows.set(c.py, (rows.get(c.py) ?? 0) + 1);
    expect(Math.max(...rows.values())).toBe(4);
    expect(cat.width * cat.height).toBeLessThan(16e6); // 눈높이 상가 띠·블레이드 셀을 키워 14에서 올림
    const used = cat.cells.reduce((s, c) => s + c.pw * c.ph, 0);
    expect(used / (cat.width * cat.height)).toBeGreaterThan(0.8);
  });

  it('keeps every cell inside the atlas without overlaps', () => {
    for (const c of cat.cells) {
      expect(c.px).toBeGreaterThanOrEqual(0);
      expect(c.py).toBeGreaterThanOrEqual(0);
      expect(c.px + c.pw).toBeLessThanOrEqual(cat.width);
      expect(c.py + c.ph).toBeLessThanOrEqual(cat.height);
    }
    const sorted = [...cat.cells].sort((a, b) => a.py - b.py || a.px - b.px);
    for (let i = 0; i < sorted.length; i++) {
      const a = sorted[i]!;
      for (let j = i + 1; j < sorted.length; j++) {
        const b = sorted[j]!;
        if (b.py >= a.py + a.ph) break;
        const overlap = a.px < b.px + b.pw && b.px < a.px + a.pw && a.py < b.py + b.ph;
        expect(overlap).toBe(false);
      }
    }
  });
});
