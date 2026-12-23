import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import { buildGround } from '../src/terrain/ground';
import { buildGreenbeltData, buildTrees, clumpRadius } from '../src/terrain/greenbelt';
import { TREE_STRIDE } from '../src/terrain/greenbeltFormat';
import {
  buildLakeShore,
  lakeDistance,
  lakeParks,
  polygonSignedDistance,
} from '../src/terrain/lake';
import { channelSlices } from '../src/terrain/shape';
import { buildWaterGeometry } from '../src/terrain/waterGeometry';

const square = [
  { x: 0, z: 0 },
  { x: 10, z: 0 },
  { x: 10, z: 10 },
  { x: 0, z: 10 },
];

describe('석촌호수 지형', () => {
  it('signed distance is negative inside, positive outside, either winding', () => {
    expect(polygonSignedDistance(square, 5, 5)).toBeCloseTo(-5);
    expect(polygonSignedDistance(square, 13, 5)).toBeCloseTo(3);
    expect(polygonSignedDistance([...square].reverse(), 5, 2)).toBeCloseTo(-2);
  });

  it('the shore walkway lies outside the water, about shoreW wide, for both windings', () => {
    for (const poly of [square, [...square].reverse()]) {
      const lake = { id: 'seokchon-west' as const, name: 't', poly, waterY: -1.2, shoreW: 4 };
      const s = buildLakeShore([lake], () => 0);
      let far = 0;
      for (let i = 0; i < s.pos.length; i += 3) {
        const d = polygonSignedDistance(poly, s.pos[i]!, s.pos[i + 2]!);
        expect(d).toBeGreaterThan(-1e-6);
        far = Math.max(far, d);
      }
      expect(far).toBeGreaterThan(3.9);
      for (let q = 0; q < s.pos.length / 3; q += 4) {
        if (s.nrm[q * 3 + 1]! > 0.5) continue; // 4점 면만 있다(섬 없음): 벽의 중심과 법선
        let x = 0;
        let z = 0;
        for (let k = 0; k < 4; k++) {
          x += s.pos[(q + k) * 3]! / 4;
          z += s.pos[(q + k) * 3 + 2]! / 4;
        }
        const d = polygonSignedDistance(poly, x, z);
        const ahead = polygonSignedDistance(
          poly,
          x + s.nrm[q * 3]! * 0.5,
          z + s.nrm[q * 3 + 2]! * 0.5,
        );
        if (d < 0.1)
          expect(ahead).toBeLessThan(d); // 호안 벽은 물 쪽을 본다
        else expect(ahead).toBeGreaterThan(d); // 바깥 턱은 바깥을 본다
      }
    }
  });

  it('has two lakes and the ground leaves the water open', () => {
    const lakes = LAYOUT.lakes;
    expect(lakes.length).toBe(2);
    const g = buildGround();
    const pos = g.getAttribute('position');
    const index = g.getIndex()!;
    const island = lakes.find((l) => l.island)!.island!;
    for (let i = 0; i < index.count; i += 3) {
      let x = 0;
      let y = -Infinity;
      let z = 0;
      for (let k = 0; k < 3; k++) {
        const v = index.getX(i + k);
        x += pos.getX(v) / 3;
        z += pos.getZ(v) / 3;
        y = Math.max(y, pos.getY(v));
      }
      if (lakeDistance(lakes, x, z) > -0.5) continue;
      if (polygonSignedDistance(island, x, z) < 0.5) continue;
      expect(y).toBeLessThanOrEqual(lakes[0]!.waterY);
    }
  }, 30_000);

  it('water covers each lake at its own level', () => {
    const p = buildWaterGeometry().getAttribute('position');
    for (const l of LAYOUT.lakes) {
      let n = 0;
      for (let i = 0; i < p.count; i++) {
        if (Math.abs(p.getY(i) - l.waterY) < 1e-4 && lakeDistance([l], p.getX(i), p.getZ(i)) < 1)
          n++;
      }
      expect(n).toBeGreaterThan(l.poly.length);
    }
  });

  it('greenbelt trees keep off the lakes and their walkways', () => {
    const trees = buildTrees(LAYOUT, buildGreenbeltData(LAYOUT).field);
    for (let i = 0; i < trees.length; i += TREE_STRIDE) {
      const x = trees[i]!;
      const z = trees[i + 2]!;
      const r = clumpRadius(trees[i + 3]!, trees[i + 4]!);
      for (const l of LAYOUT.lakes) expect(lakeDistance([l], x, z)).toBeGreaterThan(l.shoreW + r);
    }
  });

  it('lake parks wrap the lake and walkway and stop before roads and blocks', () => {
    const parks = lakeParks(LAYOUT.lakes, LAYOUT.roads, LAYOUT.blocks);
    expect(parks.length).toBe(LAYOUT.lakes.length);
    parks.forEach((p, i) => {
      const l = LAYOUT.lakes[i]!;
      for (const q of l.poly) {
        expect(q.x - l.shoreW).toBeGreaterThanOrEqual(p.x0 - 1e-6);
        expect(q.x + l.shoreW).toBeLessThanOrEqual(p.x1 + 1e-6);
        expect(q.z - l.shoreW).toBeGreaterThanOrEqual(p.z0 - 1e-6);
        expect(q.z + l.shoreW).toBeLessThanOrEqual(p.z1 + 1e-6);
      }
      for (const r of LAYOUT.roads) {
        const h = r.width / 2;
        const hit =
          Math.max(r.a.x, r.b.x) + h > p.x0 &&
          Math.min(r.a.x, r.b.x) - h < p.x1 &&
          Math.max(r.a.z, r.b.z) + h > p.z0 &&
          Math.min(r.a.z, r.b.z) - h < p.z1;
        expect(hit).toBe(false);
      }
    });
    const trees = buildTrees(LAYOUT, buildGreenbeltData(LAYOUT).field);
    for (let i = 0; i < trees.length; i += TREE_STRIDE) {
      const x = trees[i]!;
      const z = trees[i + 2]!;
      for (const p of parks) expect(x > p.x0 && x < p.x1 && z > p.z0 && z < p.z1).toBe(false);
    }
  });

  it('river water carries 0 on the north bank and 1 on the south bank', () => {
    const g = buildWaterGeometry();
    const pos = g.getAttribute('position');
    const shore = g.getAttribute('aShore');
    const rows = channelSlices().slices.length;
    for (let r = 0; r < rows; r++) {
      expect(shore.getX(r * 2)).toBe(0);
      expect(shore.getX(r * 2 + 1)).toBe(1);
      expect(pos.getZ(r * 2)).toBeLessThan(pos.getZ(r * 2 + 1));
    }
  });

  it('lake water carries a shore distance that is 0 at the shore and 1 in the middle', () => {
    const g = buildWaterGeometry();
    const lake = g.getAttribute('aLake');
    const shore = g.getAttribute('aShore');
    let low = 0;
    let high = 0;
    for (let i = 0; i < lake.count; i++) {
      if (lake.getX(i) < 0.5) {
        continue;
      }
      if (shore.getX(i) < 0.05) low++;
      if (shore.getX(i) > 0.95) high++;
    }
    expect(low).toBeGreaterThan(20);
    expect(high).toBeGreaterThan(1);
  });
});
