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
    expect(allFar.end).toBe(plan.base[1] + sum('far'));
    const allNear = fillIndex(
      plan,
      src,
      out,
      plan.cells.map(() => true),
    );
    expect(allNear.end).toBe(plan.base[1] + sum('near'));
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
    const after = (x: number, was: boolean): boolean | undefined => {
      const near = [was];
      pickNear(one, x, 0, 0, near);
      return near[0];
    };
    expect(after(-d, false)).toBe(false);
    expect(after(-d, true)).toBe(true);
    expect(after(-MARK_NEAR * 1.2, true)).toBe(false);
  });

  it('바뀐 칸부터만 채워도 통째로 채운 것과 같다', () => {
    const near = plan.cells.map(() => false);
    const out = new Uint32Array(src.length);
    fillIndex(plan, src, out, near);
    let uploads = 0;
    let saved = 0;
    for (let d = 0; d <= 600; d += 5) {
      const first = pickNear(plan, 400 + d * 0.93, 20, 650 - d * 0.37, near);
      if (first < 0) continue;
      const { from, end } = fillIndex(plan, src, out, near, first);
      const full = new Uint32Array(src.length);
      expect(fillIndex(plan, src, full, near).end).toBe(end);
      expect(out.subarray(0, end).every((v, i) => v === full[i])).toBe(true);
      uploads++;
      saved += from;
    }
    expect(uploads).toBeGreaterThan(5);
    expect(saved).toBeGreaterThan(0);
    expect(pickNear(plan, 958, 20, 428, near)).toBe(-1); // 제자리에서는 다시 올리지 않는다
  });
});
