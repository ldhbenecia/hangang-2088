import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createRng } from '../src/core/random';
import type { Path, Vehicle } from '../src/neon/lanes';
import { carPosition, nearCars } from '../src/neon/vehicleLod';
import { farBoxGeometry } from '../src/neon/vehicleModels';

const road: Path = {
  id: 'r',
  points: [
    { x: 0, y: 0, z: 0 },
    { x: 1000, y: 0, z: 0 },
  ],
  length: 1000,
  closed: false,
  kind: 'ground',
  fade: 0,
};
const car = (u0: number, dir: 1 | -1 = 1, seed = 1): Vehicle => ({
  path: 0,
  u0,
  speed: 0.01,
  dir,
  lane: 0,
  lift: 0,
  seed,
});

describe('vehicle distance levels', () => {
  it('places a car where the shader does, both directions, wrapping past the end', () => {
    expect(carPosition(car(0.2), road, 10)?.x).toBeCloseTo(300);
    expect(carPosition(car(0.2, -1), road, 10)?.x).toBeCloseTo(700);
    expect(carPosition(car(0.95), road, 10)?.x).toBeCloseTo(50);
  });

  it('picks only cars inside the radius, within the drawn share, nearest first when capped', () => {
    const list = [0.1, 0.2, 0.3, 0.5, 0.52].map((u, i) => car(u, 1, i));
    const cam = { x: 500, y: 0, z: 0 };
    expect(nearCars(list, [road], 0, cam, 120, list.length, 10)).toEqual([3, 4]);
    expect(nearCars(list, [road], 0, cam, 250, list.length, 10)).toEqual([2, 3, 4]);
    expect(nearCars(list, [road], 0, cam, 250, 3, 10)).toEqual([2]);
    expect(nearCars(list, [road], 0, cam, 250, list.length, 2)).toEqual([3, 4]);
  });

  it('먼 경로를 먼저 걸러도 모든 차를 훑은 것과 같은 차를 고른다', () => {
    const rng = createRng(7);
    const at = (): { x: number; y: number; z: number } => ({
      x: rng.next() * 2000 - 1000,
      y: rng.next() * 60,
      z: rng.next() * 2000 - 1000,
    });
    const paths = Array.from({ length: 60 }, (_, i): Path => ({
      ...road,
      id: `p${i}`,
      points: Array.from({ length: 2 + (i % 4) }, at),
    }));
    const list = Array.from({ length: 1500 }, (_, i) => ({
      ...car(rng.next(), rng.next() < 0.5 ? 1 : -1, i),
      path: i % paths.length,
      lift: rng.next() * 40,
    }));
    let picked = 0;
    for (let k = 0; k < 40; k++) {
      const cam = at();
      const r = 60 + 10 * k;
      const all = list.flatMap((v, i) => {
        const q = carPosition(v, paths[v.path]!, k);
        const d = q ? (q.x - cam.x) ** 2 + (q.y - cam.y) ** 2 + (q.z - cam.z) ** 2 : Infinity;
        return d < r * r ? [i] : [];
      });
      picked += all.length;
      expect(nearCars(list, paths, k, cam, r, list.length, Infinity)).toEqual(all);
    }
    expect(picked).toBeGreaterThan(100);
  });

  // traffic.ts 정점 셰이더와 같은 뒤집기. 삼각형마다 [바깥 법선, 무게중심]
  type Tri = { n: THREE.Vector3; c: THREE.Vector3 };
  const flipped = (g: THREE.BufferGeometry, sx: number, sz: number): Tri[] => {
    const p = g.getAttribute(sx * sz < 0 ? 'aAlt' : 'position');
    const n = g.getAttribute('normal');
    const out: Tri[] = [];
    for (let i = 0; i < p.count; i += 3) {
      const v = [0, 1, 2].map((k) =>
        new THREE.Vector3().fromBufferAttribute(p, i + k).multiply(new THREE.Vector3(sx, 1, sz)),
      ) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
      const wound = v[1].clone().sub(v[0]).cross(v[2].clone().sub(v[0])).normalize();
      const shaded = new THREE.Vector3(n.getX(i) * sx, n.getY(i), n.getZ(i) * sz);
      expect(wound.distanceTo(shaded)).toBeLessThan(1e-5); // 감김과 음영 법선이 같은 쪽
      out.push({ n: wound, c: v[0].clone().add(v[1]).add(v[2]).divideScalar(3) });
    }
    return out;
  };

  it('draws far cars as a 12-triangle hull with outward faces and a glass band', () => {
    const packed = farBoxGeometry();
    expect(packed.getAttribute('position').count).toBe(22); // 모든 차가 매 프레임 도는 정점 수
    const g = packed.toNonIndexed();
    packed.dispose();
    const glass = g.getAttribute('aGlass');
    expect(glass.count / 3).toBe(12);
    let glassTris = 0;
    for (let i = 0; i < glass.count; i += 3) glassTris += glass.getX(i);
    expect(glassTris).toBe(4);
    for (const sx of [1, -1]) {
      for (const sz of [1, -1]) {
        for (const t of flipped(g, sx, sz)) {
          const out = t.c.clone().sub(new THREE.Vector3(0, 0.57, 0));
          expect(out.dot(t.n)).toBeGreaterThan(0);
        }
      }
    }
    g.dispose();
  });

  it('never drops a far-car face the camera can see', () => {
    const g = farBoxGeometry().toNonIndexed();
    const key = (t: Tri): string =>
      [...t.n.toArray(), t.n.dot(t.c)]
        .map((v) => (Math.round(v * 1e3) / 1e3 + 0).toFixed(3))
        .join();
    const hull = new Map<string, Tri>();
    for (const sx of [1, -1])
      for (const sz of [1, -1]) for (const t of flipped(g, sx, sz)) hull.set(key(t), t);
    expect(hull.size).toBe(7); // 옆면 2, 유리 경사 2, 지붕, 앞, 뒤
    for (const x of [-9, -0.6, -0.4, 0.4, 0.6, 9]) {
      for (const y of [-2, 0.3, 0.8, 1.1, 20]) {
        for (const z of [-9, -0.6, -0.4, 0.4, 0.6, 9]) {
          const cam = new THREE.Vector3(x, y, z);
          const drawn = new Set(flipped(g, x < 0 ? -1 : 1, z < 0 ? -1 : 1).map(key));
          for (const [k, t] of hull) {
            if (cam.clone().sub(t.c).dot(t.n) > 1e-6)
              expect(drawn.has(k), `${x},${y},${z}`).toBe(true);
          }
        }
      }
    }
    g.dispose();
  });
});
