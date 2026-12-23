import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import { ZONES, zoneAt } from '../src/city/districts';
import { SIDEWALK } from '../src/city/constants';
import { isForest } from '../src/city/mountains';
import { pointInPolygon, pointSegmentDistance, toLocal } from '../src/city/math';
import { riverSignedDistance, RIVER } from '../src/city/river';
import { planAptYards } from '../src/buildings/aptYards';
import { groundPieces, planAptGrounds, type AptGround } from '../src/buildings/aptGrounds';
import { GeoBuilder } from '../src/buildings/builder';

const yards = planAptYards(LAYOUT);
const grounds = planAptGrounds(LAYOUT, yards);
const aptZones = ZONES.filter((z) => z.kind === 'apartment').map((z) => z.id);

const covered = (G: AptGround, x: number, z: number): boolean => {
  const l = toLocal(x - G.x, z - G.z, G.rotY);
  return (
    G.rects.some((r) => l.x >= r.u0 && l.x <= r.u1 && l.z >= r.v0 && l.z <= r.v1) ||
    G.edges.some((e) => pointInPolygon(l, e.pts))
  );
};
const onRoad = (x: number, z: number, m: number): boolean =>
  LAYOUT.roads.some((r) => pointSegmentDistance({ x, z }, r.a, r.b) < r.width / 2 + m);
const onLot = (x: number, z: number, m: number): boolean =>
  LAYOUT.blocks.some((b) => {
    const walk = b.open ? 0 : (SIDEWALK[b.district] ?? 0);
    const l = toLocal(x - b.x, z - b.z, b.rotY);
    return Math.abs(l.x) < b.w / 2 + walk + m && Math.abs(l.z) < b.d / 2 + walk + m;
  });

describe('apartment complex grounds', () => {
  it('plans every apartment zone with slabs, deterministically', () => {
    expect(grounds.map((g) => g.zoneId).sort()).toEqual([...aptZones].sort());
    expect(planAptGrounds(LAYOUT, yards)).toEqual(grounds);
    for (const g of grounds) {
      expect(g.plays.length).toBeGreaterThan(0);
      expect(g.gates.length).toBeGreaterThan(0);
      expect(g.trees.length).toBeGreaterThan(20);
    }
    const pitch = new Set(
      grounds.map((g) => g.rects.filter((r) => r.path).length / g.rects.length),
    );
    expect(pitch.size).toBe(grounds.length); // 단지마다 길 격자가 다르다
  });

  it('covers bare ground next to apartment lots', () => {
    let tried = 0;
    let bare = 0;
    for (const b of LAYOUT.blocks) {
      if (b.open || !aptZones.includes(b.zoneId)) continue;
      const G = grounds.find((g) => g.zoneId === b.zoneId)!;
      const walk = SIDEWALK.apartment ?? 6;
      for (const [sx, sz] of [
        [0, 1],
        [0, -1],
        [1, 0],
        [-1, 0],
      ] as const)
        for (const off of [4, 12, 20]) {
          const lx = sx * (b.w / 2 + walk + off);
          const lz = sz * (b.d / 2 + walk + off);
          const x = b.x + Math.cos(b.rotY) * lx + Math.sin(b.rotY) * lz;
          const z = b.z - Math.sin(b.rotY) * lx + Math.cos(b.rotY) * lz;
          if (zoneAt(x, z).id !== b.zoneId || onRoad(x, z, 2.5) || onLot(x, z, 2)) continue;
          if (riverSignedDistance(x, z) <= RIVER.bandWidth + 3 || isForest(x, z)) continue;
          if (LAYOUT.lakes.some((k) => pointInPolygon({ x, z }, k.poly))) continue;
          tried++;
          if (!covered(G, x, z)) bare++;
        }
    }
    expect(tried).toBeGreaterThan(300);
    expect(bare / tried).toBeLessThan(0.03);
  });

  it('keeps ground off roads, lots and the river band', () => {
    const bad: string[] = [];
    for (const G of grounds)
      for (const r of G.rects.filter((q, i) => i % 3 === 0 && !q.hi))
        for (const [u, v] of [
          [r.u0 + 1, r.v0 + 1],
          [r.u1 - 1, r.v1 - 1],
        ] as const) {
          const x = G.x + Math.cos(G.rotY) * u + Math.sin(G.rotY) * v;
          const z = G.z - Math.sin(G.rotY) * u + Math.cos(G.rotY) * v;
          if (onRoad(x, z, 0)) bad.push(`${G.zoneId} road`);
          if (onLot(x, z, -0.6)) bad.push(`${G.zoneId} lot`); // 모서리는 더 높은 슬래브 밑으로 조금 들어간다
          if (riverSignedDistance(x, z) <= RIVER.bandWidth) bad.push(`${G.zoneId} river`);
        }
    expect([...new Set(bad)]).toEqual([]);
  });

  it('cuts lawn edges along the real border instead of stepping by cells', () => {
    for (const G of grounds) {
      const bad: string[] = [];
      let slanted = 0;
      for (const e of G.edges) {
        expect(e.pts.length).toBeGreaterThan(2);
        e.pts.forEach((p, i) => {
          const q = e.pts[(i + 1) % e.pts.length]!;
          if (Math.abs(p.x - q.x) > 0.2 && Math.abs(p.z - q.z) > 0.2) slanted++;
          const x = G.x + Math.cos(G.rotY) * p.x + Math.sin(G.rotY) * p.z;
          const z = G.z - Math.sin(G.rotY) * p.x + Math.cos(G.rotY) * p.z;
          if (onRoad(x, z, -0.6)) bad.push('road');
          if (onLot(x, z, -0.6)) bad.push('lot');
          if (riverSignedDistance(x, z) <= RIVER.bandWidth) bad.push('river');
        });
      }
      expect([...new Set(bad)], G.zoneId).toEqual([]);
      expect(slanted, G.zoneId).toBeGreaterThan(10);
    }
  });

  it('lays raised lawn only inside apartment lots, clear of the slabs', () => {
    const bad: string[] = [];
    for (const G of grounds)
      for (const r of G.rects.filter((q) => q.hi)) {
        const u = (r.u0 + r.u1) / 2;
        const v = (r.v0 + r.v1) / 2;
        const x = G.x + Math.cos(G.rotY) * u + Math.sin(G.rotY) * v;
        const z = G.z - Math.sin(G.rotY) * u + Math.cos(G.rotY) * v;
        if (!onLot(x, z, 0)) bad.push(`${G.zoneId} off lot`);
        for (const b of LAYOUT.buildings) {
          if (Math.abs(b.x - x) > 120 || Math.abs(b.z - z) > 120) continue;
          const l = toLocal(x - b.x, z - b.z, b.rotY);
          if (Math.abs(l.x) < b.w / 2 && Math.abs(l.z) < b.d / 2)
            bad.push(`${G.zoneId} in ${b.id}`);
        }
      }
    expect([...new Set(bad)]).toEqual([]);
    expect(grounds.some((g) => g.rects.some((r) => r.hi))).toBe(true);
  });

  it('draws flat ground far and props near, within a small far budget', () => {
    let far = 0;
    for (const G of grounds)
      for (const p of groundPieces(G)) {
        const g = new GeoBuilder(p.x, p.z);
        p.draw(g, 'far');
        far += g.vertexCount;
      }
    expect(far / 4).toBeLessThan(10_000); // 사각형 수: 먼 층은 잔디와 진입로만
    const G = grounds[0]!;
    const near = new GeoBuilder(G.x, G.z);
    for (const p of groundPieces(G)) p.draw(near, 'near');
    expect(near.vertexCount).toBeGreaterThan(0);
  });
});
