import { describe, expect, it } from 'vitest';
import { LAYOUT, RIVER, isNorthOfRiver, onBridge, surfaceHeight } from '../src/city/layout';
import { parkBenches } from '../src/buildings/riverPlan';
import { infraColors } from '../src/infra/colors';
import { createParts } from '../src/infra/parts';
import { buildRiverPark, onGreen, parkBusy, planRiverPark, thin } from '../src/infra/riverPark';

describe('한강공원의 나무와 그늘막', () => {
  const plan = planRiverPark(LAYOUT);
  const of = (k: string) => plan.greens.filter((g) => g.kind === k);

  it('산책로를 따라 가로수가 이어지고 그늘막, 앉음 계단, 자전거 거치대가 있다', () => {
    expect(of('tree').length).toBeGreaterThan(200);
    expect(of('shade').length).toBeGreaterThan(20);
    expect(of('stand').length).toBeGreaterThan(15);
    expect(of('rack').length).toBeGreaterThan(8);
  });

  it('둔치의 평평한 땅에 서고 길, 다리, 벤치, 매점과 겹치지 않는다', () => {
    const benches = parkBenches(LAYOUT);
    const walks = plan.paths.flatMap((p) => p.pts.map((q) => ({ q, half: p.width / 2 })));
    for (const g of plan.greens) {
      const [x, , z] = g.p;
      expect(surfaceHeight(x, z)).toBeCloseTo(RIVER.parkY, 2);
      expect(onBridge(LAYOUT.bridges, { x, z }, 0)).toBe(false);
      const deep = g.kind === 'tree' ? 0.3 : g.kind === 'rack' ? 0.4 : 2.2; // 길 쪽으로 차지하는 깊이
      const gap = Math.min(...walks.map(({ q, half }) => Math.hypot(q[0] - x, q[2] - z) - half));
      expect(gap).toBeGreaterThan(deep);
      expect(Math.min(...benches.map((b) => Math.hypot(b.x - x, b.z - z)))).toBeGreaterThan(1.2);
      for (const i of plan.items)
        if (i.kind === 'kiosk') expect(Math.hypot(i.p[0] - x, i.p[2] - z)).toBeGreaterThan(6);
    }
  });

  it('제방과 자전거 도로 사이에도 나무가 이어진다', () => {
    const bikes = plan.paths.filter((p) => p.kind === 'bike' && p.pts.length > 40);
    expect(bikes.length).toBeGreaterThan(0);
    for (const b of bikes) {
      const trees = of('tree').filter((t) =>
        b.pts.some((q) => Math.hypot(q[0] - t.p[0], q[2] - t.p[2]) < 14),
      );
      expect(trees.length).toBeGreaterThan(b.pts.length / 8); // 평균 64 m에 하나보다 촘촘하다
    }
  });

  it('거점은 다른 구간보다 촘촘하고 매점 간판 앞은 비어 있다', () => {
    const at = (g: { p: readonly number[] }, hub: boolean): boolean =>
      ([-1, 1] as const).some(
        (s) => isNorthOfRiver(g.p[0]!, g.p[2]!) === s < 0 && parkBusy(g.p[0]!, s) > 0.15 === hub,
      );
    const share = (xs: readonly { p: readonly number[] }[]): number =>
      xs.filter((g) => at(g, true)).length / xs.length;
    const pts = plan.paths
      .filter((p) => p.kind === 'bike')
      .flatMap((p) => p.pts.map((q) => ({ p: q })));
    expect(share(plan.greens)).toBeGreaterThan(share(pts) * 1.5);
    for (const k of plan.items.filter((i) => i.kind === 'kiosk'))
      for (const t of of('tree')) {
        const [dx, dz] = [t.p[0] - k.p[0], t.p[2] - k.p[2]];
        const out = dx * k.out[0] + dz * k.out[2];
        const side = Math.abs(dx * k.along[0] + dz * k.along[2]);
        expect(out > 0 && out < 17 && side < 5).toBe(false);
      }
  });

  it('onGreen은 앉음 계단을 강 방향으로 길게 본다', () => {
    const g = of('stand')[0]!;
    const at = (a: number, d: number): [number, number, number] => [
      g.p[0] + g.along[0] * a + g.out[0] * d,
      g.p[1],
      g.p[2] + g.along[2] * a + g.out[2] * d,
    ];
    expect(onGreen([g], at(6.5, 0), 0.3)).toBe(true);
    expect(onGreen([g], at(0, 3), 0.3)).toBe(false);
  });

  it('합친 길은 원래 중심선에서 벗어나지 않는다', () => {
    for (const { pts } of plan.paths) {
      const line = thin(pts);
      expect(line.length).toBeLessThanOrEqual(pts.length);
      for (const q of pts) {
        const d = line.slice(1).map((b, i) => {
          const a = line[i]!;
          const [dx, dz] = [b[0] - a[0], b[2] - a[2]];
          const t = ((q[0] - a[0]) * dx + (q[2] - a[2]) * dz) / (dx * dx + dz * dz);
          const k = Math.min(1, Math.max(0, t));
          return Math.hypot(q[0] - a[0] - dx * k, q[2] - a[2] - dz * k);
        });
        expect(Math.min(...d)).toBeLessThan(0.07);
      }
    }
  });

  it('나무의 면은 모두 바깥을 본다', () => {
    const P = createParts();
    const one = { ...plan, paths: [], levees: [], items: [] };
    for (const g of [of('tree')[0]!, of('tree').at(-1)!]) {
      one.greens = [g];
      buildRiverPark(LAYOUT, P, infraColors(), one);
    }
    const { positions: v, normals: n, indices: t } = P.concrete;
    for (let i = 0; i < t.length; i += 3) {
      const at = (k: number): number[] => v.slice(t[i + k]! * 3, t[i + k]! * 3 + 3);
      const [a, b, c] = [at(0), at(1), at(2)] as [number[], number[], number[]];
      const u = b.map((q, k) => q - a[k]!);
      const w = c.map((q, k) => q - a[k]!);
      const f = [
        u[1]! * w[2]! - u[2]! * w[1]!,
        u[2]! * w[0]! - u[0]! * w[2]!,
        u[0]! * w[1]! - u[1]! * w[0]!,
      ];
      const m = n.slice(t[i]! * 3, t[i]! * 3 + 3);
      expect(f.reduce((s, q, k) => s + q * m[k]!, 0)).toBeGreaterThan(0);
    }
  });
});
