import type * as THREE from 'three';
import type { Layout } from '../city/layout';
import { linearRgb } from '../core/color';
import { MATERIAL, NEON } from '../core/palette';
import { planRiverPark, type ParkItem } from '../infra/riverPark';
import type { NeonUniforms } from './glsl';
import { buildReflections, type DecalInstance } from './signs';

const lampPool = linearRgb(MATERIAL.streetLightCore, 0.24);
const kioskPool = linearRgb(NEON.windowWarm.hex, 0.4);
const LIFT = 0.07; // m, 둔치 길과 매점 마당보다 위
const REACH = 250; // m, 바닥 빛 셰이더(glow.ts)가 사라지는 거리
const FADE_S = 0.8;

// 산책로 가로등과 매점 앞 바닥의 빛. PointLight 없이 밤의 둔치가 읽히게 한다
export function parkPools(items: readonly ParkItem[]): DecalInstance[] {
  const out: DecalInstance[] = [];
  const add = (i: ParkItem, reach: number, width: number, color: DecalInstance['color']): void => {
    const [x, y, z] = i.p;
    out.push({
      x: x + i.out[0] * reach,
      y: y + LIFT,
      z: z + i.out[2] * reach,
      width,
      length: -1,
      color,
    });
  };
  for (const i of items) {
    if (i.kind === 'lamp') add(i, 0.75, 7.5, lampPool);
    else if (i.kind === 'kiosk') add(i, 3.6, 6.5, kioskPool);
  }
  return out;
}

export const nearPool = (
  pools: readonly { x: number; y: number; z: number }[],
  cam: { x: number; y: number; z: number },
): boolean => pools.some((p) => Math.hypot(p.x - cam.x, p.y - cam.y, p.z - cam.z) < REACH + 10);

export interface ParkLights {
  mesh: THREE.Mesh;
  update(dt: number, cam: THREE.Vector3, night: number, on: boolean): void;
  dispose(): void;
}

export function buildParkLights(shared: NeonUniforms, L: Layout): ParkLights {
  const pools = parkPools(planRiverPark(L).items);
  const power = { value: 0 }; // 늦게 도착해도 서서히 켜진다
  const mesh = buildReflections({ ...shared, uPower: power }, pools);
  mesh.name = 'park-lights';
  mesh.visible = false;
  let lit = 0;
  return {
    mesh,
    update(dt, cam, night, on) {
      lit = Math.min(1, lit + dt / FADE_S);
      power.value = shared.uPower.value * lit;
      mesh.visible = on && night > 0.01 && nearPool(pools, cam);
    },
    dispose() {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    },
  };
}
