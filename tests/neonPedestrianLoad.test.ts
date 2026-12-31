import * as THREE from 'three';
import { expect, it } from 'vitest';
import type { Env } from '../src/core/types';
import { createNeonUniforms } from '../src/neon/glsl';
import { buildPedestrians } from '../src/neon/pedestrians';
import { RobotKind, RobotMode, type Robot } from '../src/neon/robots';
import { packPeople, type Life } from '../src/neon/streetLifeData';
import { STAND, type Walker } from '../src/neon/walkerMotion';

const place = (x: number): Life => {
  const a = [x, 0, -6] as const;
  const still = { a, b: a, speed: 0, phase: 0, side: 1, shift: 0, yaw: 0, road: -1, s: 0 };
  const walker: Walker = { ...still, kind: STAND, delay: 0, act: 0, color: 0, umbrella: 0, sit: 0 };
  const robot: Robot = {
    ...still,
    kind: RobotKind.guide,
    mode: RobotMode.stay,
    seed: 0,
    shell: 0xffffff,
    accent: 0xffffff,
  };
  return {
    people: packPeople([walker], () => 'core'),
    robots: { street: [robot], yard: [], big: [], sky: [] },
  };
};

it('준비하는 동안 바뀐 배치가 처음 받은 배치에 덮이지 않는다', async () => {
  const folk = buildPedestrians(
    createNeonUniforms(),
    Promise.resolve(place(0)),
    () => ({ period: 0, open: [0, 0] }),
    true,
    false,
  );
  folk.load(place(5000));
  const drawn = (name: string): number =>
    (folk.mesh.getObjectByName(name) as THREE.Mesh | undefined)?.geometry.drawRange.count ?? 0;
  for (let i = 0; i < 500 && !folk.mesh.getObjectByName('neon-robots'); i++)
    await new Promise((ok) => setTimeout(ok, 5));
  const camera = new THREE.PerspectiveCamera();
  const env = { rain: 0, timeOfDay: 0.8, quality: 'high' } as Env;
  const look = (x: number): [number, number] => {
    camera.position.set(x, 1.7, 0);
    camera.updateMatrixWorld();
    for (let i = 0; i < 3; i++) folk.update(camera, env);
    return [drawn('neon-pedestrians'), drawn('neon-robots')];
  };
  const [people, robots] = look(5000);
  expect(people).toBeGreaterThan(0);
  expect(robots).toBeGreaterThan(0);
  expect(look(0)).toEqual([0, 0]);
  folk.dispose();
});
