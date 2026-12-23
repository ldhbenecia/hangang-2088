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

export const nearItems = (
  items: readonly NearItem[],
  cam: { x: number; y: number; z: number },
  reach = REACH,
): NearItem[] =>
  items.filter((i) => (i.x - cam.x) ** 2 + (i.y - cam.y) ** 2 + (i.z - cam.z) ** 2 < reach * reach);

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
  const at = new THREE.Vector3(Infinity, 0, 0);
  let mesh: THREE.Mesh | null = null;
  let shown: NearItem[] = [];
  const clear = (): void => {
    if (!mesh) return;
    parent.remove(mesh);
    mesh.geometry.dispose();
    mesh = null;
  };
  return {
    add(more) {
      all = [...all, ...more];
      at.x = Infinity;
    },
    update(cam, on) {
      if (!on) {
        clear();
        shown = [];
        at.x = Infinity;
        return;
      }
      if (at.distanceToSquared(cam) < STEP * STEP) return;
      at.copy(cam);
      const next = nearItems(all, cam);
      if (next.length === shown.length && next.every((v, i) => v === shown[i])) return;
      shown = next;
      clear();
      const g = new GeoBuilder(cam.x, cam.z);
      for (const i of next) i.emit(g);
      const geo = g.build();
      if (!geo) return;
      mesh = new THREE.Mesh(geo, material);
      mesh.name = 'street-near-detail';
      mesh.position.set(cam.x, 0, cam.z);
      mesh.receiveShadow = true;
      parent.add(mesh);
    },
    dispose: clear,
  };
}
