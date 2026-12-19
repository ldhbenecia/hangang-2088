// 글꼴 역할마다 실제로 그리는 글자. scripts/fonts.ts(서브셋)와 tests/neon-fonts.test.ts가 같이 쓴다
import type { Layout } from '../src/city/layout';
import { planStreetProps } from '../src/buildings/streetProps';
import { buildCatalog } from '../src/neon/catalog';
import {
  cellFonts,
  FONT_ROLES,
  SKY_BAND_FONT,
  SKY_COLUMN_FONT,
  STATION_FONT,
  type FontRole,
} from '../src/neon/fonts';
import { KIOSK_NAMES } from '../src/neon/stationSigns';
import { SKY_HOLO_ZONES } from '../src/neon/skyHolo';

export function fontText(L: Layout): Record<FontRole, string> {
  const parts = Object.fromEntries(FONT_ROLES.map((r) => [r, [] as string[]])) as Record<
    FontRole,
    string[]
  >;
  for (const c of buildCatalog(L).cells) {
    const f = cellFonts(c);
    parts[f.text].push(c.text);
    parts[f.sub].push(c.sub);
  }
  for (const p of planStreetProps(L)) if (p.station) parts[STATION_FONT].push(p.station);
  parts[STATION_FONT].push(...KIOSK_NAMES);
  for (const z of SKY_HOLO_ZONES) {
    parts[SKY_COLUMN_FONT].push(z.text);
    if (z.band) parts[SKY_BAND_FONT].push(z.band);
  }
  return Object.fromEntries(FONT_ROLES.map((r) => [r, uniqueChars(parts[r].join(''))])) as Record<
    FontRole,
    string
  >;
}

export function uniqueChars(s: string): string {
  return [...new Set(Array.from(s.replace(/\s/g, '')))].sort().join('');
}
