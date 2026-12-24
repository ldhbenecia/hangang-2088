import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import {
  INCHEON_BRIDGE,
  METRO_CLUSTERS,
  buildMetroArrays,
  metroTriangles,
  planMetro,
  signRuns,
} from '../src/terrain/metroPlan';
import { ridgeProfile } from '../src/terrain/shape';

const ridge = (id: string) => {
  const r = LAYOUT.ridges.find((q) => q.id === id);
  if (!r) throw new Error(id);
  return r;
};

describe('수도권 원경', () => {
  const plan = planMetro(LAYOUT.ridges);
  const near = ridge('ridge-near');
  const mid = ridge('ridge-mid');

  it('같은 시드는 같은 원경을 낸다', () => {
    expect(planMetro(LAYOUT.ridges)).toEqual(plan);
  });

  it('모든 동이 near와 mid 능선 사이에 서고 near 능선 위로 솟는다', () => {
    const towers = METRO_CLUSTERS.reduce((n, c) => n + c.count, 0);
    expect(plan.boxes.length).toBe(towers + 4);
    for (const b of plan.boxes) {
      const r = Math.hypot(b.x, b.z);
      expect(r).toBeGreaterThan(near.radius + 50);
      expect(r).toBeLessThan(mid.radius - 50);
      const hidden = (ridgeProfile(near, Math.atan2(b.z, b.x)) * r) / near.radius;
      expect(b.h).toBeGreaterThan(hidden + 19);
    }
  });

  it('도시마다 가장자리가 가운데보다 낮고 성겨 성벽처럼 고르지 않다', () => {
    let from = 0;
    for (const c of METRO_CLUSTERS) {
      const mine = plan.boxes.slice(from, from + c.count);
      from += c.count;
      const side = (b: { x: number; z: number }): number => {
        const deg = (Math.atan2(b.z, b.x) * 180) / Math.PI + 90 - c.bearing;
        return Math.abs(((((deg + 180) % 360) + 360) % 360) - 180) / c.spread;
      };
      const inner = mine.filter((b) => side(b) < 0.5);
      const outer = mine.filter((b) => side(b) >= 0.5);
      const top = (bs: typeof mine): number => Math.max(...bs.map((b) => b.h));
      expect(inner.length, c.name).toBeGreaterThan(outer.length);
      expect(outer.length, c.name).toBeGreaterThan(0);
      expect(top(inner), c.name).toBeGreaterThan(top(outer));
    }
  });

  it('삼각형 3만 개 안', () => {
    expect(metroTriangles(plan)).toBeLessThanOrEqual(30_000);
    const a = buildMetroArrays(plan);
    expect(a.index.length / 3).toBe(metroTriangles(plan));
    const nv = a.position.length / 3;
    expect(a.metro.length).toBe(nv * 3);
    expect(Math.max(...a.index)).toBe(nv - 1);
    expect(a.position.every(Number.isFinite)).toBe(true);
  });

  it('판교 옥상 글자는 도심에서 왼쪽에서 오른쪽으로 읽힌다', () => {
    expect(signRuns('K').length).toBe(13);
    const pangyo = METRO_CLUSTERS.find((c) => c.name === 'pangyo');
    const runs = signRuns('KAKAO').length + signRuns('NAVER').length;
    expect(pangyo?.sign).toEqual(['KAKAO', 'NAVER']);
    const signs = plan.glyphs.slice(0, runs);
    const first = signs[0];
    const kakaoEnd = signs[signRuns('KAKAO').length - 1];
    if (!first || !kakaoEnd) throw new Error('no glyphs');
    const r = Math.hypot(first.x, first.z);
    const right = (g: { x: number; z: number }): number => (-first.z * g.x + first.x * g.z) / r;
    expect(right(kakaoEnd)).toBeGreaterThan(right(first));
  });

  it('near와 mid 능선 사이를 땅 고리가 메우고 동 밑동에 연무를 얹지 않는다', () => {
    const g = plan.ground;
    if (!g) throw new Error('no ground');
    expect(g.r0).toBeGreaterThan(near.radius);
    expect(g.r1).toBeLessThan(mid.radius);
    for (const b of plan.boxes) {
      const r = Math.hypot(b.x, b.z);
      expect(r).toBeGreaterThan(g.r0);
      expect(r).toBeLessThan(g.r1);
    }
    const a = buildMetroArrays(plan);
    for (let b = 0; b < plan.boxes.length; b++) {
      for (let i = 0; i < 16; i++) expect(a.top[b * 20 + i]).toBe(1); // 동마다 옆면 16정점 뒤 지붕 4정점
    }
  });

  it('판교 옥상 글자 둘은 도심에서 볼 때 겹치지 않는다', () => {
    const k = signRuns('KAKAO').length;
    const n = signRuns('NAVER').length;
    const bear = (g: { x: number; z: number }): number => Math.atan2(g.z, g.x);
    const span = (gs: typeof plan.glyphs): [number, number] => {
      const v = gs.map(bear);
      return [Math.min(...v), Math.max(...v)];
    };
    const [a0, a1] = span(plan.glyphs.slice(0, k));
    const [b0, b1] = span(plan.glyphs.slice(k, k + n));
    expect(a1 < b0 || b1 < a0).toBe(true);
  });

  it('인천대교 주탑마다 조명선과 경고등이 있다', () => {
    const lights = plan.glyphs.filter((g) => g.fog === INCHEON_BRIDGE.fog);
    expect(lights.length).toBe(8);
  });
});
