import { describe, expect, it } from 'vitest';
import {
  CAR_MODELS,
  FLYER_HULLS,
  LITE,
  carModel,
  carGeometry,
  hullGeometry,
  modelSize,
  type HullSpec,
} from '../src/neon/vehicleModels';

function faces(specs: readonly HullSpec[]) {
  const g = hullGeometry(specs);
  const p = g.getAttribute('position');
  const n = g.getAttribute('normal');
  const glass = g.getAttribute('aGlass');
  const out: { c: [number, number, number]; n: [number, number, number]; glass: number }[] = [];
  for (let i = 0; i < p.count; i += 3) {
    const c: [number, number, number] = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      c[0] += p.getX(i + k) / 3;
      c[1] += p.getY(i + k) / 3;
      c[2] += p.getZ(i + k) / 3;
    }
    out.push({ c, n: [n.getX(i), n.getY(i), n.getZ(i)], glass: glass.getX(i) });
  }
  g.dispose();
  return out;
}

describe('2088 vehicle models', () => {
  it('바퀴는 노면에 닿고 차체 밖으로 3 cm 넘게 나오지 않으며 앞뒤 끝 안쪽에 있다', () => {
    for (const m of CAR_MODELS) {
      const g = carGeometry(m);
      const p = g.getAttribute('position');
      const n = g.getAttribute('normal');
      const w = g.getAttribute('aWheel');
      const lite = g.getAttribute('aLite');
      const size = modelSize(m);
      let low = Infinity;
      let lit = 0;
      for (let i = 0; i < p.count; i++) {
        if (lite.getX(i) > 0 && lite.getX(i) < LITE.tire) lit++;
        if (w.getZ(i) === 0) continue;
        low = Math.min(low, p.getY(i));
        expect(Math.hypot(p.getX(i) - w.getX(i), p.getY(i) - w.getY(i))).toBeLessThan(
          w.getZ(i) + 1e-6,
        );
        expect(Math.abs(p.getZ(i))).toBeLessThan(m.hulls[0]!.wid / 2 + 0.03);
        expect(Math.abs(p.getX(i))).toBeLessThan(size.len / 2);
        if (i % 3) continue;
        const e = [1, 2].map((k) =>
          [0, 1, 2].map((c) => p.getComponent(i + k, c) - p.getComponent(i, c)),
        );
        const [a, b] = e as [number[], number[]];
        const cross = [
          a[1]! * b[2]! - a[2]! * b[1]!,
          a[2]! * b[0]! - a[0]! * b[2]!,
          a[0]! * b[1]! - a[1]! * b[0]!,
        ];
        expect(
          cross[0]! * n.getX(i) + cross[1]! * n.getY(i) + cross[2]! * n.getZ(i),
          m.name,
        ).toBeGreaterThan(0);
      }
      expect(low).toBeGreaterThanOrEqual(-1e-6);
      expect(low).toBeLessThan(0.04);
      expect(lit).toBeGreaterThan(0);
      g.dispose();
    }
  });

  it('gives the 2088 fleet its future vehicles and liveries', () => {
    const names = CAR_MODELS.map((m) => m.name);
    for (const n of ['taxi', 'van', 'double', 'cargo', 'patrol', 'sweeper'] as const)
      expect(names).toContain(n);
    const lites = (n: string): number[] =>
      CAR_MODELS.find((m) => m.name === n)!.hulls.map((h) => h.lite ?? 0);
    expect(lites('patrol')).toEqual(expect.arrayContaining([LITE.patrolRed, LITE.patrolBlue]));
    expect(lites('van')).toContain(LITE.pad);
    expect(lites('sweeper')).toContain(LITE.beacon);
    for (const m of CAR_MODELS)
      expect(lites(m.name)).toEqual(expect.arrayContaining([LITE.head, LITE.tail]));
    expect(modelSize(CAR_MODELS.find((m) => m.name === 'cargo')!).len).toBeCloseTo(10, 0);
  });

  it('splits the 100 share buckets between the car models in the planned ratio', () => {
    expect(CAR_MODELS.reduce((a, m) => a + m.share, 0)).toBe(100);
    const hits = CAR_MODELS.map(() => 0);
    for (let seed = 0; seed < 100_000; seed++) {
      const m = carModel(seed);
      hits[m] = (hits[m] ?? 0) + 1;
    }
    CAR_MODELS.forEach((m, i) => expect((hits[i] ?? 0) / 1000).toBeCloseTo(m.share, 0));
  });

  it('builds closed hulls whose faces point outward, with paint and glass on every car', () => {
    for (const specs of [...CAR_MODELS.map((m) => m.hulls), FLYER_HULLS]) {
      for (const s of specs) {
        const f = faces([s]);
        const mid = s.base + s.hgt / 2;
        const xs = s.stations.map((q) => q.x);
        const cx = (Math.min(...xs) + Math.max(...xs)) / 2; // 부품은 차 가운데에 있지 않다
        for (const { c, n } of f) {
          const out = (c[0] - cx) * n[0] * 0.2 + (c[1] - mid) * n[1] + (c[2] - (s.z ?? 0)) * n[2];
          expect(out).toBeGreaterThan(0);
        }
      }
    }
    for (const m of CAR_MODELS) {
      const f = faces(m.hulls);
      expect(f.some((x) => x.glass > 0)).toBe(true);
      expect(f.filter((x) => x.glass === 0 && x.n[1] > 0.5).length).toBeGreaterThan(0); // 위에서 차체 색이 보인다
    }
  });

  it('버스와 셔틀은 인도 쪽에만 문이 있고 앞에 노선 번호판이 있으며, 붙인 면은 차체 바로 바깥에서 밖을 본다', () => {
    for (const m of CAR_MODELS) {
      const g = carGeometry(m);
      const p = g.getAttribute('position');
      const n = g.getAttribute('normal');
      const lite = g.getAttribute('aLite');
      const count = p.count / 3;
      const kinds = new Set<number>();
      for (let t = 0; t < count; t++) {
        const i = t * 3;
        const kind = lite.getX(i);
        kinds.add(kind);
        if (kind === LITE.door) expect(n.getZ(i), m.name).toBeCloseTo(1);
        if (kind !== LITE.sign && kind !== LITE.door && kind !== LITE.hazard) continue;
        const side = Math.abs(n.getZ(i)) > 0.5;
        const at = side ? p.getZ(i) * n.getZ(i) : p.getX(i) * n.getX(i);
        const xs = m.hulls
          .filter((h) => !h.lite && h.base > 0.1)
          .flatMap((h) => h.stations.map((q) => q.x)); // 청소차의 앞 솔은 뺀다
        const half = side ? m.hulls[0]!.wid / 2 : Math.max(...xs.map((x) => x * n.getX(i)));
        expect(at - half, m.name).toBeGreaterThan(-0.06);
        expect(at - half, m.name).toBeLessThan(0.04);
      }
      const rides = ['bus', 'double', 'shuttle'].includes(m.name);
      expect(kinds.has(LITE.door), m.name).toBe(rides);
      expect(kinds.has(LITE.sign), m.name).toBe(rides);
      g.dispose();
    }
  });

  it('무늬 좌표의 높이는 양쪽 옆면 모두 아래가 0, 위가 1이다', () => {
    for (const m of CAR_MODELS) {
      const g = carGeometry(m);
      const p = g.getAttribute('position');
      const mark = g.getAttribute('aWheel');
      const lite = g.getAttribute('aLite');
      for (let i = 0; i < p.count; i += 3) {
        if (lite.getX(i) < LITE.pane) continue;
        const v = [0, 1, 2].map((k) => [mark.getY(i + k), p.getY(i + k)] as const);
        const low = v.filter(([u]) => u === 0).map(([, y]) => y);
        const high = v.filter(([u]) => u === 1).map(([, y]) => y);
        expect(low.length + high.length).toBe(3);
        expect(Math.min(...high), m.name).toBeGreaterThan(Math.min(...low));
      }
      g.dispose();
    }
  });

  it('stays within a small triangle budget per vehicle', () => {
    for (const m of CAR_MODELS) expect(faces(m.hulls).length, m.name).toBeLessThanOrEqual(240); // 차체 + LED 띠·지붕 부품
    for (const m of CAR_MODELS) {
      const g = carGeometry(m);
      expect(g.getAttribute('position').count / 3, m.name).toBeLessThanOrEqual(600); // 선체, 바퀴 하나에 50, 그늘 10
      g.dispose();
    }
    expect(faces(FLYER_HULLS).length).toBeLessThanOrEqual(48); // 옛 상자 4개와 같은 수준
  });
});
