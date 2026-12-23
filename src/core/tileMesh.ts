import * as THREE from 'three';

export const STATIC_TILE = 900; // m, 작을수록 더 덜어 내지만 드로콜이 는다

export interface TileRange {
  start: number;
  count: number;
  sphere: THREE.Sphere;
}

// 삼각형을 무게중심이 든 칸별로 모은다. 정점은 그대로 두고 인덱스 순서만 바뀌며, 칸 안의 순서는 지킨다
export function tileIndex(
  pos: ArrayLike<number>,
  index: ArrayLike<number>,
  size: number, // m
): { index: Uint32Array<ArrayBuffer>; tiles: TileRange[] } {
  const byTile = new Map<string, number[]>();
  for (let t = 0; t + 2 < index.length; t += 3) {
    let x = 0;
    let z = 0;
    for (let k = 0; k < 3; k++) {
      const v = (index[t + k] ?? 0) * 3;
      x += (pos[v] ?? 0) / 3;
      z += (pos[v + 2] ?? 0) / 3;
    }
    const key = `${Math.floor(x / size)},${Math.floor(z / size)}`;
    const tris = byTile.get(key);
    if (tris) tris.push(t);
    else byTile.set(key, [t]);
  }
  const out = new Uint32Array(index.length);
  const tiles: TileRange[] = [];
  const box = new THREE.Box3();
  const p = new THREE.Vector3();
  let at = 0;
  for (const tris of byTile.values()) {
    const start = at;
    box.makeEmpty();
    for (const t of tris) {
      for (let k = 0; k < 3; k++) {
        const v = index[t + k] ?? 0;
        out[at++] = v;
        box.expandByPoint(p.set(pos[v * 3] ?? 0, pos[v * 3 + 1] ?? 0, pos[v * 3 + 2] ?? 0));
      }
    }
    tiles.push({ start, count: at - start, sphere: box.getBoundingSphere(new THREE.Sphere()) });
  }
  return { index: out, tiles };
}

// 지도 전체를 덮는 정적 메시를 칸별 메시로 나눠 화면 밖(그림자 패스 포함) 칸을 그리지 않게 한다.
// 버퍼와 재질은 모든 칸이 함께 쓴다. 원래 지오메트리는 부른 쪽이 해제하고, 칸은 group의 dispose로 해제한다
export function tileMesh(
  mesh: THREE.Mesh,
  size: number,
): { group: THREE.Group; meshes: THREE.Mesh[]; dispose(): void } {
  const g = mesh.geometry;
  if (!g.index) throw new Error(`tileMesh: ${mesh.name} has no index`);
  const { index, tiles } = tileIndex(g.getAttribute('position').array, g.index.array, size);
  const shared = new THREE.BufferAttribute(index, 1);
  g.setIndex(shared);
  const group = new THREE.Group();
  group.name = mesh.name;
  group.matrixAutoUpdate = false;
  const meshes = tiles.map((t) => {
    const part = new THREE.BufferGeometry();
    for (const [name, a] of Object.entries(g.attributes)) part.setAttribute(name, a);
    part.setIndex(shared);
    part.setDrawRange(t.start, t.count);
    part.boundingSphere = t.sphere;
    const m = new THREE.Mesh(part, mesh.material);
    m.name = mesh.name;
    m.castShadow = mesh.castShadow;
    m.receiveShadow = mesh.receiveShadow;
    m.renderOrder = mesh.renderOrder;
    m.matrixAutoUpdate = false;
    return m;
  });
  group.add(...meshes);
  return {
    group,
    meshes,
    dispose() {
      for (const m of meshes) m.geometry.dispose();
    },
  };
}
