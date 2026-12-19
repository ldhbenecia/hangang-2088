import { describe, expect, it } from 'vitest';
import {
  CAR_MODELS,
  FLYER_HULLS,
  LITE,
  MODEL_CUTS,
  carModel,
  carModelsGeometry,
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
  it('the shader picks the same model from the seed as carModel', () => {
    const glslModel = (seed: number): number => {
      const b = (seed % 1000) % 100;
      return MODEL_CUTS.filter((c) => c <= b).length;
    };
    for (let seed = 0; seed < 5000; seed += 7) expect(glslModel(seed)).toBe(carModel(seed));
  });

  it('tags every vertex of the merged near mesh with its model, and lights only the lit parts', () => {
    const g = carModelsGeometry();
    const model = g.getAttribute('aModel');
    const lite = g.getAttribute('aLite');
    const seen = new Set<number>();
    let lit = 0;
    for (let i = 0; i < model.count; i++) {
      seen.add(model.getX(i));
      if (lite.getX(i) > 0) lit++;
    }
    expect([...seen].sort((a, b) => a - b)).toEqual(CAR_MODELS.map((_, i) => i));
    expect(lit).toBeGreaterThan(0);
    expect(lit).toBeLessThan(model.count);
    g.dispose();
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

  it('stays within a small triangle budget per vehicle', () => {
    for (const m of CAR_MODELS) expect(faces(m.hulls).length, m.name).toBeLessThanOrEqual(240); // 차체 + LED 띠·지붕 부품
    const all = carModelsGeometry();
    expect(all.getAttribute('position').count / 3).toBeLessThanOrEqual(1400); // 가까운 차 한 대가 도는 정점 수의 상한
    all.dispose();
    expect(faces(FLYER_HULLS).length).toBeLessThanOrEqual(48); // 옛 상자 4개와 같은 수준
  });
});
