import { describe, expect, it } from 'vitest';
import { LAYOUT, buildingsInAabb, zoneAt } from '../src/city/layout';
import { GeoBuilder } from '../src/buildings/builder';
import { SIDEWALK_H } from '../src/buildings/roads';
import { SIZE, planStreetProps } from '../src/buildings/streetProps';
import {
  GLYPH,
  MENUS,
  VENDOR_ZONES,
  emitVendorRow,
  glyphRects,
  planVendors,
} from '../src/buildings/streetVendors';

describe('노점 줄', () => {
  const taken = planStreetProps(LAYOUT).map((p) => {
    const [w, d] = SIZE[p.kind];
    return { x: p.x, z: p.z, r: Math.hypot(w, d) / 2 };
  });
  const rows = planVendors(LAYOUT, taken);

  it('같은 layout은 같은 줄을 내고 번화가에만 선다', () => {
    expect(planVendors(LAYOUT, taken)).toEqual(rows);
    expect(rows.length).toBeGreaterThanOrEqual(10); // 슬롯 seed는 한 난수열에서 차례로 뽑아, 어디서든 도로가 바뀌면 줄 추첨 전체가 다시 섞인다
    for (const r of rows) expect(VENDOR_ZONES.has(zoneAt(r.x, r.z).id)).toBe(true);
    for (const id of ['hongdae', 'jongno'])
      // 동대문은 후보 7곳뿐이라 추첨에 따라 0줄이 된다(진입로 끝 도로 정리 뒤)
      expect(rows.some((r) => zoneAt(r.x, r.z).id === id)).toBe(true);
  });

  it('건물, 앞 소품, 포장마차, 다른 줄과 겹치지 않는다', () => {
    const props = planStreetProps(LAYOUT);
    const stalls = LAYOUT.slots.filter((s) => s.kind === 'pojangmacha');
    for (const r of rows) {
      expect(buildingsInAabb(LAYOUT, r.x - 0.5, r.z - 0.5, r.x + 0.5, r.z + 0.5)).toEqual([]);
      for (const p of props) expect(Math.hypot(p.x - r.x, p.z - r.z)).toBeGreaterThan(1.5);
      for (const s of stalls) expect(Math.hypot(s.x - r.x, s.z - r.z)).toBeGreaterThan(6);
      expect(r.carts === 3 || r.carts === 4).toBe(true);
      const slot = LAYOUT.slots.find((s) => Math.abs(s.y + SIDEWALK_H - r.y) < 1e-9);
      expect(slot).toBeDefined();
    }
    for (let i = 0; i < rows.length; i++) {
      for (let j = i + 1; j < rows.length; j++) {
        const a = rows[i]!;
        const b = rows[j]!;
        expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(30);
      }
    }
  });

  it('지오메트리를 만든다', () => {
    const g = new GeoBuilder(0, 0);
    for (const r of rows) emitVendorRow(g, r);
    expect(g.vertexCount).toBeGreaterThan(0);
  });

  it('메뉴판 점 글자는 모든 점을 겹치지 않게 사각형으로 덮는다', () => {
    for (const word of MENUS) {
      for (const ch of word) {
        const rows = GLYPH[ch];
        expect(rows, ch).toBeDefined();
        if (!rows) continue;
        const hit = rows.map((line) => Array.from(line, () => 0));
        for (const [c, r, w, h] of glyphRects(rows))
          for (let y = r; y < r + h; y++) for (let x = c; x < c + w; x++) hit[y]![x]!++;
        rows.forEach((line, y) =>
          Array.from(line).forEach((d, x) => expect(hit[y]![x]).toBe(d === '#' ? 1 : 0)),
        );
      }
    }
    expect(glyphRects(['##.#', '##.#', '...#'])).toEqual([
      [0, 0, 2, 2],
      [3, 0, 1, 3],
    ]);
  });

  it('조명과 메뉴판을 더해도 수레 하나가 삼각형 260개 안이다', () => {
    const g = new GeoBuilder(0, 0);
    for (const r of rows) emitVendorRow(g, r);
    const tris = (g.build()?.index?.count ?? 0) / 3;
    const carts = rows.reduce((n, r) => n + r.carts, 0);
    expect(tris / carts).toBeLessThan(260);
  });
});
