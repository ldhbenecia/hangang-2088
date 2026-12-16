import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import { buildInfra } from '../src/infra/build';
import { bridgeFrame, pierStations } from '../src/infra/bridgeFrame';
import { infraColors } from '../src/infra/colors';
import { DOUBLE_DECK, doubleDeckRange, doubleDeckSpan } from '../src/infra/doubleDeck';
import { deckRings, hwPath } from '../src/infra/highways';
import { MeshData } from '../src/infra/mesh';
import { RETROFIT, gantrySpan, retrofitOf } from '../src/infra/retrofit';

describe('infra: retrofit', () => {
  it('names only real bridges and drops gantries where a deck arch or lower deck sits', () => {
    const ids = new Set(LAYOUT.bridges.map((b) => b.id));
    for (const id of Object.keys(RETROFIT)) expect(ids.has(id), id).toBe(true);
    const gantries = LAYOUT.bridges.filter((b) => retrofitOf(b).gantry !== null);
    expect(gantries.length).toBeGreaterThanOrEqual(3);
    for (const b of gantries) {
      const f = bridgeFrame(b);
      const [s0, s1] = gantrySpan(b, f, retrofitOf(b).gantry ?? 0);
      expect(s1 - s0).toBeGreaterThan(10);
      const ends = [-f.spanHalf, ...pierStations(b, f), f.spanHalf];
      expect(ends).toContain(s0);
      expect(ends).toContain(s1);
    }
  });

  it('puts one straight, level freight deck on 강변북로 away from the bridges', () => {
    const paths = LAYOUT.highways.map((hw) => hwPath(hw));
    const path = paths.find((p) => p.hw.id === DOUBLE_DECK.highway)!;
    const rings = deckRings(path, paths);
    const range = doubleDeckRange(path, rings, paths, LAYOUT.bridges);
    expect(range).not.toBeNull();
    const [i0, i1] = range!;
    const a = rings[i0]!;
    const b = rings[i1]!;
    expect(b.s - a.s).toBeGreaterThanOrEqual(DOUBLE_DECK.length);
    expect(Math.abs(b.p[1] - a.p[1])).toBeLessThan(1.5);
  });

  it('keeps median lamps out from under the freight deck', () => {
    const C = infraColors();
    const paths = LAYOUT.highways.map((hw) => hwPath(hw));
    const path = paths.find((p) => p.hw.id === DOUBLE_DECK.highway)!;
    const rings = deckRings(path, paths);
    const span = doubleDeckSpan(paths, LAYOUT.bridges)!;
    expect(span.s1 - span.s0).toBeGreaterThanOrEqual(DOUBLE_DECK.length);
    const lamps = buildInfra(LAYOUT, C).points.filter((q) => q.color === C.lamp);
    expect(lamps.length).toBeGreaterThan(0);
    let near = 0;
    for (const q of lamps) {
      let best = Infinity;
      let s = 0;
      for (const r of rings) {
        const d = Math.hypot(q.p[0] - r.p[0], q.p[2] - r.p[2]);
        if (d < best) [best, s] = [d, r.s];
      }
      if (best < path.hw.width && s > span.s0 && s < span.s1) near++;
    }
    expect(near).toBe(0);
  });

  it('pulse phases stay one per vertex and only on glow', () => {
    const parts = buildInfra(LAYOUT, infraColors());
    for (const m of [parts.concrete, parts.steel, parts.glow]) {
      expect(m.pulses.length).toBe(m.vertexCount);
    }
    expect(parts.glow.pulses.some((p) => p > 0)).toBe(true);
    expect(parts.concrete.pulses.every((p) => p === 0)).toBe(true);
    const m = new MeshData();
    m.withPulse(2, () => m.vertex([0, 0, 0], [0, 1, 0], [1, 1, 1]));
    m.vertex([0, 0, 0], [0, 1, 0], [1, 1, 1]);
    expect(m.pulses).toEqual([2, 0]);
  });
});
