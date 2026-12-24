import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// 원본 attribute를 공유하므로 원본 dispose는 안전
export function toInstanced(g: THREE.BufferGeometry): THREE.InstancedBufferGeometry {
  const ig = new THREE.InstancedBufferGeometry();
  ig.setIndex(g.getIndex());
  for (const [name, attr] of Object.entries(g.attributes)) ig.setAttribute(name, attr);
  g.dispose();
  return ig;
}

// 빛과 판(glow.ts, pathDecal.ts)은 normal을 읽지 않는다. 형상마다 있고 없으면 같은 셰이더가 두 벌 컴파일된다
export function toInstancedUnlit(g: THREE.BufferGeometry): THREE.InstancedBufferGeometry {
  return toInstanced(g.deleteAttribute('normal'));
}

export function setInstanceAttributes(
  g: THREE.InstancedBufferGeometry,
  count: number,
  attrs: Record<string, { size: number; data: Float32Array }>,
): THREE.InstancedBufferGeometry {
  for (const [name, a] of Object.entries(attrs)) {
    g.setAttribute(name, new THREE.InstancedBufferAttribute(a.data, a.size));
  }
  g.instanceCount = count;
  return g;
}

export function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return g;
}
