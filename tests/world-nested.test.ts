import { describe, expect, it } from 'vitest';
import { hiddenOf, isPodium, isTiledRoof, nestingOf } from '../scripts/world/nested';
import type { Outline } from '../scripts/world/nested';
import { BuildingKind, HeightSource } from '../src/world/format';

const M = 32;
const box = (x: number, z: number, w: number, d: number, more: Partial<Outline> = {}): Outline => ({
  rings: [[[x * M, z * M], [(x + w) * M, z * M], [(x + w) * M, (z + d) * M], [x * M, (z + d) * M]]], // prettier-ignore
  part: false,
  hasParts: false,
  area: w * d,
  cx: (x + w / 2) * M,
  cz: (z + d / 2) * M,
  kind: BuildingKind.commercial,
  height: 20,
  source: HeightSource.estimated,
  tags: {},
  ...more,
});
const hidden = (...all: Outline[]) => hiddenOf(nestingOf(all));

describe('buildings drawn inside other buildings', () => {
  const canopy = { kind: BuildingKind.canopy, height: 4 };

  it('reads a roof drawn face by face as one tiled house', () => {
    const house = box(0, 0, 20, 12);
    const faces = [box(0, 0, 20, 4, canopy), box(0, 4, 10, 8, canopy), box(10, 4, 10, 8, canopy)];
    expect(isTiledRoof(house, faces)).toBe(true);
    expect(isTiledRoof(house, faces.slice(0, 1))).toBe(false);
    expect(hidden(house, ...faces)).toEqual(new Set(faces));
  });

  it('hides what a taller building swallows and keeps a tower on its podium', () => {
    const podium = box(0, 0, 60, 60, { height: 16 });
    const shop = box(2, 2, 10, 10, { height: 8 });
    const tower = box(20, 20, 20, 20, { height: 150 });
    const neighbour = box(55, 0, 20, 20, { height: 5 });
    expect(hidden(podium, shop, tower, neighbour)).toEqual(new Set([shop]));
  });

  it('takes an outline of unknown height under a measured tower for a podium', () => {
    const tower = { height: 70, source: HeightSource.tagged };
    expect(isPodium(box(0, 0, 60, 60, { height: 65 }), [box(5, 5, 20, 20, tower)])).toBe(true);
    expect(isPodium(box(0, 0, 60, 60), [box(5, 5, 20, 20, { height: 70 })])).toBe(false);
  });

  it('drops the outline of a walled compound, not the houses in it', () => {
    const wall = box(0, 0, 90, 90, { kind: BuildingKind.traditional, height: 13 });
    const halls = [0, 30, 60].map((x) => box(x + 5, 10, 15, 10, { height: 7 }));
    expect(hidden(wall, ...halls)).toEqual(new Set([wall]));
  });

  it('keeps one of two identical outlines', () => {
    expect(hidden(box(0, 0, 10, 10), box(0, 0, 10, 10)).size).toBe(1);
  });
});
