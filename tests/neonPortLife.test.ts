import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import { loopAt, type V3 } from '../src/neon/sidewalks';
import { DOCK, HALL, PADS, VERTIPORT_Y, planPortLife, portPlan } from '../src/neon/vertiport';

const life = planPortLife(LAYOUT);
const { f, bank } = portPlan(LAYOUT);
const local = (p: { x: number; z: number }): [number, number] => {
  const [dx, dz] = [p.x - f.o[0], p.z - f.o[2]];
  return [dx * f.ax[0] + dz * f.ax[1], dx * f.az[0] + dz * f.az[1]];
};
const of = (p: V3): [number, number] => local({ x: p[0], z: p[2] });

describe('수상 승강장의 사람과 로봇', () => {
  it('상판 위에 서고 대합실 벽 안에 묻히지 않는다', () => {
    const still = [...life.waiting.map((w) => w.p), life.guide.p];
    for (const { a, b } of life.porters)
      for (let k = 0; k <= 10; k++)
        still.push([a[0] + ((b[0] - a[0]) * k) / 10, a[1], a[2] + ((b[2] - a[2]) * k) / 10]);
    for (const p of still) {
      const [x, z] = of(p);
      expect(p[1]).toBeCloseTo(f.o[1] + VERTIPORT_Y);
      const deck = Math.abs(x) < 8.3 - 0.3 && z > 8 && z < DOCK - 0.4;
      const link = Math.abs(Math.abs(x) - 14) < 3 && z > 0.5 && z < 5.5;
      const pad = PADS.some(([px, pz, r]) => Math.hypot(x - px, z - pz) < r - 0.6);
      expect(deck || link || pad, `${x},${z}`).toBe(true);
      const hall = Math.abs(x) < 6.5 + 0.3 && z > HALL[0] - 0.3 && z < HALL[1] + 0.3;
      expect(hall, `${x},${z}`).toBe(false);
    }
  });

  it('기다리는 사람과 로봇은 서로 겹치지 않는다', () => {
    const all = [...life.waiting.map((w) => w.p), life.guide.p];
    all.forEach((p, i) => {
      for (const q of all.slice(i + 1))
        expect(Math.hypot(p[0] - q[0], p[2] - q[2])).toBeGreaterThan(0.6);
    });
  });

  it('연결 다리를 오가는 줄은 난간 사이에서 다리 바닥을 딛는다', () => {
    const y0 = f.o[1] + VERTIPORT_Y;
    const y1 = LAYOUT.river.parkY + 0.06;
    for (let i = 0; i < 200; i++) {
      const p = loopAt(life.walk, i / 200, 1.2, 0);
      const [x, z] = local(p);
      expect(Math.abs(x)).toBeLessThan(1.2);
      expect(z).toBeGreaterThan(DOCK - 0.1);
      expect(z).toBeLessThan(bank);
      expect(p.y).toBeCloseTo(y0 + ((y1 - y0) * (z - DOCK)) / (bank - DOCK), 1);
    }
  });
});
