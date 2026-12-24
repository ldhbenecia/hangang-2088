import * as THREE from 'three';
import type { Ctx } from '../core/types';
import { infraColors } from './colors';
import type { MeshData } from './mesh';
import { createParts } from './parts';

const START_FRAME = 2; // 첫 프레임은 update와 그리기가 한 번에 돈다. 그다음 프레임에 만든다
const RISE_M = 3; // 매점 높이만큼 땅속에서 올라온다
const RISE_S = 0.8;
const LIT = 0.05; // env.powerOn이 이보다 크면 이미 화면이 보인다

export const riseAt = (t: number): number => {
  const u = Math.min(1, Math.max(0, t / RISE_S));
  return -RISE_M * (1 - u) ** 3;
};

interface ParkMaterials {
  paint: THREE.Material;
  solid: THREE.Material;
  glow: THREE.Material;
}

// 한강공원은 첫 프레임 뒤에 만든다: 계획과 형상이 30 ms쯤 걸린다. 청크를 못 받으면 둔치만 남는다
export function createParkLoader(
  ctx: Ctx,
  parent: THREE.Group,
  mats: ParkMaterials,
  toGeometry: (m: MeshData, pulse?: boolean) => THREE.BufferGeometry,
): { update(dt: number): void; dispose(): void } {
  const chunk = import('./riverPark').catch((err: unknown) => {
    console.warn('[infra] river park skipped', err);
    return null;
  });
  const group = new THREE.Group();
  group.name = 'river-park';
  const geometries: THREE.BufferGeometry[] = [];
  let frames = 0;
  let since = -1; // s, 늦게 도착해 올라오는 중이면 0부터
  let disposed = false;

  const attach = async (): Promise<void> => {
    const m = await chunk;
    if (!m || disposed) return;
    const base = createParts();
    const parts = { ...base, steel: base.concrete }; // 드로콜 하나로 합친다. 재질은 거칠기만 다르다
    m.buildRiverPark(ctx.LAYOUT, parts, infraColors());
    for (const [data, mat, name] of [
      [parts.markings, mats.paint, 'park-paint'],
      [parts.concrete, mats.solid, 'park-solid'],
      [parts.glow, mats.glow, 'park-glow'],
    ] as const) {
      const g = toGeometry(data, mat === mats.glow);
      geometries.push(g);
      const mesh = new THREE.Mesh(g, mat);
      mesh.name = name;
      mesh.castShadow = mat === mats.solid;
      mesh.receiveShadow = mat !== mats.glow;
      group.add(mesh);
    }
    if (ctx.env.powerOn > LIT) {
      since = 0;
      group.position.y = riseAt(0);
    }
    parent.add(group);
    ctx.requestShadowUpdate();
  };

  return {
    update(dt) {
      if (frames < START_FRAME && ++frames === START_FRAME) void attach();
      if (since < 0) return;
      since += dt;
      group.position.y = riseAt(since);
      if (since < RISE_S) return;
      since = -1;
      ctx.requestShadowUpdate();
    },
    dispose() {
      disposed = true;
      for (const g of geometries) g.dispose();
    },
  };
}
