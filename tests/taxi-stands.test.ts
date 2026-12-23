import { describe, expect, it } from 'vitest';
import { LAYOUT, buildingsInAabb, surfaceHeight } from '../src/city/layout';
import { footprintObb, obbBounds, obbOverlap, obbSegmentDistance, toLocal } from '../src/city/math';
import { TAXI_BAY, standBox } from '../src/city/generator/taxiStands';
import { buildRoads, buildSidewalks } from '../src/buildings/roadGeo';
import { SIDEWALK_H } from '../src/buildings/roads';
import type { BufferGeometry } from 'three';

const stands = LAYOUT.taxiStands;

// 점을 위에서 내려다볼 때 덮는 가장 높은 면
function topAt(g: BufferGeometry, x: number, z: number): number {
  const p = g.getAttribute('position');
  const n = g.getAttribute('normal');
  const idx = g.index!;
  let top = -Infinity;
  for (let i = 0; i < idx.count; i += 3) {
    const [a, b, c] = [idx.getX(i), idx.getX(i + 1), idx.getX(i + 2)] as [number, number, number];
    if (n.getY(a) < 0.5) continue;
    const side = (q: number, r: number): number =>
      (p.getX(r) - p.getX(q)) * (z - p.getZ(q)) - (p.getZ(r) - p.getZ(q)) * (x - p.getX(q));
    const s = [side(a, b), side(b, c), side(c, a)];
    if (s.every((v) => v >= 0) || s.every((v) => v <= 0)) top = Math.max(top, p.getY(a));
  }
  return top;
}

describe('로보택시 승강장', () => {
  it('업무 지구, 역, 랜드마크 앞에 있다', () => {
    const by = (r: string): number => stands.filter((s) => s.reason === r).length;
    expect(by('office')).toBeGreaterThanOrEqual(10);
    expect(by('landmark')).toBeGreaterThanOrEqual(7);
    expect(stands.some((s) => s.name === '서울역' && s.reason === 'station')).toBe(true);
    stands.forEach((s, i) => expect(s.id).toBe(i));
  });

  it('자기 도로의 dir 쪽 가장자리에 붙어 있다', () => {
    for (const s of stands) {
      const r = LAYOUT.roads[s.roadId]!;
      const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
      const ux = (r.b.x - r.a.x) / len;
      const uz = (r.b.z - r.a.z) / len;
      const l = -(s.x - r.a.x) * uz + (s.z - r.a.z) * ux;
      expect((s.x - r.a.x) * ux + (s.z - r.a.z) * uz).toBeCloseTo(s.s, 6);
      expect(l * s.dir).toBeCloseTo(r.width / 2 + s.depth / 2, 6);
      expect(s.length).toBeCloseTo(s.bays * TAXI_BAY.len, 9);
      expect(s.y).toBe(surfaceHeight(s.x, s.z));
    }
  });

  it('건물, 다른 차도, 고가 교각, 거리 소품이 칸 안에 없고 정류장과 떨어져 있다', () => {
    const pillars = LAYOUT.highways.flatMap((h) => h.pillars);
    for (const s of stands) {
      const o = standBox(s);
      const b = obbBounds(o);
      for (const id of buildingsInAabb(LAYOUT, b.minX, b.minZ, b.maxX, b.maxZ))
        expect(obbOverlap(o, footprintObb(LAYOUT.buildings[id]!)), s.name).toBe(false);
      for (const r of LAYOUT.roads) {
        if (r.id === s.roadId || r.kind === 'stair') continue;
        expect(obbSegmentDistance(o, r.a, r.b), `${s.name} road ${r.id}`).toBeGreaterThan(
          r.width / 2 - 0.5,
        );
      }
      for (const q of [...LAYOUT.slots, ...pillars]) {
        const p = toLocal(q.x - o.x, q.z - o.z, o.rotY);
        expect(Math.abs(p.x) <= o.hw + 0.5 && Math.abs(p.z) <= o.hd + 0.5, s.name).toBe(false);
      }
      for (const q of LAYOUT.slots)
        if (q.kind === 'busStop') expect(Math.hypot(q.x - s.x, q.z - s.z)).toBeGreaterThan(25);
    }
  });

  it('칸 바로 뒤에는 맨땅이 아니라 보도나 건물 앞이 있다', () => {
    const walks = buildSidewalks(LAYOUT);
    for (const s of stands) {
      const out = (s.depth / 2 + 0.6) * s.dir;
      const x = s.x + Math.sin(s.rotY) * out;
      const z = s.z + Math.cos(s.rotY) * out;
      expect(topAt(walks, x, z), s.name).toBeCloseTo(SIDEWALK_H, 6);
    }
  });

  it('칸마다 보도 판이 비고 차도 높이의 바닥이 있다', () => {
    const roads = buildRoads(LAYOUT);
    const walks = buildSidewalks(LAYOUT);
    for (const s of stands) {
      for (let k = 0; k < s.bays; k++) {
        const u = (k - (s.bays - 1) / 2) * TAXI_BAY.len;
        for (const v of [-0.9, 0, 0.9]) {
          const x = s.x + Math.cos(s.rotY) * u + Math.sin(s.rotY) * v;
          const z = s.z - Math.sin(s.rotY) * u + Math.cos(s.rotY) * v;
          expect(topAt(walks, x, z), `${s.name} 칸 ${k}`).toBe(-Infinity);
          expect(topAt(roads, x, z), `${s.name} 칸 ${k}`).toBeGreaterThan(0);
          expect(topAt(roads, x, z)).toBeLessThan(SIDEWALK_H);
        }
      }
    }
  });
});
