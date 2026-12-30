import * as THREE from 'three';
import { createFacadeDetail } from '../../buildings/facadeDetail';
import { createFacadeMaterial, createFacadeUniforms } from '../../buildings/facadeMaterial';
import { fillColorOrNight } from '../../core/color';
import type { Ctx, Env } from '../../core/types';
import type { TileBuildingsMesh } from './types';

export interface WorldFacade {
  near: THREE.MeshStandardMaterial; // 창 너머 방과 가게 안을 그린다
  mid: THREE.MeshStandardMaterial;
  update(env: Env, dt: number, elapsed: number): void;
  dispose(): void;
}

// 타일 전부가 같이 쓰는 건물 재질. 정점 위치는 modelViewMatrix로만 옮긴다
export function createWorldFacade(ctx: Ctx): WorldFacade {
  const uniforms = createFacadeUniforms();
  const mid = createFacadeMaterial(uniforms, false);
  const near = createFacadeMaterial(uniforms, true);
  const detail = createFacadeDetail(ctx, uniforms);
  return {
    near,
    mid,
    update(env, dt, elapsed) {
      uniforms.uLitRatio.value = env.windowLitRatio;
      uniforms.uNight.value = env.nightFactor;
      uniforms.uLamps.value = env.lampsOn;
      fillColorOrNight(env, uniforms.uFillColor.value);
      if (env.surfaceFill) uniforms.uSkyFill.value.copy(env.surfaceFill);
      else uniforms.uSkyFill.value.setRGB(0, 0, 0);
      uniforms.uPower.value = env.powerOn;
      uniforms.uTime.value = elapsed;
      detail.update(dt);
    },
    dispose() {
      near.dispose();
      mid.dispose();
      uniforms.uDigits.value.dispose();
      detail.dispose();
    },
  };
}

export function buildingsGeometry(m: TileBuildingsMesh): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(m.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(m.normal, 3, true));
  g.setAttribute('color', new THREE.BufferAttribute(m.color, 3, true));
  g.setAttribute('aFace', new THREE.BufferAttribute(m.aFace, 2));
  g.setAttribute('aWin', new THREE.Float16BufferAttribute(m.aWin, 4));
  g.setAttribute('aInfo', new THREE.Float16BufferAttribute(m.aInfo, 4));
  g.setAttribute('aWall', new THREE.BufferAttribute(m.aWall, 4));
  g.setIndex(new THREE.BufferAttribute(m.index, 1));
  const box = new THREE.Box3(
    new THREE.Vector3(...m.bounds.min),
    new THREE.Vector3(...m.bounds.max),
  );
  g.boundingBox = box;
  g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
  return g;
}
