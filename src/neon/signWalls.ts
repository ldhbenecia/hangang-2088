import * as THREE from 'three';
import type { Layout } from '../city/layout';
import { MATERIAL, NEON } from '../core/palette';
import type { Quality } from '../core/types';
import { setInstanceAttributes, toInstancedUnlit } from './geom';
import { GlowMode, glowMaterial } from './glow';
import type { NeonUniforms } from './glsl';
import { later } from './lanes';
import type { Placement, SignFace } from './signBase';
import { buildFlatSigns } from './signs';
import { buildWallAtlas } from './signWallArt';
import { wallCatalog, type WallCatalog } from './signWallCatalog';
import { cityWallSteps, type WallChunk } from './signWallCity';
import { packBoxes, packGlow, type BoxPack, type GlowPack } from './signPack';
import type { BulbString } from './strings';

const REACH = 700; // m, 간판 셰이더의 먼 페이드가 끝나는 거리(signs.ts)
const NEAR = 260; // m, 상자와 벽에 비친 빛

export function glowMesh(shared: NeonUniforms, atlas: THREE.Texture, p: GlowPack): THREE.Mesh {
  const geo = setInstanceAttributes(toInstancedUnlit(new THREE.PlaneGeometry(1, 1)), p.count, {
    iPos: { size: 4, data: p.iPos },
    iColor: { size: 4, data: p.iColor },
    iRect: { size: 4, data: p.iRect },
    iParam: { size: 4, data: p.iParam },
    iSize: { size: 2, data: p.iSize },
  });
  const mat = glowMaterial(shared, GlowMode.holo, {
    atlas,
    tint: new THREE.Color(NEON.neonCyan.hex),
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 2;
  return mesh;
}

export function boxMesh(
  p: BoxPack,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geo, mat, 0);
  mesh.instanceMatrix = new THREE.InstancedBufferAttribute(p.matrix, 16);
  mesh.count = p.count;
  return mesh;
}

export const signMetal = (): THREE.MeshStandardMaterial =>
  new THREE.MeshStandardMaterial({ color: MATERIAL.bracing, metalness: 0.8, roughness: 0.5 });

export interface SignWalls {
  group: THREE.Group;
  count: number;
  update(camera: THREE.Vector3, quality: Quality, on: boolean): void;
  dispose(): void;
}

export async function buildSignWalls(
  shared: NeonUniforms,
  renderer: THREE.WebGLRenderer,
  L: Layout,
  faces: readonly (readonly SignFace[])[],
  P: Placement,
  strings: readonly BulbString[],
): Promise<SignWalls | null> {
  const cat = wallCatalog();
  const chunks = await later(cityWallSteps(L, faces, P, strings, cat));
  const atlas = buildWallAtlas(cat, renderer);
  if (!atlas) return null;
  return signWallGroup(shared, atlas, cat, chunks);
}

function signWallGroup(
  shared: NeonUniforms,
  atlas: THREE.Texture,
  cat: WallCatalog,
  chunks: readonly WallChunk[],
): SignWalls {
  const group = new THREE.Group();
  group.name = 'neon-sign-walls';
  const box = new THREE.BoxGeometry(1, 1, 1);
  const metal = signMetal();
  let flatMat: THREE.Material | null = null;
  let glowMat: THREE.Material | null = null;
  const parts = chunks.map((c) => {
    const flat = buildFlatSigns(shared, atlas, cat, c.quads);
    const glow = glowMesh(shared, atlas, packGlow(cat.cells, c.glows));
    const boxes = boxMesh(packBoxes(c.boxes), box, metal);
    // 덩어리마다 재질을 새로 두지 않고 첫 재질을 같이 쓴다
    if (flatMat) (flat.material as THREE.Material).dispose();
    if (glowMat) (glow.material as THREE.Material).dispose();
    flat.material = flatMat ??= flat.material as THREE.Material;
    glow.material = glowMat ??= glow.material as THREE.Material;
    const sphere = new THREE.Sphere(new THREE.Vector3(c.x, c.y, c.z), c.r);
    flat.geometry.boundingSphere = sphere;
    glow.geometry.boundingSphere = sphere;
    boxes.boundingSphere = sphere;
    flat.frustumCulled = glow.frustumCulled = boxes.frustumCulled = true;
    flat.name = 'neon-wall-signs';
    glow.name = 'neon-wall-glow';
    boxes.name = 'neon-wall-boxes';
    group.add(flat, glow, boxes);
    return { sphere, flat, glow, boxes };
  });
  return {
    group,
    count: chunks.reduce((n, c) => n + c.quads.length, 0),
    update(camera, quality, on) {
      for (const p of parts) {
        const d = p.sphere.center.distanceTo(camera) - p.sphere.radius;
        p.flat.visible = on && d < REACH;
        p.boxes.visible = on && d < NEAR;
        p.glow.visible = on && d < NEAR && quality !== 'low';
      }
    },
    dispose() {
      for (const p of parts) {
        p.flat.geometry.dispose();
        p.glow.geometry.dispose();
        p.boxes.dispose();
      }
      flatMat?.dispose();
      glowMat?.dispose();
      box.dispose();
      metal.dispose();
      atlas.dispose();
    },
  };
}
