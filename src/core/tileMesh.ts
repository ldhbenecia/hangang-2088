import * as THREE from 'three';

export interface TileRange {
  start: number;
  count: number;
  sphere: THREE.Sphere;
}

// 삼각형 수가 가장 많은 조각을 긴 축의 가운데에서 반으로 갈라 parts개로 만든다. 고정 격자는 빈 외곽까지
// 조각이 늘어 전경의 드로콜이 넘친다. 정점은 그대로 두고 인덱스 순서만 바뀌며, 조각 안의 순서는 지킨다
export function tileIndex(
  pos: ArrayLike<number>,
  index: ArrayLike<number>,
  parts: number,
): { index: Uint32Array<ArrayBuffer>; tiles: TileRange[] } {
  const n = Math.floor(index.length / 3);
  const cx = new Float32Array(n);
  const cz = new Float32Array(n);
  for (let t = 0; t < n; t++) {
    for (let k = 0; k < 3; k++) {
      const v = (index[t * 3 + k] ?? 0) * 3;
      cx[t] = (cx[t] ?? 0) + (pos[v] ?? 0) / 3;
      cz[t] = (cz[t] ?? 0) + (pos[v + 2] ?? 0) / 3;
    }
  }
  const range = (tris: Uint32Array, c: Float32Array): number => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const t of tris) {
      lo = Math.min(lo, c[t] ?? 0);
      hi = Math.max(hi, c[t] ?? 0);
    }
    return hi - lo;
  };
  const groups = [Uint32Array.from({ length: n }, (_, t) => t)];
  while (groups.length < parts) {
    groups.sort((a, b) => b.length - a.length);
    const big = groups[0];
    if (!big || big.length < 2) break;
    const c = range(big, cx) >= range(big, cz) ? cx : cz;
    const half = big.length >> 1;
    const mid = Float32Array.from(big, (t) => c[t] ?? 0).sort()[half] ?? 0;
    let ties = half; // 가운데 값과 같은 것 중 앞 조각에 들어갈 수
    for (const t of big) if ((c[t] ?? 0) < mid) ties--;
    const low = new Uint32Array(half);
    const high = new Uint32Array(big.length - half);
    let l = 0;
    let h = 0;
    for (const t of big) {
      const v = c[t] ?? 0;
      if (v < mid || (v === mid && ties-- > 0)) low[l++] = t;
      else high[h++] = t;
    }
    groups.splice(0, 1, low, high);
  }
  const out = new Uint32Array(n * 3);
  const box = new THREE.Box3();
  const p = new THREE.Vector3();
  let at = 0;
  const tiles = groups.map((tris): TileRange => {
    const start = at;
    box.makeEmpty();
    for (const t of tris) {
      for (let k = 0; k < 3; k++) {
        const v = index[t * 3 + k] ?? 0;
        out[at++] = v;
        box.expandByPoint(p.set(pos[v * 3] ?? 0, pos[v * 3 + 1] ?? 0, pos[v * 3 + 2] ?? 0));
      }
    }
    return { start, count: at - start, sphere: box.getBoundingSphere(new THREE.Sphere()) };
  });
  return { index: out, tiles };
}

// 지도 전체를 덮는 정적 메시를 조각으로 나눠 화면 밖(그림자 패스 포함) 조각을 그리지 않게 한다.
// 버퍼와 재질은 모든 조각이 함께 쓴다. 원래 지오메트리는 부른 쪽이 해제하고, 조각은 여기서 돌려준 dispose로 해제한다
export function tileMesh(
  mesh: THREE.Mesh,
  parts: number,
  split?: ReturnType<typeof tileIndex>, // 미리 나눠 둔 것이 있으면 그대로 쓴다
): { group: THREE.Group; meshes: THREE.Mesh[]; dispose(): void } {
  const g = mesh.geometry;
  if (!g.index) throw new Error(`tileMesh: ${mesh.name} has no index`);
  const { index, tiles } =
    split ?? tileIndex(g.getAttribute('position').array, g.index.array, parts);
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
