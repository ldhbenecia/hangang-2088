import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { Ctx } from '../src/core/types';
import { GeoBuilder } from '../src/buildings/builder';
import { createChunkLods } from '../src/buildings/chunkLod';
import { plain } from '../src/buildings/shapes';
import type { Chunk } from '../src/buildings/chunks';

const GRID = { halfX: 1000, halfZ: 500, size: 1000 }; // 두 칸: x -1000..0, 0..1000
const chunk = (i: number): Chunk => {
  const x = -500 + i * 1000;
  return {
    i,
    j: 0,
    o: { x, z: 0 },
    l1: new GeoBuilder(x, 0),
    l2: new GeoBuilder(x, 0),
    lod0: [(b) => b.box(x, 0, 0, 2, 2, 2, 0, plain(0x808080, 0.5))],
  };
};

function setup(): { lods: ReturnType<typeof createChunkLods>; group: THREE.Group } {
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(-500, 10, 0);
  camera.updateMatrixWorld();
  const ctx = {
    camera,
    env: { quality: 'high' },
    onQuality: () => () => undefined,
    requestShadowUpdate: () => undefined,
  } as unknown as Ctx; // createChunkLods가 쓰는 필드만 채운 시험용 ctx
  const group = new THREE.Group();
  const m = new THREE.MeshBasicMaterial();
  const lods = createChunkLods(ctx, group, [chunk(0), chunk(1)], m, m, false, GRID);
  return { lods, group };
}

describe('late LOD0 detail', () => {
  it('adds a part to the nearest chunk and rebuilds its LOD0', () => {
    const { lods } = setup();
    expect(lods.lod0Count()).toBe(1);
    let drawn = 0;
    expect(lods.addLod0(-400, 0, () => drawn++)).toBe(true);
    expect(lods.lod0Count()).toBe(1); // 새 LOD0이 다 될 때까지 옛것을 둔다
    lods.update(Infinity);
    expect(lods.lod0Count()).toBe(1);
    expect(drawn).toBe(1);
  });

  it('keeps the near chunk at LOD0 on every frame while the detail rebuilds', () => {
    const { lods, group } = setup();
    lods.update(0);
    const near = group.children[0] as THREE.Group;
    const meshes = (): THREE.Object3D[] => near.children.slice(2); // 0, 1은 LOD1, LOD2
    expect(meshes().filter((o) => o.visible)).toHaveLength(1);
    const before = meshes()[0];
    lods.addLod0(-400, 0, () => undefined);
    lods.update(0); // 예산 0: 새 LOD0은 아직
    expect(meshes()).toEqual([before]);
    expect(before?.visible).toBe(true);
    lods.update(Infinity);
    expect(meshes()).toHaveLength(1);
    expect(meshes()[0]).not.toBe(before);
    expect(meshes()[0]?.visible).toBe(true);
  });

  it('maps points past the map edge to the edge chunk', () => {
    const { lods } = setup();
    expect(lods.addLod0(3000, 0, () => undefined)).toBe(true);
    expect(lods.lod0Count()).toBe(1); // 먼 칸이라 LOD0이 없었으니 다시 만들 것도 없다
  });
});
