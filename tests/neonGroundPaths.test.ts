import { describe, expect, it } from 'vitest';
import { roadHeight } from '../src/buildings/roads';
import { LAYOUT } from '../src/city/layout';
import type { Road } from '../src/city/types';
import { groundPaths, groundPathSteps, later, type Path } from '../src/neon/lanes';

const flatOf = (p: Path): boolean => p.points.length === 2 && !p.bank;
// 두 점으로 줄인 경로도 견주도록 u에서 잰다
const at = (p: Path, u: number): number[] => {
  const s = u * (p.points.length - 1);
  const i = Math.min(p.points.length - 2, Math.floor(s));
  const [a, b] = [p.points[i], p.points[i + 1]] as [Path['points'][0], Path['points'][0]];
  const f = s - i;
  const bank = (p.bank?.[i] ?? 0) * (1 - f) + (p.bank?.[i + 1] ?? 0) * f;
  return [a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f, a.z + (b.z - a.z) * f, bank];
};

describe('ground paths', () => {
  const height = (x: number, z: number, r: Road): number => roadHeight(r, x, z);
  const paths = groundPaths(LAYOUT.roads, height);

  it('gives flat roads the same path as measuring every sample', () => {
    // 1e-9 m씩 기울이면 어느 면도 한 높이가 아니어서 평평한 길의 지름길을 타지 않는다
    const full = groundPaths(LAYOUT.roads, (x, z, r) => height(x, z, r) + 1e-9 * Math.sin(x + z));
    expect(paths.filter(flatOf).length).toBeGreaterThan(50);
    expect(paths.map((p) => p.id)).toEqual(full.map((p) => p.id));
    let worst = 0;
    paths.forEach((p, i) => {
      const q = full[i] as Path;
      expect({ ...p, points: 0, bank: 0 }).toEqual({ ...q, points: 0, bank: 0 });
      for (let k = 0; k <= 20; k++) {
        const w = at(q, k / 20);
        at(p, k / 20).forEach((v, j) => (worst = Math.max(worst, Math.abs(v - (w[j] as number)))));
      }
    });
    expect(worst).toBeLessThan(1e-6);
  });

  it('gives the same paths when sliced across frames', async () => {
    expect(await later(groundPathSteps(LAYOUT.roads, height), 1)).toEqual(paths);
  });
});
