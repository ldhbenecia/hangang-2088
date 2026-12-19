import { describe, expect, it } from 'vitest';
import { LAYOUT, buildingFaces } from '../src/city/layout';
import { buildCatalog } from '../src/neon/catalog';
import { districtSigns } from '../src/neon/districtRules';
import { placeSigns } from '../src/neon/placement';
import { rowDim } from '../src/neon/wallSigns';

const cat = buildCatalog(LAYOUT);
const P = placeSigns(
  LAYOUT,
  LAYOUT.buildings.map((b) => buildingFaces(b)),
  cat,
);
const zoneOf = (i: number): string => LAYOUT.buildings[i]?.zoneId ?? '';

describe('commercial sign rows', () => {
  it('stack bands floor over floor on low commercial buildings', () => {
    for (const z of ['hongdae', 'jongno']) {
      const bands = P.flats.filter((s) => s.kind === 'band' && zoneOf(s.building) === z);
      const floors = new Map<number, Set<number>>();
      for (const s of bands) {
        const b = LAYOUT.buildings[s.building]!;
        const f = Math.round((s.y0 - b.baseY - b.groundFloorH) / b.floorH);
        floors.set(s.building, (floors.get(s.building) ?? new Set()).add(f));
      }
      const stacked = [...floors.values()].filter((f) => f.size >= 2).length;
      expect(stacked, z).toBeGreaterThan(20);
    }
  });

  it('put a floor directory by the door', () => {
    const dirs = P.flats.filter((s) => s.kind === 'panel' && cat.cells[s.cell]?.kind === 'floors');
    expect(dirs.length).toBeGreaterThan(100);
    for (const s of dirs)
      expect(
        districtSigns(LAYOUT.buildings[s.building]!.district, zoneOf(s.building)).rows,
      ).toBeTruthy();
  });

  it('leave part of each row dark so the wall does not burn white', () => {
    const rows = P.flats.filter(
      (s) => s.dim !== undefined && (s.kind === 'band' || s.kind === 'blade'),
    );
    expect(rows.length).toBeGreaterThan(500);
    const off = rows.filter((s) => s.dim === 0).length / rows.length;
    const half = rows.filter((s) => s.dim! > 0 && s.dim! < 1).length / rows.length;
    expect(off).toBeGreaterThan(0.1);
    expect(half).toBeGreaterThan(0.15);
    expect(rowDim(5)).toBe(1);
  });

  it('keep rows out of residential and office districts', () => {
    for (const s of P.flats) {
      if (s.dim === undefined || (s.kind !== 'band' && s.kind !== 'blade')) continue;
      const b = LAYOUT.buildings[s.building]!;
      expect(['hongdae', 'jongno', 'gangnam']).toContain(b.zoneId);
    }
  });
});
