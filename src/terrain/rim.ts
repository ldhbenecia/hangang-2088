import { glslFloat } from '../core/shaders/glsl';
import * as THREE from 'three';
import type { Ridge } from '../city/layout';
import { smoothstep } from '../city/math';
import { RIDGE_COLORS } from '../core/palette';
import { FOG_UNIFORMS } from '../core/shaders/emissiveFog';
import type { RidgeEnv } from './ridges';
import { rimBand } from './shape';

export { RIM_BAND, rimBand } from './shape';

// ridges.ts의 능선 바닥 안개(fog + 0.22)와 같아야 지면이 벽과 같은 색으로 끝난다.
export function rimWallFog(ridge: Pick<Ridge, 'fog'>): number {
  return ridge.fog + (1 - ridge.fog) * 0.22;
}

// 셰이더의 smoothstep과 같은 식이다.
export function rimWeight(r: number, band: { start: number; end: number }): number {
  return smoothstep(band.start, band.end, r);
}

export const RIM_WORLD = 'vRimWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;';

export interface Rim {
  patch(material: THREE.Material): void; // onBeforeCompile을 덮어쓰므로 다른 패치보다 먼저 건다
  patchShader(shader: THREE.WebGLProgramParametersWithUniforms): void;
  update(env: RidgeEnv): void;
  dispose(): void;
}

// ridges 셰이더가 칠하는 능선 바닥색과 같은 식이어야 한다(선형).
export function rimWallColor(
  horizon: THREE.Color,
  env: Pick<RidgeEnv, 'dayFactor' | 'rain' | 'fogColor'> & { clear?: number },
  base: THREE.Color,
  wallFog: number,
  out: THREE.Color,
): THREE.Color {
  const fog = 1 - (1 - wallFog * (1 - 0.45 * (env.clear ?? 0))) * (1 - 0.75 * env.rain); // ridges.ts의 uClear 감쇠와 같다
  const r = env.rain;
  const day = env.dayFactor;
  const ch = (b: number, h: number, f: number): number =>
    (b + (h * 0.28 - b) * day) * (1 - fog) + (h + (f - h) * r) * fog;
  return out.setRGB(
    ch(base.r, horizon.r, env.fogColor.r),
    ch(base.g, horizon.g, env.fogColor.g),
    ch(base.b, horizon.b, env.fogColor.b),
  );
}

// 원판 가장자리가 보이지 않게 지면을 능선 바닥색으로 바랜다. 색은 FOG_UNIFORMS로 모든 안개 재질이 공유한다.
export function createRim(ridge: Ridge): Rim {
  const base = new THREE.Color().setHex(RIDGE_COLORS[ridge.id]);
  const band = rimBand(ridge);
  const fog = rimWallFog(ridge);
  const sun = new THREE.Color();
  const anti = new THREE.Color();
  const far = FOG_UNIFORMS.cityFogFar.value;
  const farSun = FOG_UNIFORMS.cityFogFarSun.value;
  const farAnti = FOG_UNIFORMS.cityFogFarAnti.value;
  const tail = /* glsl */ `
#ifdef CITY_FOG
  gl_FragColor.rgb = mix( gl_FragColor.rgb, cityFogFarColor(), smoothstep( ${glslFloat(band.start, 3)}, ${glslFloat(band.end, 3)}, length( vRimWorld.xz ) ) );
#endif
`;
  const patchShader = (shader: THREE.WebGLProgramParametersWithUniforms): void => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRimWorld;')
      .replace('#include <project_vertex>', `#include <project_vertex>\n${RIM_WORLD}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRimWorld;')
      .replace('#include <fog_fragment>', `#include <fog_fragment>\n${tail}`);
  };
  return {
    patch(material) {
      material.onBeforeCompile = patchShader;
      material.customProgramCacheKey = () =>
        `terrain-rim:${glslFloat(band.start, 3)}:${glslFloat(band.end, 3)}`;
    },
    patchShader,
    update(env) {
      rimWallColor(env.horizon, env, base, fog, sun);
      rimWallColor(env.horizonAnti, env, base, fog, anti);
      farSun[0] = sun.r;
      farSun[1] = sun.g;
      farSun[2] = sun.b;
      farAnti[0] = anti.r;
      farAnti[1] = anti.g;
      farAnti[2] = anti.b;
      far[2] = env.dayFactor * (1 - 0.8 * env.clear); // 맑은 낮은 먼 연무가 옅다
    },
    dispose() {
      far[2] = 0;
    },
  };
}
