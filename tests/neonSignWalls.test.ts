import { describe, expect, it } from 'vitest';
import { LAYOUT, buildingContaining, buildingFaces } from '../src/city/layout';
import { buildCatalog } from '../src/neon/catalog';
import { hasHangul } from '../src/neon/content';
import { Anim, placeSigns } from '../src/neon/placement';
import { wallCatalog } from '../src/neon/signWallCatalog';
import { bladeFrame, cityWallSteps } from '../src/neon/signWallCity';
import { coverWall, emptyWallSigns, type SignWall } from '../src/neon/signWallPlan';
import { HANJA, OLD_NAMES } from './forbiddenPatterns';

const cat = wallCatalog();
const WALL: SignWall = {
  x: 10,
  y: 2,
  z: -5,
  nx: 0,
  nz: 1,
  w: 20,
  h: 24,
  floorH: 3.4,
  groundH: 4.2,
  cover: 1,
  seed: 7,
  zone: 0.4,
  blocked: [{ u0: -3, u1: 3, y0: 8, y1: 12 }],
};
const cover = (w: SignWall) => {
  const out = emptyWallSigns();
  coverWall(w, cat, out);
  return out;
};
const local = (q: { x: number; y: number; w: number; h: number }) => ({
  u0: q.x - WALL.x - q.w / 2,
  u1: q.x - WALL.x + q.w / 2,
  y0: q.y - WALL.y - q.h / 2,
  y1: q.y - WALL.y + q.h / 2,
});

describe('sign wall atlas', () => {
  it('packs every cell inside 2048 x 2048 without overlaps', () => {
    expect(cat.width).toBe(2048);
    expect(cat.height).toBeLessThanOrEqual(2048);
    cat.cells.forEach((a, i) => {
      expect(a.px + a.pw).toBeLessThanOrEqual(cat.width);
      expect(a.py + a.ph).toBeLessThanOrEqual(cat.height);
      for (const b of cat.cells.slice(i + 1))
        expect(
          a.px < b.px + b.pw && b.px < a.px + a.pw && a.py < b.py + b.ph && b.py < a.py + a.ph,
        ).toBe(false);
    });
  });

  it('writes Korean only, no hanja and no old names', () => {
    for (const c of cat.cells) {
      if (c.text) expect(hasHangul(c.text), c.text).toBe(true);
      expect(`${c.text} ${c.sub}`).not.toMatch(HANJA);
      expect(`${c.text} ${c.sub}`).not.toMatch(OLD_NAMES);
    }
  });
});

describe('coverWall', () => {
  const out = cover(WALL);
  const flats = out.quads.filter((q) => q.nz === 1 && q.anim !== Anim.strip);

  it('gives the same signs for the same wall', () => {
    expect(cover(WALL)).toEqual(out);
    expect(cover({ ...WALL, seed: 8 })).not.toEqual(out);
  });

  it('covers a good part of the wall above the ground floor', () => {
    const area = flats.reduce((a, q) => a + q.w * q.h, 0);
    expect(area / (WALL.w * (WALL.h - WALL.groundH) - 24)).toBeGreaterThan(0.35);
  });

  it('stays on the wall, above the ground floor, off blocked rects and off each other', () => {
    const rects = flats.map(local);
    rects.forEach((r, i) => {
      expect(r.u0).toBeGreaterThanOrEqual(-WALL.w / 2);
      expect(r.u1).toBeLessThanOrEqual(WALL.w / 2);
      expect(r.y0).toBeGreaterThanOrEqual(WALL.groundH);
      expect(r.y1).toBeLessThanOrEqual(WALL.h);
      for (const o of [...WALL.blocked, ...rects.slice(i + 1)])
        expect(r.u0 < o.u1 && o.u0 < r.u1 && r.y0 < o.y1 && o.y0 < r.y1).toBe(false);
    });
  });

  it('prints projecting signs on both sides of a box', () => {
    const sides = out.quads.filter((q) => Math.abs(q.nx) === 1);
    expect(sides.length).toBeGreaterThan(2);
    expect(sides.filter((q) => q.nx === 1).length).toBe(sides.length / 2);
  });

  it('leaves a low or bare wall alone', () => {
    expect(cover({ ...WALL, h: 5 }).quads).toHaveLength(0);
    expect(cover({ ...WALL, cover: 0 }).quads).toHaveLength(0);
  });
});

describe('city sign walls', () => {
  const faces = LAYOUT.buildings.map((b) => buildingFaces(b));
  const P = placeSigns(LAYOUT, faces, buildCatalog(LAYOUT));
  const steps = cityWallSteps(LAYOUT, faces, P, [], cat);
  let r = steps.next();
  while (!r.done) r = steps.next();
  const chunks = r.value;
  const quads = chunks.flatMap((c) => c.quads);

  it('adds signs within the instance budget', () => {
    expect(quads.length).toBeGreaterThan(20000);
    expect(quads.length).toBeLessThan(60000);
  });

  it('never puts a sign centre or edge inside a building', () => {
    let inside = 0;
    for (const q of quads)
      for (const a of [-0.49, 0, 0.49])
        if (buildingContaining(LAYOUT, q.x + q.nz * a * q.w, q.y, q.z - q.nx * a * q.w) !== null)
          inside++;
    expect(inside).toBe(0);
  });

  it('keeps under 5% of the signs dead', () => {
    const signs = quads.filter((q) => q.anim !== Anim.strip);
    expect(signs.filter((q) => q.dim === 0).length / signs.length).toBeLessThan(0.05);
  });

  it('frames an old projecting sign on all four edges', () => {
    const bars = bladeFrame({ x: 0, y: 5, z: 0, nx: 1, nz: 0, w: 1, h: 4 });
    expect(bars.map((b) => [b.x, b.y, b.z])).toEqual([
      [0, 3, 0],
      [0, 5, 0.5],
      [0, 7, 0],
      [0, 5, -0.5],
    ]);
  });

  it('bounds every sign of a chunk by its sphere', () => {
    for (const c of chunks)
      for (const q of [...c.quads, ...c.glows])
        expect(
          Math.hypot(q.x - c.x, q.y - c.y, q.z - c.z) + Math.hypot(q.w, q.h) / 2,
        ).toBeLessThanOrEqual(c.r + 1e-6);
  });
});
