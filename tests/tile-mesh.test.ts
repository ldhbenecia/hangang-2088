import * as THREE from 'three';
import { expect, it } from 'vitest';
import { tileMesh } from '../src/core/tileMesh';

function plane(): THREE.Mesh {
  const g = new THREE.PlaneGeometry(400, 200, 8, 4).rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial());
  m.name = 'plane';
  m.receiveShadow = true;
  return m;
}

const triangles = (index: ArrayLike<number>, start = 0, count = index.length): string[] => {
  const out: string[] = [];
  for (let t = start; t < start + count; t += 3) {
    out.push(`${index[t]},${index[t + 1]},${index[t + 2]}`);
  }
  return out;
};

it('모든 삼각형을 감김 그대로 한 번씩, 칸의 경계 구 안에 둔다', () => {
  const mesh = plane();
  const before = triangles(mesh.geometry.index!.array).sort();
  const { meshes: parts } = tileMesh(mesh, 100);
  expect(parts.length).toBe(8);
  const after: string[] = [];
  const p = new THREE.Vector3();
  for (const m of parts) {
    const g = m.geometry;
    expect(m.receiveShadow).toBe(true);
    expect(g.index).toBe(parts[0]!.geometry.index); // GPU 버퍼 하나를 함께 쓴다
    const { start, count } = g.drawRange;
    after.push(...triangles(g.index!.array, start, count));
    for (let k = start; k < start + count; k++) {
      p.fromBufferAttribute(g.getAttribute('position'), g.index!.getX(k));
      expect(g.boundingSphere!.distanceToPoint(p)).toBeLessThan(1e-3);
    }
  }
  expect(after.sort()).toEqual(before);
});
