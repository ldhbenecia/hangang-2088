import { describe, expect, it } from 'vitest';
import { piersOf, type Lane } from '../src/world/ground/bridge';

const deck: Lane = { x: [0, 230], z: [0, 0], y: [20, 20], half: 6 };
const flat = (): number => 5;

describe('piersOf', () => {
  it('spaces the piers along the deck', () => {
    const piers = piersOf(deck, [[0]], [], flat);
    expect(piers.map((p) => p.x)).toEqual([23, 69, 115, 161, 207]);
    expect(piers.every((p) => p.top === 20 && p.dx === 1 && p.dz === 0)).toBe(true);
  });

  it('leaves low decks without piers', () => {
    expect(piersOf(deck, [[0]], [], () => 17)).toEqual([]);
  });

  it('steps aside for a road underneath but not for the deck itself', () => {
    const road: Lane = { x: [69, 69], z: [-50, 50], y: [5, 5], half: 4 };
    const piers = piersOf(deck, [[-4, 4]], [road, deck], flat);
    expect(piers).toHaveLength(5);
    for (const p of piers) expect(Math.abs(p.x - 69)).toBeGreaterThan(road.half + 1);
  });

  it('moves to the edge of the deck above another bridge', () => {
    const under: Lane = { x: [0, 230], z: [6, 6], y: [12, 12], half: 4 };
    const piers = piersOf(deck, [[0], [5], [-5]], [under], flat);
    expect(piers.map((p) => p.feet)).toEqual(Array.from({ length: 5 }, () => [-5]));
  });
});
