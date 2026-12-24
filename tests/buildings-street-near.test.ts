import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import { GeoBuilder } from '../src/buildings/builder';
import { nearDetails, streetProp } from '../src/buildings/streetFurniture';
import { GLYPH, Kit, METAL } from '../src/buildings/streetKit';
import { lampDetails } from '../src/buildings/streetLamps';
import { stallDetails } from '../src/buildings/streetStalls';
import { SIDEWALK_H } from '../src/buildings/roads';
import { buildCatalog } from '../src/neon/catalog';
import { planStreet } from '../src/neon/streetPlan';
import {
  NearBuffer,
  createNearBaker,
  nearFinder,
  nearItems,
  type NearItem,
} from '../src/buildings/streetNear';
import { planStreetProps } from '../src/buildings/streetProps';

const tris = (g: GeoBuilder): number => (g.build()?.index?.count ?? 0) / 3;

describe('가까운 거리 소품 디테일', () => {
  const items = nearDetails(LAYOUT);

  it('가장 붐비는 자리에서도 삼각형 상한을 지킨다', () => {
    const counted = items.map((i) => {
      const g = new GeoBuilder(i.x, i.z);
      i.emit(g);
      return { ...i, tris: tris(g) };
    });
    const count = new Map(counted.map((i) => [i as NearItem, i.tris]));
    let worst = 0;
    for (const p of counted)
      worst = Math.max(
        worst,
        nearItems(counted, p).reduce((n, i) => n + (count.get(i) ?? 0), 0),
      );
    expect(worst).toBeGreaterThan(0);
    expect(worst).toBeLessThan(8000);
  });

  it('구워 둔 소품을 이은 버퍼가 한 번에 새로 그린 형상과 같다', () => {
    const parts = createNearBaker();
    const buffer = new NearBuffer();
    const find = nearFinder(items);
    const from = items[0]!;
    for (const step of [0, 20, 40, 60, 40, 0, 400, 0]) {
      const cam = { x: from.x + step, y: from.y + 5, z: from.z };
      const near = find(cam);
      expect(near).toEqual(nearItems(items, cam));
      buffer.fill(parts(near), cam.x, cam.z);
      const g = new GeoBuilder(cam.x, cam.z);
      for (const i of near) i.emit(g);
      const want = g.build();
      const n = want?.index?.count ?? 0;
      expect(buffer.geo.drawRange.count).toBe(n);
      if (!want || n === 0) continue;
      expect(Array.from(buffer.geo.index!.array.subarray(0, n))).toEqual(
        Array.from(want.index!.array),
      );
      let worst = 0;
      const radius = buffer.geo.boundingSphere!.radius;
      const c = buffer.geo.boundingSphere!.center;
      for (const [name, a] of Object.entries(want.attributes)) {
        const got = buffer.geo.getAttribute(name);
        expect(got.itemSize).toBe(a.itemSize);
        expect(got.normalized).toBe(a.normalized);
        expect(got.array.constructor).toBe(a.array.constructor);
        for (let k = 0; k < a.array.length; k++)
          worst = Math.max(worst, Math.abs(got.array[k]! - a.array[k]!));
      }
      expect(worst).toBeLessThan(1e-3);
      const P = want.getAttribute('position');
      for (let k = 0; k < P.count; k++)
        expect(Math.hypot(P.getX(k) - c.x, P.getY(k) - c.y, P.getZ(k) - c.z)).toBeLessThan(
          radius + 1e-3,
        );
    }
  });

  it('가로등 장식은 neon이 세운 기둥 자리에 서고 팔과 같은 쪽을 본다', () => {
    const lamps = lampDetails(LAYOUT);
    const drawn = planStreet(LAYOUT, buildCatalog(LAYOUT), SIDEWALK_H).lamps;
    const at = new Map(drawn.map((l) => [`${l.x},${l.z}`, l]));
    let turned = 0;
    for (const p of lamps) {
      const l = at.get(`${p.x},${p.z}`);
      expect(l).toBeDefined();
      expect(p.y).toBeCloseTo(l!.y, 6);
      if (Math.cos(p.yaw - l!.yaw) < 0.9) turned++;
    }
    expect(turned).toBe(0);
  });

  it('멀거나 높으면 아무것도 고르지 않는다', () => {
    const p = items[0]!;
    expect(nearItems(items, { x: p.x, y: p.y + 200, z: p.z })).toEqual([]);
  });

  it('상자의 면은 바깥을 보고, 옆면 u는 수평으로 변한다', () => {
    const g = new GeoBuilder(0, 0);
    new Kit(g, { x: 0, y: 0, z: 0, yaw: 0.7 }).box(0, 0, 0, 2, 1, 1, METAL);
    const geo = g.build()!;
    const P = geo.getAttribute('position');
    const N = geo.getAttribute('normal');
    const F = geo.getAttribute('aFace');
    const I = geo.index!;
    const v = (a: number) => [P.getX(a), P.getY(a), P.getZ(a)] as const;
    for (let t = 0; t < I.count; t += 3) {
      const [a, b, c] = [v(I.getX(t)), v(I.getX(t + 1)), v(I.getX(t + 2))];
      const e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const;
      const f = [c[0] - a[0], c[1] - a[1], c[2] - a[2]] as const;
      const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
      const i = I.getX(t);
      expect(n[0]! * N.getX(i) + n[1]! * N.getY(i) + n[2]! * N.getZ(i)).toBeGreaterThan(0);
    }
    expect(Math.abs(F.getX(0) - F.getX(1))).toBeCloseTo(2, 5);
  });

  it('지하철 입구와 자판기 몸통은 땅 밑까지 내려간다', () => {
    for (const p of planStreetProps(LAYOUT)) {
      if (p.kind !== 'subway' && p.kind !== 'vending') continue;
      const g = new GeoBuilder(p.x, p.z);
      streetProp(g, p);
      expect(g.build()!.boundingBox!.min.y).toBeCloseTo(p.y - (p.kind === 'subway' ? 0.5 : 0.2), 4);
    }
  });

  it('안내 화면의 숫자와 글자는 줄 길이가 모두 같다', () => {
    for (const [ch, rows] of Object.entries(GLYPH))
      for (const r of rows) expect(r.length, ch).toBe(rows[0]!.length);
  });
});

describe('포장마차 디테일', () => {
  const stalls = stallDetails(LAYOUT);

  it('neon이 세운 천막과 같은 자리, 같은 방향에 선다', () => {
    const drawn = planStreet(LAYOUT, buildCatalog(LAYOUT), SIDEWALK_H).stalls;
    expect(stalls.map((s) => [s.x, s.y, s.z, s.yaw])).toEqual(
      drawn.map((s) => [s.x, s.y, s.z, s.yaw]),
    );
  });

  it('하나가 1,000삼각형을 넘지 않고 천막 둘레를 벗어나지 않는다', () => {
    for (const s of stalls) {
      const g = new GeoBuilder(s.x, s.z);
      s.emit(g);
      const geo = g.build()!;
      expect(geo.index!.count / 3).toBeLessThan(1000);
      const b = geo.boundingBox!;
      expect(b.min.y).toBeGreaterThanOrEqual(s.y - 1e-3);
      expect(Math.max(b.max.x, -b.min.x, b.max.z, -b.min.z)).toBeLessThan(2.9);
    }
  });
});
