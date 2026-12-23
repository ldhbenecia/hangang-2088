import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import { buildRoads } from '../src/buildings/roadGeo';
import { MARK_CELL, markCell, markCellOrigin } from '../src/buildings/roads';
import { MARK_NEAR, cellDistance, fillIndex, markPlan, pickNear } from '../src/buildings/roadMarks';

describe('road markings near/far', () => {
  const g = buildRoads(LAYOUT);
  const plan = markPlan(g.groups);
  const src = g.getIndex()!.array;
  const sum = (k: 'near' | 'far') => plan.cells.reduce((s, c) => s + c[k][1], 0);

  it('splits dashes and crosswalks into cells with a cheap far band', () => {
    expect(plan.base[0]).toBe(0);
    expect(plan.cells.length).toBeGreaterThan(50);
    expect(plan.base[1] + sum('near') + sum('far')).toBe(src.length);
    expect(sum('far')).toBeLessThan(sum('near') * 0.2);
    expect(plan.base[1] / 3).toBeLessThan(25_000);
  });

  it('fills the index with the near or far version of each cell', () => {
    const out = new Uint32Array(src.length);
    const allFar = fillIndex(
      plan,
      src,
      out,
      plan.cells.map(() => false),
    );
    expect(allFar).toBe(plan.base[1] + sum('far'));
    const allNear = fillIndex(
      plan,
      src,
      out,
      plan.cells.map(() => true),
    );
    expect(allNear).toBe(plan.base[1] + sum('near'));
    expect(Array.from(out.subarray(0, plan.base[1]))).toEqual(
      Array.from(src).slice(0, plan.base[1]),
    );
  });

  it('cell codes round-trip and distance uses the nearest point of the cell', () => {
    const code = markCell(-1234, 567);
    const o = markCellOrigin(code);
    expect(o.x).toBeLessThanOrEqual(-1234);
    expect(o.x + MARK_CELL).toBeGreaterThan(-1234);
    expect(o.z).toBeLessThanOrEqual(567);
    const c = { ...o, near: [0, 0] as [number, number], far: [0, 0] as [number, number] };
    expect(cellDistance(c, -1234, 0, 567)).toBe(0);
    expect(cellDistance(c, o.x - 30, 40, o.z)).toBeCloseTo(50);
  });

  it('keeps a cell near a little past the threshold so it does not flicker', () => {
    const one = {
      base: [0, 0] as [number, number],
      cells: [{ x: 0, z: 0, near: [0, 0] as [number, number], far: [0, 0] as [number, number] }],
    };
    const d = MARK_NEAR * 1.05;
    expect(pickNear(one, -d, 0, 0, [false])[0]).toBe(false);
    expect(pickNear(one, -d, 0, 0, [true])[0]).toBe(true);
    expect(pickNear(one, -MARK_NEAR * 1.2, 0, 0, [true])[0]).toBe(false);
  });
});
