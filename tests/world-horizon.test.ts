import { describe, expect, it } from 'vitest';
import { AreaKind, RoadKind, WIDE_CELL, type WideWorld } from '../src/world/format';
import { meshWide, rasterWide } from '../src/world/wide/raster';

const cols = 8;
const rows = 6;
const world = (over: Partial<WideWorld> = {}): WideWorld => ({
  x0: -256,
  z0: -128,
  cols,
  rows,
  ground: new Int16Array(cols * rows).fill(120),
  built: new Uint8Array(cols * rows),
  height: new Uint8Array(cols * rows),
  peak: new Uint8Array(cols * rows),
  land: new Uint8Array(cols * rows).fill(AreaKind.forest),
  roadKind: new Uint8Array(),
  roadStart: Uint32Array.of(0),
  roadX: new Int16Array(),
  roadZ: new Int16Array(),
  waterRing: Uint32Array.of(0),
  waterStart: Uint32Array.of(0),
  waterX: new Int16Array(),
  waterZ: new Int16Array(),
  ...over,
});
const at = (r: ReturnType<typeof rasterWide>, x: number, y: number): number[] => [
  ...r.data.slice((y * r.width + x) * 4, (y * r.width + x) * 4 + 4),
];

describe('rasterWide', () => {
  it('fills water and leaves the island dry', () => {
    const square = (a: number, b: number): [number[], number[]] => [
      [a, b, b, a],
      [a, a, b, b],
    ];
    const [ox, oz] = square(-128, 192);
    const [ix, iz] = square(0, 64);
    const r = rasterWide(
      world({
        waterRing: Uint32Array.of(0, 2),
        waterStart: Uint32Array.of(0, 4, 8),
        waterX: Int16Array.from([...ox, ...ix]),
        waterZ: Int16Array.from([...oz, ...iz]),
      }),
    );
    expect(at(r, 5, 1)[0]).toBe(255);
    expect(at(r, 8, 4)[0]).toBe(0);
    expect(at(r, 0, 4)[0]).toBe(0);
    expect(at(r, 0, 4)[3]).toBe(255);
  });

  it('draws a road only where it runs', () => {
    const r = rasterWide(
      world({
        roadKind: Uint8Array.of(RoadKind.primary),
        roadStart: Uint32Array.of(0, 2),
        roadX: Int16Array.of(-256, 256),
        roadZ: Int16Array.of(-48, -48),
      }),
    );
    expect(at(r, 7, 2)[1]).toBeGreaterThan(180);
    expect(at(r, 7, 5)[1]).toBe(0);
  });
});

describe('meshWide', () => {
  it('faces up and puts samples at the cell centres', () => {
    const m = meshWide(world());
    expect([...m.position.slice(0, 3)]).toEqual([-256 + WIDE_CELL / 2, 12, -128 + WIDE_CELL / 2]);
    const [a, b, c] = [...(m.parts.find((p) => p.index.length > 0)?.index.slice(0, 3) ?? [])].map(
      (i) => m.position.slice(i * 3, i * 3 + 3),
    );
    const up = (b![2]! - a![2]!) * (c![0]! - a![0]!) - (b![0]! - a![0]!) * (c![2]! - a![2]!);
    expect(up).toBeGreaterThan(0);
    expect(m.normal[1]).toBe(127);
    const quads = m.parts.reduce((n, p) => n + p.index.length / 6, 0);
    const xs = new Set([...m.position].filter((_, i) => i % 3 === 0));
    const zs = new Set([...m.position].filter((_, i) => i % 3 === 2));
    expect(quads).toBe((xs.size - 1) * (zs.size - 1));
  });
});
