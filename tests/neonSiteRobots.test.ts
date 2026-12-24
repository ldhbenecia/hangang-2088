import { riverSites } from '../src/infra/riverworks';
import { describe, expect, it } from 'vitest';
import { LAYOUT, buildingContaining, surfaceHeight, terrainHeight } from '../src/city/layout';
import { BigKind, type Robot } from '../src/neon/robots';
import {
  cargoLights,
  type SiteGeometry,
  flightAt,
  planClimbers,
  planDeliveries,
  planTaxis,
  siteGeometry,
  skeletonSlabY,
} from '../src/neon/robotsSite';
import { portPlan, vertiport } from '../src/neon/vertiport';
import { DRONE_MAX_H, DRONE_MAX_W, swarmAnchor } from '../src/neon/droneSwarm';
import { waterSignedDistance } from '../src/city/river';
import { pointSegmentDistance } from '../src/city/math';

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
      expect(Math.abs(c.u) + 2.5).toBeLessThan(c.face.width / 2);
      expect(c.y0 - 2.5).toBeGreaterThan(c.face.y0); // 아래 닦개
      expect(c.y1 + 2.3).toBeLessThan(c.face.y1); // 발을 뗀 위쪽 끝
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

describe('배송 드론과 드론 택시', () => {
  const deliveries = planDeliveries(LAYOUT);
  const taxis = planTaxis(LAYOUT);

  it('옥상 패드 여러 곳에서 배송 드론이 뜨고 택시 노선이 둘 이상이다', () => {
    expect(deliveries.length).toBeGreaterThan(40);
    expect(taxis.length).toBeGreaterThanOrEqual(2);
    expect(planDeliveries(LAYOUT)).toEqual(deliveries);
    const crossesRiver = taxis.some((f) => Math.sign(f.home[2] - 200) !== Math.sign(f.to[2] - 200));
    expect(crossesRiver).toBe(true);
  });

  it('비행 경로는 건물과 지형을 뚫지 않는다', () => {
    const bad: string[] = [];
    for (const f of [...deliveries, ...taxis]) {
      const r = f.taxi ? 6 : 1.2;
      for (let k = 1; k < 400; k++) {
        const [x, y, z] = flightAt(f, k / 400);
        const water = waterSignedDistance(x, z) < -5; // 수상 버티포트: 물 위 상판에 내린다
        if (y < (water ? LAYOUT.river.waterY : terrainHeight(x, z) + 2))
          bad.push(`ground ${x.toFixed(0)},${y.toFixed(0)},${z.toFixed(0)}`);
        for (const [ox, oz] of [
          [0, 0],
          [r, 0],
          [-r, 0],
          [0, r],
          [0, -r],
        ] as const) {
          const id = buildingContaining(LAYOUT, x + ox, y + 0.3, z + oz);
          if (
            id !== null &&
            Math.hypot(x - f.home[0], z - f.home[2]) > 1 &&
            Math.hypot(x - f.to[0], z - f.to[2]) > 1
          )
            bad.push(`b${id} ${x.toFixed(0)},${y.toFixed(0)},${z.toFixed(0)}`);
        }
      }
    }
    expect(bad.slice(0, 10)).toEqual([]);
  });

  it('출발과 도착에서 경로 끝이 맞다', () => {
    for (const f of [...deliveries, ...taxis]) {
      const a = flightAt(f, 0);
      const b = flightAt(f, 1);
      for (let i = 0; i < 3; i++) {
        expect(a[i]).toBeCloseTo(f.home[i] as number, 3);
        expect(b[i]).toBeCloseTo(f.to[i] as number, 3);
      }
    }
  });

  it('곧게 넘기 어려운 노선은 강을 따라 수상 버티포트로 간다', () => {
    const port = vertiport(LAYOUT);
    expect(waterSignedDistance(port[0], port[2])).toBeLessThan(-30);
    for (const b of LAYOUT.bridges)
      expect(pointSegmentDistance({ x: port[0], z: port[2] }, b.landA, b.landB)).toBeGreaterThan(
        60,
      );
    const routed = taxis.filter((f) => (f.via?.length ?? 0) > 0);
    expect(routed.length).toBeGreaterThanOrEqual(2);
    const { pads, bank, f: at } = portPlan(LAYOUT);
    expect(new Set(routed.map((f) => f.to.join())).size).toBe(routed.length);
    for (const [x, , z] of pads) expect(waterSignedDistance(x, z)).toBeLessThan(-30);
    const end = [at.o[0] + at.az[0] * bank, at.o[2] + at.az[1] * bank] as const;
    expect(surfaceHeight(...end)).toBeCloseTo(LAYOUT.river.parkY, 1); // 연결 다리가 둔치에 닿는다
    expect(waterSignedDistance(...end)).toBeLessThan(0);
    for (const { edge, along, out } of riverSites(LAYOUT))
      for (let d = 26; d <= bank; d++) {
        const dx = at.o[0] + at.az[0] * d - edge[0];
        const dz = at.o[2] + at.az[1] * d - edge[2];
        const [a, o] = [dx * along[0] + dz * along[2], dx * out[0] + dz * out[2]];
        expect(Math.abs(a) > 13 || o > 16 || o < -8).toBe(true); // 물가 데크와 겹치지 않는다
      }
    for (const f of routed) {
      expect(pads).toContainEqual(f.to);
      expect(f.home[1] + f.cruise).toBeLessThanOrEqual(450);
      for (const [x, z] of f.via ?? []) expect(waterSignedDistance(x, z)).toBeLessThan(0);
    }
  });

  it('배송 드론, 드론 택시, 화물 드론은 멀리서 대신할 점을 하나씩 가진다', () => {
    const a = [0, 90, 0] as const;
    const b = [260, 90, 0] as const;
    const drone = { kind: BigKind.cargoDrone, a, b, side: 0, speed: 11, phase: 0.5, accent: 1 };
    const spider = { ...drone, kind: BigKind.spider };
    const dots = (G: SiteGeometry): number => {
      const seen = new Set<string>();
      for (let i = 0; i < G.move.length / 4; i++)
        if ((G.move[i * 4] ?? 0) > 9.5)
          seen.add([...G.pivot.slice(i * 3, i * 3 + 3), G.move[i * 4 + 3]].join());
      return seen.size;
    };
    expect(dots(siteGeometry(LAYOUT))).toBe(deliveries.length + taxis.length);
    const G = cargoLights([drone, spider] as unknown as Robot[]);
    expect(dots(G)).toBe(1);
    expect(G.triangles).toBeLessThanOrEqual(6);
    expect(G.nrm.every(Number.isFinite)).toBe(true);
  });

  it('드론 택시는 한강 드론 군집 대형을 지나가지 않는다', () => {
    const a = swarmAnchor(LAYOUT);
    const bad: string[] = [];
    for (const f of taxis) {
      for (let k = 0; k <= 400; k++) {
        const [x, y, z] = flightAt(f, k / 400);
        const along = (x - a.x) * a.tx + (z - a.z) * a.tz;
        const across = Math.abs((x - a.x) * -a.tz + (z - a.z) * a.tx);
        if (
          Math.abs(along) < DRONE_MAX_W / 2 + 30 &&
          across < 80 &&
          Math.abs(y - a.y) < DRONE_MAX_H / 2 + 20
        )
          bad.push(`${x.toFixed(0)},${y.toFixed(0)},${z.toFixed(0)}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
