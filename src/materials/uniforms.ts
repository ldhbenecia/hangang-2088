import * as THREE from 'three';
import type { MaterialSet } from './shared';

export interface MaterialUniforms {
  detail: { value: THREE.DataArrayTexture };
  hue: { value: THREE.DataArrayTexture };
  mix: { value: number };
}

export function arrayTexture(
  data: Uint8Array<ArrayBuffer> | null,
  size: number,
  h: number,
  depth: number,
): THREE.DataArrayTexture {
  const tex = new THREE.DataArrayTexture(data, size, h, depth);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

// 라이브러리(library.ts)보다 먼저 만들어 재질을 컴파일한다. 라이브러리가 붙기 전에는 바탕색 그대로다
export function createMaterialUniforms(): MaterialUniforms {
  const none = arrayTexture(new Uint8Array([85, 128, 128, 128]), 1, 1, 1);
  return { detail: { value: none }, hue: { value: none }, mix: { value: 0 } };
}

export function bindMaterial(
  set: MaterialSet,
  u: MaterialUniforms,
  into: Record<string, { value: unknown }>,
): void {
  const name = set === 'floor' ? 'uFloor' : 'uWall';
  into[`${name}Detail`] = u.detail;
  into[`${name}Hue`] = u.hue;
  into[`${name}Mix`] = u.mix;
}
