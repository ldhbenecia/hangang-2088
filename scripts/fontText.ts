// 글꼴 역할마다 그릴 수 있는 글자 전체. 배치(레이아웃)가 아니라 문구와 이름 후보 풀에서 뽑아
// 배치를 바꾸는 PR이 글꼴을 다시 구울 일이 없게 한다. scripts/fonts.ts와 tests/neon-fonts.test.ts가 쓴다
import { readFileSync, readdirSync } from 'node:fs';
import type { Layout } from '../src/city/layout';
import { APT_BRANDS } from '../src/city/archetypes';
import { ZONES } from '../src/city/districts';
import { planStreetProps } from '../src/buildings/streetProps';
import { ZONE_STATIONS } from '../src/buildings/stations';
import { buildCatalog } from '../src/neon/catalog';
import {
  cellFonts,
  DRONE_FONT,
  FONT_ROLES,
  SKY_BAND_FONT,
  SKY_COLUMN_FONT,
  STATION_FONT,
  type FontRole,
} from '../src/neon/fonts';
import { wallCatalog } from '../src/neon/signWallCatalog';
import { KIOSK_NAMES } from '../src/neon/stationSigns';
import { SKY_HOLO_ZONES } from '../src/neon/skyHolo';
import { DRONE_FORMATIONS } from '../src/neon/droneSwarm';
import { decodeTile } from '../src/world/format';
import { shopsOf } from '../src/world/signs/names';

const BASIC = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!#%&'()+,-./:?@"; // 숫자, 영문 대소문자, 간판에 쓸 만한 문장부호(원본 글꼴 일부에 없는 ` ~ ^ 같은 것은 뺀다)

// 레이아웃에서 오는 이름의 후보: 아파트 단지(구역 이름 + 브랜드 + n단지), 역 이름. 탑 크라운은 영어(BASIC)
function layoutPool(): string {
  return [
    ...ZONES.map((z) => z.name),
    ...APT_BRANDS,
    '단지동',
    ...Object.values(ZONE_STATIONS).flat(),
    '여의나루역', // stations.ts의 FALLBACK
  ].join('');
}

function collect(add: (role: FontRole, s: string) => void, L: Pick<Layout, 'buildings'>): void {
  for (const c of buildCatalog(L).cells) {
    const f = cellFonts(c);
    add(f.text, c.text);
    add(f.sub, c.sub);
  }
  for (const c of wallCatalog().cells) {
    add(c.font, c.text + c.sub); // 천 간판은 부제도 본문 글꼴로 쓴다
    add(c.subFont, c.sub);
  }
  add(STATION_FONT, KIOSK_NAMES.join(''));
  add(DRONE_FONT, DRONE_FORMATIONS.filter((k) => k !== 'ring').join(''));
  for (const z of SKY_HOLO_ZONES) {
    add(SKY_COLUMN_FONT, z.text);
    if (z.band) add(SKY_BAND_FONT, z.band);
  }
}

export function fontText(): Record<FontRole, string> {
  const parts = Object.fromEntries(FONT_ROLES.map((r) => [r, BASIC])) as Record<FontRole, string>;
  const add = (r: FontRole, s: string): void => void (parts[r] += s);
  collect(add, { buildings: [] });
  add(STATION_FONT, layoutPool());
  return Object.fromEntries(FONT_ROLES.map((r) => [r, uniqueChars(parts[r])])) as Record<
    FontRole,
    string
  >;
}

// 지금 레이아웃이 실제로 그리는 글자(풀이 빠뜨린 이름 출처가 없는지 테스트가 본다)
export function layoutText(L: Layout): Record<FontRole, string> {
  const parts = Object.fromEntries(FONT_ROLES.map((r) => [r, ''])) as Record<FontRole, string>;
  collect((r, s) => void (parts[r] += s), L);
  for (const p of planStreetProps(L)) if (p.station) parts[STATION_FONT] += p.station;
  return Object.fromEntries(FONT_ROLES.map((r) => [r, uniqueChars(parts[r])])) as Record<
    FontRole,
    string
  >;
}

// 구운 타일에 든 실제 상호의 글자. 타일을 다시 구우면 npm run fonts도 다시 돌린다
export async function placeText(): Promise<string> {
  const dir = 'public/world/v0/tiles/';
  let text = BASIC;
  for (const f of readdirSync(dir)) {
    const tile = await decodeTile(new Uint8Array(readFileSync(dir + f)));
    for (const s of shopsOf(tile)) text += s.text;
  }
  return uniqueChars(text);
}

function uniqueChars(s: string): string {
  return [...new Set(Array.from(s.replace(/\s/g, '')))].sort().join('');
}
