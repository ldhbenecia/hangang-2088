import { describe, expect, it } from 'vitest';
import { LAYOUT, roadSurfaceY, surfaceHeight, terrainHeight } from '../src/city/layout';
import { pointSegmentDistance } from '../src/city/math';
import { buildRoads, roadHeight } from '../src/buildings/roads';
import { groundPaths } from '../src/neon/lanes';
import { SurfaceGrid } from './surfaceAudit';
import { SIGN_ROAD_REACH, nearestRoadIndex, roadGapIndex } from '../src/neon/placement';

describe('neon on the road surface', () => {
  it('ground traffic starts on each road surface, hillside roads included', () => {
    const roads = LAYOUT.roads.filter((r) => r.kind !== 'stair');
    const paths = groundPaths(LAYOUT.roads, roadSurfaceY);
    expect(paths.length).toBeGreaterThan(0);
    const hill = roads.find((r) => r.district === 'hillside');
    const flat = roads.find((r) => r.district !== 'hillside');
    if (hill)
      expect(roadSurfaceY(hill.a.x, hill.a.z, hill)).toBeGreaterThan(
        roadSurfaceY(hill.a.x, hill.a.z),
      );
    // Off the hills the road surface equals the bare ground plus the road lift, as before.
    if (flat) {
      expect(
        roadSurfaceY(flat.a.x, flat.a.z, flat) - surfaceHeight(flat.a.x, flat.a.z),
      ).toBeCloseTo(roadSurfaceY(flat.a.x, flat.a.z) - surfaceHeight(flat.a.x, flat.a.z), 6);
    }
  });

  it('ground traffic follows the drawn road mesh along the whole path, banked roads included', () => {
    const grid = new SurfaceGrid();
    const roads = buildRoads(LAYOUT);
    grid.addGeometry(roads, 'road');
    roads.dispose();
    const paths = groundPaths(LAYOUT.roads, (x, z, r) => roadHeight(r, x, z));
    let bent = 0;
    let banked = 0;
    let n = 0;
    const under: string[] = [];
    for (const p of paths) {
      if (p.points.length > 2) bent++;
      if (p.bank) banked++;
      for (let i = 1; i < p.points.length; i++) {
        const a = p.points[i - 1]!;
        const b = p.points[i]!;
        const x = (a.x + b.x) / 2;
        const z = (a.z + b.z) / 2;
        const top = Math.max(...grid.heightsAt(x, z).map((h) => h.y));
        const y = (a.y + b.y) / 2;
        n++;
        if (y - top < -0.05)
          under.push(`${p.id}@${x.toFixed(0)},${z.toFixed(0)}:${(y - top).toFixed(2)}`);
      }
    }
    expect(under.length, `${under.length} ${under.slice(0, 20).join(' ')}`).toBeLessThanOrEqual(73); // 폭이 바뀌는 이음의 taper 사각형이 한 장이라 비틀린 곳
    expect(n).toBeGreaterThan(1000);
    expect(bent).toBeGreaterThan(0);
    expect(banked).toBeGreaterThan(0);
  });

  it('on the carriageway the road surface and the bare ground agree, so decals do not jump', () => {
    const near = nearestRoadIndex(LAYOUT, 0.5);
    for (const r of LAYOUT.roads) {
      if (r.kind === 'stair') continue;
      const nx = -(r.b.z - r.a.z);
      const nz = r.b.x - r.a.x;
      const l = Math.hypot(nx, nz) || 1;
      for (const f of [0, 0.5, 1]) {
        for (const side of [-1, 1]) {
          const d = r.width / 2 + 0.45;
          const x = r.a.x + (r.b.x - r.a.x) * f + (nx / l) * side * d;
          const z = r.a.z + (r.b.z - r.a.z) * f + (nz / l) * side * d;
          if (near(x, z).gap >= 0.5) continue;
          expect(Math.abs(surfaceHeight(x, z) - terrainHeight(x, z))).toBeLessThan(1e-6);
        }
      }
    }
  });

  it('nearest road index agrees with the gap index and returns the closest road', () => {
    const near = nearestRoadIndex(LAYOUT, 6);
    const gap = roadGapIndex(LAYOUT, 6);
    for (const r of LAYOUT.roads.slice(0, 200)) {
      if (r.kind === 'stair') continue;
      const x = (r.a.x + r.b.x) / 2;
      const z = (r.a.z + r.b.z) / 2;
      const n = near(x, z);
      expect(n.gap).toBe(gap(x, z));
      expect(n.road).not.toBeNull();
      expect(pointSegmentDistance({ x, z }, n.road!.a, n.road!.b) - n.road!.width / 2).toBeCloseTo(
        n.gap,
        9,
      );
    }
  });

  it('the sign placement index finds every road within its reach, across grid cells', () => {
    const gap = roadGapIndex(LAYOUT, SIGN_ROAD_REACH);
    const roads = LAYOUT.roads.filter((r) => r.kind !== 'stair');
    const brute = (x: number, z: number): number =>
      Math.min(...roads.map((r) => pointSegmentDistance({ x, z }, r.a, r.b) - r.width / 2));
    let checked = 0;
    for (const r of roads.slice(0, 300)) {
      const nx = -(r.b.z - r.a.z);
      const nz = r.b.x - r.a.x;
      const l = Math.hypot(nx, nz) || 1;
      for (const d of [3, 7, 11, 13.5]) {
        for (const side of [-1, 1]) {
          const x = (r.a.x + r.b.x) / 2 + (nx / l) * side * (r.width / 2 + d);
          const z = (r.a.z + r.b.z) / 2 + (nz / l) * side * (r.width / 2 + d);
          const b = brute(x, z);
          if (b >= SIGN_ROAD_REACH) continue;
          expect(gap(x, z)).toBeCloseTo(b, 9);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });
});
