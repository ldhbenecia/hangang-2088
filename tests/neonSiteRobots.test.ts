import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import { planClimbers, siteGeometry, skeletonSlabY } from '../src/neon/robotsSite';

describe('외벽·공사장 로봇', () => {
  const climbers = planClimbers(LAYOUT);
  const G = siteGeometry(LAYOUT);

  it('높은 타워 여러 곳에 외벽 로봇이 있고 같은 layout은 같은 배치를 낸다', () => {
    expect(climbers.length).toBeGreaterThan(40);
    expect(planClimbers(LAYOUT)).toEqual(climbers);
    const per = new Map<number, number>();
    for (const c of climbers) per.set(c.face.building, (per.get(c.face.building) ?? 0) + 1);
    for (const n of per.values()) expect(n).toBeLessThanOrEqual(2);
  });

  it('외벽 로봇은 고른 면의 폭과 tier 높이 안에서만 움직인다', () => {
    for (const c of climbers) {
      expect(Math.abs(c.u) + 0.75).toBeLessThan(c.face.width / 2);
      expect(c.y0).toBeGreaterThan(c.face.y0);
      expect(c.y1 + 1.3).toBeLessThan(c.face.y1);
      expect(c.y1).toBeGreaterThan(c.y0);
    }
  });

  it('공사 중인 골조마다 맨 위 슬래브가 tier 안에 있다', () => {
    const skeletons = LAYOUT.buildings.filter((b) => b.archetype === 'skeleton');
    expect(skeletons.length).toBeGreaterThan(0);
    for (const b of skeletons) {
      const y = skeletonSlabY(b);
      const t = b.tiers[0];
      if (y === null || !t) throw new Error('골조 tier 없음');
      expect(y).toBeGreaterThan(t.y0);
      expect(y).toBeLessThan(t.y1);
    }
  });

  it('한 메시 전체가 3만 삼각형 안쪽이고 정점 속성 길이가 맞다', () => {
    expect(G.triangles).toBeLessThanOrEqual(30000);
    const g = G.geometry();
    const n = g.getAttribute('position').count;
    for (const name of ['aCol', 'aGlow', 'aMove', 'aExtra', 'aAxis', 'aPivot'])
      expect(g.getAttribute(name).count).toBe(n);
    for (const v of G.pos) expect(Number.isFinite(v)).toBe(true);
  });
});
