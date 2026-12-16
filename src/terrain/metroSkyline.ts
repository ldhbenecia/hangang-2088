import * as THREE from 'three';
import type { Ridge } from '../city/layout';
import { buildMetroArrays, planMetro } from './metroPlan';

export interface MetroSkyline {
  mesh: THREE.Mesh;
  dispose(): void;
}

// 능선 재질을 그대로 써서 셰이더 프로그램이 늘지 않는다
export function createMetroSkyline(
  ridges: readonly Ridge[],
  material: THREE.ShaderMaterial,
): MetroSkyline {
  const a = buildMetroArrays(planMetro(ridges));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(a.position, 3));
  g.setAttribute('color', new THREE.BufferAttribute(a.color, 3));
  g.setAttribute('aFog', new THREE.BufferAttribute(a.fog, 1));
  g.setAttribute('aTop', new THREE.BufferAttribute(a.top, 1));
  g.setAttribute('aMetro', new THREE.BufferAttribute(a.metro, 3));
  g.setIndex(new THREE.BufferAttribute(a.index, 1));
  g.computeBoundingSphere();
  const mesh = new THREE.Mesh(g, material);
  mesh.name = 'metro-skyline';
  mesh.matrixAutoUpdate = false;
  return {
    mesh,
    dispose() {
      g.dispose();
    },
  };
}
