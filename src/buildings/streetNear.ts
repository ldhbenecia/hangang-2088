import * as THREE from 'three';
import { GeoBuilder } from './builder';

export interface NearItem {
  x: number;
  y: number;
  z: number;
  yaw: number;
  emit: (g: GeoBuilder) => void;
}

const REACH = 90; // m, 이 안의 소품에만 잔 디테일을 붙인다
const STEP = 15; // m, 카메라가 이만큼 움직이면 다시 고른다
const KEEP = 400; // 개, 구운 소품을 이만큼 넘게 들고 있으면 멀어진 것을 버린다

export const nearItems = (
  items: readonly NearItem[],
  cam: { x: number; y: number; z: number },
  reach = REACH,
): NearItem[] =>
  items.filter((i) => (i.x - cam.x) ** 2 + (i.y - cam.y) ** 2 + (i.z - cam.z) ** 2 < reach * reach);

// nearItems와 같은 답을 낸다. 비행 중에는 매 프레임 불리므로 좌표를 배열로 풀어 두고 할당 없이 훑는다
export function nearFinder(
  items: readonly NearItem[],
): (cam: { x: number; y: number; z: number }) => NearItem[] {
  const at = new Float64Array(items.length * 3);
  let top = -Infinity;
  items.forEach((i, k) => {
    at[k * 3] = i.x;
    at[k * 3 + 1] = i.y;
    at[k * 3 + 2] = i.z;
    top = Math.max(top, i.y);
  });
  return (cam) => {
    const out: NearItem[] = [];
    if (cam.y - top >= REACH) return out; // 높이 뜬 카메라에서는 훑을 것도 없다
    const { x, y, z } = cam;
    for (let k = 0; k < items.length; k++) {
      const dx = (at[k * 3] as number) - x;
      const dy = (at[k * 3 + 1] as number) - y;
      const dz = (at[k * 3 + 2] as number) - z;
      if (dx * dx + dy * dy + dz * dz < REACH * REACH) out.push(items[k] as NearItem);
    }
    return out;
  };
}

export interface NearDetail {
  add(more: readonly NearItem[]): void;
  update(cam: THREE.Vector3, on: boolean): void;
  dispose(): void;
}

export interface Baked {
  geo: THREE.BufferGeometry; // 같은 때 구운 소품들이 함께 쓴다. GPU에는 올리지 않는다
  ox: number;
  oz: number;
  v0: number;
  v1: number;
  i0: number;
  i1: number;
}

const COPIED = ['normal', 'color', 'aFace', 'aWin', 'aInfo'] as const; // position만 원점을 옮겨 쓴다

function bake(items: readonly NearItem[], out: Map<NearItem, Baked>): void {
  const at = items[0];
  if (!at) return;
  const g = new GeoBuilder(at.x, at.z);
  const marks = items.map((item) => {
    const v0 = g.vertexCount;
    const i0 = g.indexCount;
    item.emit(g);
    return { item, v0, i0, v1: g.vertexCount, i1: g.indexCount };
  });
  const geo = g.build();
  if (!geo) return;
  for (const { item, ...range } of marks) out.set(item, { geo, ox: at.x, oz: at.z, ...range });
}

type Attr = THREE.BufferAttribute;

// 구운 조각들을 (ox, oz) 원점의 버퍼 하나로 잇는다. GeoBuilder 하나에 차례로 그린 것과 같은 순서다
export class NearBuffer {
  readonly geo = new THREE.BufferGeometry();
  private verts = 0;
  private tris = 0;

  private grow(like: THREE.BufferGeometry, v: number, i: number): void {
    if (v <= this.verts && i <= this.tris) return;
    this.verts = Math.ceil(Math.max(v, this.verts) * 1.5);
    this.tris = Math.ceil(Math.max(i, this.tris) * 1.5);
    this.geo.dispose(); // 옛 GPU 버퍼를 놓는다
    for (const name of ['position', ...COPIED]) {
      const a = like.getAttribute(name) as Attr;
      const b = a.clone(); // Float16BufferAttribute 같은 종류와 normalized를 물려받는다
      const Arr = a.array.constructor as new (n: number) => THREE.TypedArray;
      b.array = new Arr(this.verts * a.itemSize);
      (b as { count: number }).count = this.verts;
      this.geo.setAttribute(name, b.setUsage(THREE.DynamicDrawUsage));
    }
    const index = new THREE.BufferAttribute(new Uint32Array(this.tris), 1);
    this.geo.setIndex(index.setUsage(THREE.DynamicDrawUsage));
  }

  fill(parts: readonly Baked[], ox: number, oz: number): void {
    const v = parts.reduce((n, p) => n + p.v1 - p.v0, 0);
    const i = parts.reduce((n, p) => n + p.i1 - p.i0, 0);
    this.geo.setDrawRange(0, i);
    const first = parts[0];
    if (!first || i === 0) return;
    this.grow(first.geo, v, i);
    const pos = this.geo.getAttribute('position') as Attr;
    const index = this.geo.getIndex() as Attr;
    let x0 = Infinity;
    let y0 = Infinity;
    let z0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    let z1 = -Infinity;
    let vn = 0;
    let n = 0;
    for (const p of parts) {
      const src = p.geo.getAttribute('position').array;
      const dx = p.ox - ox;
      const dz = p.oz - oz;
      for (let k = p.v0, o = vn * 3; k < p.v1; k++, o += 3) {
        const x = (src[k * 3] as number) + dx;
        const y = src[k * 3 + 1] as number;
        const z = (src[k * 3 + 2] as number) + dz;
        pos.array[o] = x;
        pos.array[o + 1] = y;
        pos.array[o + 2] = z;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        if (z < z0) z0 = z;
        if (z > z1) z1 = z;
      }
      for (const name of COPIED) {
        const a = p.geo.getAttribute(name) as Attr;
        const s = a.itemSize;
        const to = this.geo.getAttribute(name) as Attr;
        to.array.set(a.array.subarray(p.v0 * s, p.v1 * s), vn * s);
      }
      const from = (p.geo.getIndex() as Attr).array;
      const shift = vn - p.v0;
      for (let k = p.i0; k < p.i1; k++) index.array[n++] = (from[k] as number) + shift;
      vn += p.v1 - p.v0;
    }
    const box = (this.geo.boundingBox ??= new THREE.Box3());
    box.min.set(x0, y0, z0);
    box.max.set(x1, y1, z1);
    box.getBoundingSphere((this.geo.boundingSphere ??= new THREE.Sphere()));
    for (const name of ['position', ...COPIED]) {
      const a = this.geo.getAttribute(name) as Attr;
      a.clearUpdateRanges();
      a.addUpdateRange(0, v * a.itemSize);
      a.needsUpdate = true;
    }
    index.clearUpdateRanges();
    index.addUpdateRange(0, i);
    index.needsUpdate = true;
  }
}

export function createNearBaker(): (items: readonly NearItem[]) => Baked[] {
  const baked = new Map<NearItem, Baked>();
  return (items) => {
    bake(
      items.filter((i) => !baked.has(i)),
      baked,
    );
    if (baked.size > KEEP) {
      const keep = new Set(items);
      for (const i of baked.keys()) if (!keep.has(i)) baked.delete(i);
    }
    return items.flatMap((i) => baked.get(i) ?? []);
  };
}

export interface NearDetail {
  add(more: readonly NearItem[]): void;
  update(cam: THREE.Vector3, on: boolean): void;
  dispose(): void;
}

// 가까운 소품의 디테일을 메시 하나로 합친다: 드로콜은 최대 하나, 높이 올라가면 0
export function createNearDetail(
  items: readonly NearItem[],
  parent: THREE.Group,
  material: THREE.Material,
): NearDetail {
  let all = items;
  let find = nearFinder(all);
  const last = new THREE.Vector3(Infinity, 0, 0);
  const parts = createNearBaker();
  const buffer = new NearBuffer();
  const mesh = new THREE.Mesh(buffer.geo, material);
  mesh.name = 'street-near-detail';
  mesh.receiveShadow = true;
  mesh.visible = false;
  parent.add(mesh);
  let shown: NearItem[] = [];
  return {
    add(more) {
      all = [...all, ...more];
      find = nearFinder(all);
      last.x = Infinity;
    },
    update(cam, on) {
      if (!on) {
        mesh.visible = false;
        shown = [];
        last.x = Infinity;
        return;
      }
      if (last.distanceToSquared(cam) < STEP * STEP) return;
      last.copy(cam);
      const next = find(cam);
      if (next.length === shown.length && next.every((v, i) => v === shown[i])) return;
      shown = next;
      buffer.fill(parts(next), cam.x, cam.z);
      mesh.position.set(cam.x, 0, cam.z);
      mesh.visible = buffer.geo.drawRange.count > 0;
    },
    dispose() {
      parent.remove(mesh);
      buffer.geo.dispose();
    },
  };
}
