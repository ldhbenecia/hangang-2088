import { describe, expect, it } from 'vitest';
import { roadHeight } from '../src/buildings/roads';
import { LAYOUT } from '../src/city/layout';
import { RobotMode } from '../src/neon/robots';
import { WAIT, kerbCode, kerbDrop, planStreetLife } from '../src/neon/walkers';

const { walkers, robots } = planStreetLife(LAYOUT);
const roads = new Map(LAYOUT.roads.map((r) => [r.id, r]));
const crossers = [
  ...walkers.filter((w) => w.kind === WAIT),
  ...robots.filter((r) => r.mode === RobotMode.cross && r.road >= 0),
];

describe('횡단보도의 인도 턱', () => {
  it('인도에서는 제 높이로 서고 차도에서만 내려선다', () => {
    const code = kerbCode(1, 10, 2);
    for (const m of [0, 0.5, 0.95, 11.1, 12, 13]) expect(kerbDrop(code, m / 13, 13)).toBe(0);
    for (const m of [1.5, 6, 10.5]) expect(kerbDrop(code, m / 13, 13)).toBeCloseTo(0.12);
    expect(kerbDrop(0, 0.5, 13)).toBe(0); // 도로가 아닌 왕복
  });

  it('건너는 사람과 로봇의 발이 차도에 닿는다', () => {
    expect(crossers.length).toBeGreaterThan(1000);
    let worst = 0;
    for (const { a, b, phase, road } of crossers) {
      const r = roads.get(road);
      if (!r) throw new Error(`도로 ${road} 없음`);
      const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
      const at = (s: number, k: 0 | 1 | 2): number => a[k] + (b[k] - a[k]) * s;
      expect(kerbDrop(phase, 0, len) + kerbDrop(phase, 1, len)).toBe(0);
      for (const s of [0.4, 0.5, 0.6])
        worst = Math.max(
          worst,
          Math.abs(at(s, 1) - kerbDrop(phase, s, len) - roadHeight(r, at(s, 0), at(s, 2))),
        );
    }
    expect(worst).toBeLessThan(0.06);
  });
});
