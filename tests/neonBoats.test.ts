import { describe, expect, it } from 'vitest';
import { LAYOUT, islandAt, waterSignedDistance } from '../src/city/layout';
import { bridgeFrame, lowerDeckY, pierStations } from '../src/infra/bridges';
import { riverSites } from '../src/infra/riverworks';
import { BOAT_SIZE, ROUTES, boatParts, boatPaths, planBoats } from '../src/neon/boats';
import { pathPoint, type Path } from '../src/neon/lanes';

const paths = boatPaths(LAYOUT);
const boats = planBoats(paths);
const widest = (path: number): number =>
  Math.max(...boats.filter((b) => b.path === path).map((b) => BOAT_SIZE[b.kind].wid)) / 2;
const walk = (p: Path, f: (x: number, z: number) => void): void => {
  const n = Math.ceil(p.length / 3);
  for (let i = 0; i < n; i++) {
    const q = pathPoint(p, i / n);
    f(q.x, q.z);
  }
};

const REACH = { pier: 17, deck: 13, stage: 57, pool: 45 } as const; // m, 물가에서 물 쪽으로 나온 거리(infra/riverworks)

describe('한강의 배', () => {
  it('뱃길은 둔치와 섬에서 떨어져 물 위로만 간다', () => {
    paths.forEach((p, i) => {
      const half = widest(i);
      walk(p, (x, z) => {
        expect(waterSignedDistance(x, z), `${p.id} ${x.toFixed()},${z.toFixed()}`).toBeLessThan(
          -half - 6,
        );
        for (let k = 0; k < 8; k++) {
          const a = (k / 8) * Math.PI * 2;
          const r = half + 6;
          expect(
            islandAt(x + Math.cos(a) * r, z + Math.sin(a) * r),
            `${p.id} ${x.toFixed()},${z.toFixed()}`,
          ).toBeNull();
        }
      });
    });
  });

  it('다리는 교각 사이로 지나고 잠수교 밑은 낮은 배만 지난다', () => {
    let crossings = 0;
    for (const b of LAYOUT.bridges) {
      const f = bridgeFrame(b);
      const low = lowerDeckY(b);
      paths.forEach((p, i) => {
        const half = widest(i);
        walk(p, (x, z) => {
          const across = (x - f.mid[0]) * f.v[0] + (z - f.mid[2]) * f.v[2];
          const s = (x - f.mid[0]) * f.u[0] + (z - f.mid[2]) * f.u[2];
          if (Math.abs(across) > b.width / 2 + 4 || Math.abs(s) > f.spanHalf) return;
          crossings++;
          for (const q of pierStations(b, f))
            expect(Math.abs(s - q), `${b.id} ${p.id} ${s.toFixed()}`).toBeGreaterThan(half + 5);
          const clear = (low ?? b.deckY) - LAYOUT.river.waterY - 2;
          for (const boat of boats.filter((q) => q.path === i))
            expect(BOAT_SIZE[boat.kind].top, `${b.id} ${boat.kind}`).toBeLessThan(clear);
        });
      });
    }
    expect(crossings).toBeGreaterThan(50);
  });

  it('수상 시설과 세빛섬을 비켜 간다', () => {
    const sites = riverSites(LAYOUT);
    const sebit = LAYOUT.landmarks.find((l) => l.id === 'banpo-floating')!;
    paths.forEach((p, i) => {
      const half = widest(i);
      walk(p, (x, z) => {
        for (const s of sites) {
          const dx = x - s.edge[0];
          const dz = z - s.edge[2];
          const a = Math.abs(dx * s.along[0] + dz * s.along[2]);
          const d = dx * s.out[0] + dz * s.out[2];
          expect(
            a < 45 && d < REACH[s.kind] + half + 3,
            `${p.id} ${s.kind} ${x.toFixed()},${z.toFixed()} d${d.toFixed()}`,
          ).toBe(false);
        }
        expect(Math.hypot(x - sebit.x, z - sebit.z)).toBeGreaterThan(60);
      });
    });
  });

  it('같은 고리의 배는 같은 빠르기로 떨어져 다닌다', () => {
    ROUTES.forEach((r, i) => {
      const L = paths[i]!.length;
      const at = boats
        .filter((b) => b.path === i)
        .map((b) => b.u0 * L)
        .sort((a, b) => a - b);
      expect(at).toHaveLength(r.boats.length);
      at.forEach((x, k) => {
        const next = k + 1 < at.length ? at[k + 1]! : at[0]! + L;
        expect(next - x).toBeGreaterThan(150);
      });
    });
  });

  it('적어 둔 크기가 모양과 맞는다', () => {
    for (const kind of ['cruise', 'cargo', 'taxi'] as const) {
      const hulls = boatParts(kind).flatMap((p) => p.hulls);
      expect(
        Math.max(
          ...hulls.map(
            (h) => h.base + h.hgt * Math.max(...h.stations.map((s) => s.lift + s.h * (1 - s.lift))),
          ),
        ),
      ).toBeLessThanOrEqual(BOAT_SIZE[kind].top + 0.3);
      expect(Math.max(...hulls.map((h) => 2 * Math.abs(h.z ?? 0) + h.wid))).toBeLessThanOrEqual(
        BOAT_SIZE[kind].wid + 0.1,
      );
    }
  });
});
