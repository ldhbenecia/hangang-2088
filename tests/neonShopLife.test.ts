import { describe, expect, it } from 'vitest';
import { LAYOUT, buildingContaining, districtAt } from '../src/city/layout';
import { SIZE, planStreetProps } from '../src/buildings/streetProps';
import { RobotMode, ShopKind, YardKind } from '../src/neon/robots';
import { loopAt } from '../src/neon/sidewalks';
import { planStreetLife } from '../src/neon/walkers';

const { walkers, robots } = planStreetLife(LAYOUT);
const of = (k: number) => robots.filter((r) => r.kind === k);

describe('가게와 지하철 입구, 로비의 로봇', () => {
  it('조리 로봇은 포장마차마다 있고 천막 안에서 손님 쪽을 본다', () => {
    const stalls = LAYOUT.slots.filter((s) => s.kind === 'pojangmacha');
    const chefs = of(ShopKind.chef);
    expect(stalls.length).toBeGreaterThan(20);
    for (const s of stalls) {
      const mine = chefs.filter((c) => Math.hypot(c.a[0] - s.x, c.a[2] - s.z) < 1.2);
      expect(mine.length).toBeGreaterThan(0);
      for (const c of mine) {
        const [dx, dz] = [c.a[0] - s.x, c.a[2] - s.z];
        const back = dx * Math.sin(s.rotY) + dz * Math.cos(s.rotY);
        const wide = dx * Math.cos(s.rotY) - dz * Math.sin(s.rotY);
        expect(back + 0.2).toBeLessThan(1.2); // 뒷벽
        expect(back - 0.2).toBeGreaterThan(0.7); // 조리대 뒤쪽
        expect(Math.abs(wide) + 0.2).toBeLessThan(1.5);
        expect(Math.sin(c.yaw - s.rotY - Math.PI)).toBeCloseTo(0);
      }
    }
  });

  it('픽업 로봇은 벽을 등지고 여러 구역에 흩어져 있다', () => {
    const vendors = of(ShopKind.vendor);
    expect(vendors.length).toBeGreaterThan(120);
    expect(vendors.length).toBeLessThan(500);
    const per = new Map<string, number>();
    for (const v of vendors) {
      const d = districtAt(v.a[0], v.a[2]);
      per.set(d, (per.get(d) ?? 0) + 1);
      expect(buildingContaining(LAYOUT, v.a[0], v.a[1] + 0.5, v.a[2])).toBeNull();
      const back = [v.a[0] - Math.sin(v.yaw) * 1.3, v.a[2] - Math.cos(v.yaw) * 1.3] as const;
      expect(buildingContaining(LAYOUT, back[0], v.a[1] + 1, back[1])).not.toBeNull();
    }
    expect(per.size).toBeGreaterThanOrEqual(5);
    for (const n of per.values()) expect(n / vendors.length).toBeLessThan(0.55);
  });

  it('짐수레마다 하역 로봇이 한 대씩 짝지어 오간다', () => {
    const carts = of(ShopKind.cart);
    const loaders = of(YardKind.loader).filter((r) => r.mode === RobotMode.cross);
    expect(carts.length).toBeGreaterThan(20);
    for (const c of carts)
      expect(loaders.some((l) => Math.hypot(l.a[0] - c.a[0], l.a[2] - c.a[2]) < 3.5)).toBe(true);
  });

  it('지하철 입구를 드나드는 사람은 입구 폭 안에서 돌고 밖으로 나온다', () => {
    const doors = planStreetProps(LAYOUT).filter((p) => p.kind === 'subway');
    const folk = walkers.filter((w) => w.stairs);
    expect(folk.length).toBeGreaterThan(100);
    for (const w of folk) {
      const door = doors.reduce((m, p) =>
        Math.hypot(p.x - w.a[0], p.z - w.a[2]) < Math.hypot(m.x - w.a[0], m.z - w.a[2]) ? p : m,
      );
      let outside = false;
      for (let t = 0; t < 30; t += 0.5) {
        const p = loopAt({ a: w.a, b: w.b, side: w.side, shift: w.shift }, w.phase, w.speed, t);
        const [dx, dz] = [p.x - door.x, p.z - door.z];
        const lx = dx * Math.cos(door.yaw) - dz * Math.sin(door.yaw);
        const lz = dx * Math.sin(door.yaw) + dz * Math.cos(door.yaw);
        expect(Math.abs(lx) + 0.22).toBeLessThan(SIZE.subway[0] / 2);
        expect(lz).toBeLessThan(SIZE.subway[1] / 2);
        outside ||= lz < -SIZE.subway[1] / 2;
      }
      expect(outside).toBe(true);
    }
  });
});
