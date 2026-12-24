import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import {
  FOUNTAIN_JETS_PER_SIDE,
  fountainJets,
  fountainJetsFromNozzles,
} from '../src/neon/fountain';
import { shareOrder } from '../src/neon/traffic';
import { createRng } from '../src/core/random';
import type { Vehicle } from '../src/neon/lanes';

describe('neon fountains (SEOUL.md 3.3)', () => {
  const jets = fountainJets(LAYOUT.bridges, LAYOUT.river.waterY);
  const fountainBridges = LAYOUT.bridges.filter((b) => b.motif === 'fountain');

  it('line both deck edges of every fountain bridge with a fixed jet count', () => {
    expect(jets).toHaveLength(fountainBridges.length * 2 * FOUNTAIN_JETS_PER_SIDE);
    expect(fountainJets(LAYOUT.bridges, LAYOUT.river.waterY, 0)).toHaveLength(0);
  });

  it('start on the deck edge between the abutments and fall to the water', () => {
    for (const br of fountainBridges) {
      const dx = br.b.x - br.a.x;
      const dz = br.b.z - br.a.z;
      const span = Math.hypot(dx, dz);
      for (const j of jets) {
        const rx = j.x - br.a.x;
        const rz = j.z - br.a.z;
        const t = (rx * dx + rz * dz) / span;
        const off = (rx * -dz + rz * dx) / span;
        expect(t).toBeGreaterThanOrEqual(0);
        expect(t + j.len).toBeLessThanOrEqual(span + 1e-6);
        expect(Math.abs(Math.abs(off) - (br.width / 2 + 0.3))).toBeLessThan(1e-6);
        expect(Math.sign(off)).toBe(j.side);
        expect(j.y).toBe(br.deckY);
        expect(j.drop).toBeCloseTo(br.deckY - LAYOUT.river.waterY, 6);
        expect(j.reach).toBeGreaterThan(0);
        expect(Number.isFinite(j.phase)).toBe(true);
      }
    }
  });

  it('use infra nozzle lines when given, spraying to the outward side', () => {
    const nozzles = new Map([
      [
        'br-test',
        [
          { a: { x: 0, y: 15.7, z: 0 }, b: { x: 0, y: 15.7, z: 400 }, outward: { x: 1, z: 0 } },
          {
            a: { x: -30, y: 15.7, z: 0 },
            b: { x: -30, y: 15.7, z: 400 },
            outward: { x: -1, z: 0 },
          },
        ],
      ],
    ]);
    const j = fountainJetsFromNozzles(nozzles, -4);
    expect(j).toHaveLength(2 * FOUNTAIN_JETS_PER_SIDE);
    for (const k of j) {
      // Spray direction in the shader: (-along.z, along.x) * side.
      const sx = -k.alongZ * k.side;
      expect(Math.sign(sx)).toBe(k.x > -15 ? 1 : -1);
      expect(k.drop).toBeCloseTo(19.7, 6);
      expect(k.z).toBeGreaterThanOrEqual(0);
      expect(k.z + k.len).toBeLessThanOrEqual(400 + 1e-6);
    }
  });
});

describe('traffic share order', () => {
  const rng = createRng(7);
  const sizes = [1, 1, 2, 3, 5, 40, 60];
  const list: Vehicle[] = sizes.flatMap((n, path) =>
    Array.from({ length: n }, () => ({
      path,
      u0: 0,
      speed: 1,
      dir: 1 as const,
      lane: 0,
      lift: 0,
      seed: rng.next(),
    })),
  );
  const order = shareOrder(list);

  it('keeps every vehicle once', () => {
    expect(new Set(order).size).toBe(list.length);
  });

  it.each([0.4, 0.7])('share %f leaves no path empty and big paths near their share', (share) => {
    const head = order.slice(0, Math.round(list.length * share));
    sizes.forEach((n, path) => {
      const k = head.filter((v) => v.path === path).length;
      expect(k).toBeGreaterThanOrEqual(1);
      if (n >= 40) expect(Math.abs(k - n * share)).toBeLessThanOrEqual(3);
    });
  });
});
