import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { WORLD_FONT_ROLES, FONT_FILES } from '../src/neon/fonts';
import { wallCatalog } from '../src/neon/signWallCatalog';
import type { SignWall } from '../src/world/buildings/types';
import type { WorldTile } from '../src/world/format';
import { QUARTERS, partOf } from '../src/world/rings';
import { bigCount, shareAt } from '../src/world/signs';
import { placeNames, shopsIn, shopsOf, signText, type Shop } from '../src/world/signs/names';
import { coverOf, planTileSigns, type TileSigns } from '../src/world/signs/plan';
import { buildTile } from '../src/world/work';
import { placeText } from '../scripts/fontText';
import { readTiles } from '../scripts/world/bundle';
import { woff2Chars } from './woff2Cmap';

async function myeongdong(): Promise<WorldTile> {
  const tile = (await readTiles('public/world/v0')).find((t) => t.tx === 1 && t.tz === 0);
  if (!tile) throw new Error('no tile 1,0');
  return tile;
}

const WALL: SignWall = {
  x: 100,
  y: 30,
  z: 100,
  nx: 0,
  nz: 1,
  w: 14,
  h: 18,
  floorH: 3.4,
  groundH: 4,
  seed: 0.4,
  mood: 'alley',
  building: 0,
  blocked: [],
  shops: [
    { u0: -6, u1: -1, y0: 3, y1: 3.8 },
    { u0: 0, u1: 6, y0: 3, y1: 3.8 },
  ],
};
const shop = (o: Partial<Shop>): Shop => ({
  text: '온누리약국',
  x: 97,
  z: 98,
  level: 0,
  building: 7,
  seed: 1,
  ...o,
});

describe('shop names', () => {
  it('trims a name to what a sign holds', () => {
    expect(signText('카페 로쏘(Café Rosso)')).toBe('카페 로쏘');
    expect(signText('베티붑 플래그십 서촌점')).toBe('베티붑 플래그십');
    expect(signText('\u6f22\u6c5f 식당')).toBe('');
    expect(signText('gywkqnstlr')).toBe('');
    expect(signText('GS25')).toBe('GS25');
  });

  it('hangs a ground floor shop over its own front and an upper one on its floor', () => {
    const [a, b] = placeNames([shop({}), shop({ level: 2, seed: 2 })], [WALL], [7]);
    expect(a?.rect.y0).toBe(3);
    expect(a?.rect.u1).toBeLessThanOrEqual(-1);
    expect(b?.rect.y0).toBeGreaterThan(WALL.groundH + WALL.floorH);
  });

  it('never overlaps names, blocked parts or the wall edge', () => {
    const blocked = [{ u0: -3, u1: 2, y0: 4, y1: 9 }];
    const many = Array.from({ length: 30 }, (_, i) =>
      shop({ seed: i, level: i % 5, x: 94 + (i % 12) }),
    );
    const got = placeNames(many, [{ ...WALL, blocked }], [7]);
    expect(got.length).toBeGreaterThan(8);
    const all = [...got.map((n) => n.rect), ...blocked];
    all.forEach((p, i) => {
      expect(Math.max(-p.u0, p.u1)).toBeLessThanOrEqual(WALL.w / 2);
      for (const q of all.slice(i + 1))
        expect(p.u0 < q.u1 && q.u0 < p.u1 && p.y0 < q.y1 && q.y0 < p.y1).toBe(false);
    });
  });

  it('leaves out a shop with no wall near it', () => {
    expect(placeNames([shop({ building: 0, x: 200 })], [WALL], [7])).toEqual([]);
  });
});

describe('tile signs', () => {
  let signs: TileSigns;
  let again: TileSigns;
  let shops: Shop[];
  beforeAll(async () => {
    const tile = await myeongdong();
    const b = buildTile(tile, [], 'mid', false).buildings;
    if (!b) throw new Error('no buildings');
    shops = shopsOf(tile);
    const job = { walls: b.signWalls, ids: b.ids, shops };
    signs = planTileSigns(job, wallCatalog());
    again = planTileSigns(job, wallCatalog());
  });

  it('covers Myeongdong with signs and most of its real shop names', () => {
    const quads = signs.chunks.reduce((n, c) => n + c.flat.count, 0);
    const names = signs.names.reduce((n, c) => n + c.names.length, 0);
    expect(quads).toBeGreaterThan(8000);
    expect(quads).toBeLessThan(32000);
    expect(names / shops.length).toBeGreaterThan(0.7);
  });

  it('gives each shop to one quarter of the tile, as the whole tile would', async () => {
    const tile = await myeongdong();
    const whole = buildTile(tile, [], 'mid', false).buildings;
    const seen = QUARTERS.flatMap((q) => {
      const part = partOf(q);
      const b = buildTile(tile, [], 'mid', false, null, part).buildings;
      return b ? shopsIn(shops, b.ids, part) : [];
    });
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.length).toBe(shopsIn(shops, whole?.ids ?? []).length);
  });

  it('is the same every time', () => {
    expect(again).toEqual(signs);
  });

  it('puts the widest signs first and bounds them all', () => {
    for (const c of signs.chunks) {
      const area = (i: number): number =>
        (c.flat.iSize[i * 4] ?? 0) * (c.flat.iSize[i * 4 + 1] ?? 0);
      let out = 0;
      for (let i = 0; i < c.flat.count; i++) {
        if (i > 0 && area(i) > area(i - 1) + 1e-3) out++;
        const [x = 0, y = 0, z = 0] = c.flat.iPos.subarray(i * 3, i * 3 + 3);
        if (Math.hypot(x - c.x, y - c.y, z - c.z) > c.r) out++;
      }
      expect(out).toBe(0);
    }
  });

  it('gathers the light of a wall by color, at most a few per wall', () => {
    expect(signs.lights.length).toBeGreaterThan(100);
    expect(signs.lights.length).toBeLessThan(739 * 4);
    for (const l of signs.lights) expect(Math.max(l.r, l.g, l.b)).toBeLessThanOrEqual(1);
  });

  it('covers a wall more where shops crowd', () => {
    const near = Array.from({ length: 6 }, () => shop({}));
    expect(coverOf(WALL, near)).toBeGreaterThan(coverOf(WALL, []) * 2);
    expect(coverOf({ ...WALL, mood: 'quiet' }, near)).toBeLessThan(0.2);
  });

  it('keeps only the wide signs for a high camera', () => {
    const all = signs.chunks.reduce((n, c) => n + c.flat.count, 0);
    const big = signs.chunks.reduce((n, c) => n + bigCount(c.flat.iSize), 0);
    expect(big).toBeGreaterThan(0);
    expect(big).toBeLessThan(all * 0.15);
  });

  it('draws fewer signs with distance, never none', () => {
    expect(shareAt(100)).toBe(1);
    expect(shareAt(400)).toBeLessThan(shareAt(250));
    expect(shareAt(700)).toBeGreaterThan(0);
  });
});

it('the shop name font has every glyph of the baked tiles (else run npm run fonts)', async () => {
  expect(WORLD_FONT_ROLES).toContain('place');
  const have = woff2Chars(readFileSync(`public/assets/fonts/${FONT_FILES.place.file}`));
  const missing = Array.from(await placeText()).filter((c) => !have.has(c.codePointAt(0) ?? 0));
  expect(missing.join('')).toBe('');
});
