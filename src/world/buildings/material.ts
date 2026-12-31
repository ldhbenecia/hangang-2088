import * as THREE from 'three';
import { createFacadeDetail } from '../../buildings/facadeDetail';
import { createFacadeMaterial, createFacadeUniforms } from '../../buildings/facadeMaterial';
import { fillColorOrNight } from '../../core/color';
import type { Ctx, Env } from '../../core/types';
import { materialGlsl } from '../../materials/glsl';
import { WALL } from '../../materials/layers';
import { createMaterialLibrary, type MaterialLibrary } from '../../materials/library';
import { bindMaterial, type MaterialUniforms } from '../../materials/uniforms';
import type { TileBuildingsMesh } from './types';

export interface WorldFacade {
  near: THREE.MeshStandardMaterial; // 창 너머 방과 가게 안을 그린다
  mid: THREE.MeshStandardMaterial;
  walls: MaterialUniforms; // future의 타워 외피가 나눠 쓴다
  update(env: Env, dt: number, elapsed: number): void;
  dispose(): void;
}

const WALL_VERT = /* glsl */ `
attribute vec4 aWall;
varying float vHeight;
varying float vStreet;
flat varying float vLayer;
`;

const WALL_FRAG = /* glsl */ `
varying float vHeight; // m, 땅에서 잰 높이
varying float vStreet; // 길 쪽 벽 1
flat varying float vLayer;
`;

// 질감, 땅 가까이의 때, 옥상에서 흘러내린 빗물 자국
const WALL_MAIN = /* glsl */ `
  vec2 wallP = vec2(vDet.x, -vDet.y);
  vec2 wallDx = dFdx(wallP);
  vec2 wallDy = dFdy(wallP);
  float streak = texture(uWallDetail, vec3(vFace.x / 5.3, vFace.y / 61.0, ${WALL.plaster}.0)).r * 3.0 - 1.0;
  WallSurface wallS = WallSurface(vec3(1.0), vec2(0.0), 0.0);
  float wallOn = 0.0;
  if (vLayer < 200.0) {
    wallOn = 1.0 - fGlass;
    wallS = wallSurface(int(vLayer + 0.5), wallP, wallDx, wallDy);
    float dirt = 0.4 * exp(-vHeight / 1.6) + 0.45 * uWallMix * clamp(streak * 1.6, 0.0, 1.0);
    diffuseColor.rgb *= mix(vec3(1.0), wallS.tint * (1.0 - dirt), wallOn);
    fRough = clamp(fRough + wallS.rough * wallOn, 0.05, 1.0);
  }
  diffuseColor.rgb *= 1.0 - 0.5 * exp(-vHeight / 0.35); // 땅과 맞닿은 그늘
  float poles = 0.7 + 0.3 * cos(vFace.x * 0.39); // 스마트 폴 간격(16 m)으로 밝고 어둡다
  fEmit += diffuseColor.rgb * (1.0 - fGlass) * vec3(0.72, 0.88, 1.0) * vStreet * poles * exp(-vHeight / 6.0) * 0.45 * uLamps;
`;

const WALL_NORMAL = /* glsl */ `
  if (wallOn > 0.0) {
    vec3 wallUp = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
    vec3 wallAlong = cross(wallUp, normal);
    if (dot(wallAlong, wallAlong) > 1e-4)
      normal = normalize(normal + (normalize(wallAlong) * wallS.slope.x - wallUp * wallS.slope.y) * wallOn);
  }
`;

function addWalls(m: THREE.MeshStandardMaterial, lib: MaterialLibrary): void {
  const base = m.onBeforeCompile.bind(m);
  const key = m.customProgramCacheKey();
  m.onBeforeCompile = (shader, renderer) => {
    base(shader, renderer);
    bindMaterial('wall', lib.uniforms, shader.uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', `${WALL_VERT}\nvoid main() {`)
      .replace(
        'vInfo = aInfo;',
        'vInfo = aInfo;\nvHeight = aWall.x * 0.25;\nvStreet = aWall.y;\nvLayer = aWall.z;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', `${WALL_FRAG}${materialGlsl('wall')}\nvoid main() {`)
      .replace('#include <roughnessmap_fragment>', `${WALL_MAIN}\n#include <roughnessmap_fragment>`)
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>\n${WALL_NORMAL}`,
      );
  };
  m.customProgramCacheKey = () => `${key}-walls`;
}

// 타일 전부가 같이 쓰는 건물 재질. 정점 위치는 modelViewMatrix로만 옮긴다
export function createWorldFacade(ctx: Ctx): WorldFacade {
  const uniforms = createFacadeUniforms();
  const mid = createFacadeMaterial(uniforms, false);
  const near = createFacadeMaterial(uniforms, true);
  const detail = createFacadeDetail(ctx, uniforms);
  const walls = createMaterialLibrary({
    renderer: ctx.renderer,
    set: 'wall',
    quality: ctx.env.quality,
    onQuality: ctx.onQuality,
    wanted: () => ctx.env.powerOn >= 1,
  });
  addWalls(near, walls);
  return {
    near,
    mid,
    walls: walls.uniforms,
    update(env, dt, elapsed) {
      uniforms.uLitRatio.value = env.windowLitRatio;
      uniforms.uNight.value = env.nightFactor;
      uniforms.uLamps.value = env.lampsOn;
      fillColorOrNight(env, uniforms.uFillColor.value);
      if (env.surfaceFill) uniforms.uSkyFill.value.copy(env.surfaceFill);
      else uniforms.uSkyFill.value.setRGB(0, 0, 0);
      uniforms.uPower.value = env.powerOn;
      uniforms.uTime.value = elapsed;
      detail.update(dt);
      walls.update(dt);
    },
    dispose() {
      near.dispose();
      mid.dispose();
      uniforms.uDigits.value.dispose();
      detail.dispose();
      walls.dispose();
    },
  };
}

export function buildingsGeometry(m: TileBuildingsMesh): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(m.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(m.normal, 3, true));
  g.setAttribute('color', new THREE.BufferAttribute(m.color, 3, true));
  g.setAttribute('aFace', new THREE.BufferAttribute(m.aFace, 2));
  g.setAttribute('aWin', new THREE.Float16BufferAttribute(m.aWin, 4));
  g.setAttribute('aInfo', new THREE.Float16BufferAttribute(m.aInfo, 4));
  g.setAttribute('aWall', new THREE.BufferAttribute(m.aWall, 4));
  g.setIndex(new THREE.BufferAttribute(m.index, 1));
  const box = new THREE.Box3(
    new THREE.Vector3(...m.bounds.min),
    new THREE.Vector3(...m.bounds.max),
  );
  g.boundingBox = box;
  g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
  return g;
}
