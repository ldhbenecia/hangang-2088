import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import { railTracks } from '../src/infra/bridges';
import { boatPaths, buildBoats, planBoats } from '../src/neon/boats';
import { buildFountains } from '../src/neon/fountain';
import { SCHED_W, createNeonUniforms } from '../src/neon/glsl';
import { buildHalos, buildReflections } from '../src/neon/signs';
import { buildTraffic, pathTextures } from '../src/neon/traffic';
import { buildTrains, planTrains, railLines } from '../src/neon/trains';
import { schedU } from '../src/neon/vehicleLod';

const bridge = LAYOUT.bridges.find((b) => b.id === 'br-dongho')!;
const rail = railLines(
  new Map([
    [
      bridge.id,
      railTracks(bridge).map((t) => ({ points: t.map((p) => ({ x: p[0], y: p[1], z: p[2] })) })),
    ],
  ]),
);
const river = boatPaths(LAYOUT);
const FIRST = 5; // 차 몫의 줄 수
const filler = Array.from({ length: FIRST }, () => rail[0]!.path);

describe('함께 쓰는 경로 텍스처', () => {
  it('열차와 배의 번호가 차 뒤의 제 줄을 가리킨다', () => {
    const own = planTrains(rail);
    const shifted = planTrains(rail, FIRST, SCHED_W);
    const t = pathTextures(
      [...filler, ...rail.map((l) => l.path), ...river],
      [new Float32Array(SCHED_W * 4).fill(7), shifted.sched],
    );
    const data = t.stex.image.data as Float32Array;
    expect(shifted.cars.length).toBeGreaterThan(0);
    shifted.cars.forEach((c, i) => {
      expect(t.paths[c.path]).toBe(rail[own.cars[i]!.path]!.path);
      for (const time of [3, 61.5, 140])
        expect(schedU(data, c.sched!, time)).toBeCloseTo(
          schedU(own.sched, own.cars[i]!.sched!, time),
          6,
        );
    });
    const boats = planBoats(river, FIRST + rail.length);
    expect(boats.length).toBeGreaterThan(0);
    for (const b of boats) expect(t.paths[b.path]?.id).toMatch(/^boat-/);
    t.dispose();
  });
});

describe('셰이더 한 벌', () => {
  it('빛과 판의 형상에는 normal이 없다: 섞이면 같은 셰이더가 두 벌 컴파일된다', () => {
    const shared = createNeonUniforms();
    const plan = planTrains(rail, FIRST);
    const t = pathTextures([...filler, ...rail.map((l) => l.path), ...river], [plan.sched]);
    const car = { path: 0, u0: 0, speed: 0.01, dir: 1 as const, lane: 0, lift: 0, seed: 3 };
    const root = new THREE.Group().add(
      buildTraffic(shared, t, [car], new THREE.PerspectiveCamera(), plan.sched).group,
      buildTrains(shared, plan.cars, t).group,
      buildBoats(shared, planBoats(river, FIRST + rail.length), t).group,
      buildHalos(shared, []),
      buildReflections(shared, []),
      buildFountains(shared, []),
    );
    const unlit: string[] = [];
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || !(o.material instanceof THREE.ShaderMaterial)) return;
      const g = o.geometry as THREE.BufferGeometry;
      unlit.push(o.name);
      expect(g.hasAttribute('normal'), o.name).toBe(false);
    });
    expect(unlit).toEqual(expect.arrayContaining(['car-near-shade', 'car-near-lights']));
    expect(unlit.length).toBeGreaterThanOrEqual(6);
  });
});
