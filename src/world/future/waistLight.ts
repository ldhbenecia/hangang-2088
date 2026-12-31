import * as THREE from 'three';
import type { Env } from '../../core/types';
import type { GlowMap } from './waistGlow';

// 허리에서 내려오는 빛. 실제 광원 없이 땅과 옛 벽의 재질에 더한다
const WAIST_LIGHT_GLSL = /* glsl */ `
uniform sampler2D uWaistMap;
uniform vec3 uWaistBox; // 지도의 북서쪽 모서리 x, z와 1 / 한 변
uniform float uWaistGain;
uniform float uWaistWet;
varying vec3 vWaist; // 세계 좌표 m
vec3 waistLight(vec3 p) {
  vec2 q = (p.xz - uWaistBox.xy) * uWaistBox.z;
  if (uWaistGain <= 0.0 || q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) return vec3(0.0);
  vec4 t = texture2D(uWaistMap, q);
  float top = t.a * 255.0;
  return t.rgb * t.rgb * uWaistGain * (1.0 - smoothstep(top - 8.0, top + 1.0, p.y));
}
`;

const APPLY = /* glsl */ `
#include <lights_fragment_begin>
{
  float waistUp = inverseTransformDirection(normal, viewMatrix).y;
  float waistFace = waistUp > 0.0 ? mix(0.5, 1.0, waistUp) : 0.5 + 0.45 * waistUp;
  totalEmissiveRadiance += (min(diffuseColor.rgb, vec3(0.13)) + 0.008 + 0.016 * uWaistWet) * waistLight(vWaist) * waistFace
    * mix(1.0, 0.35, smoothstep(300.0, 1200.0, vViewPosition.z)); // 하늘에서 볼 때 도시가 뜨지 않게 한다
}
`;

export interface WaistLight {
  shine(m: THREE.Material): void; // 첫 컴파일 전에 부른다
  set(map: GlowMap): void;
  update(env: Env): void;
  dispose(): void;
}

const GAIN = 4;

export function createWaistLight(): WaistLight {
  const empty = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  empty.needsUpdate = true;
  let map: THREE.DataTexture | null = null;
  const uniforms = {
    uWaistMap: { value: empty as THREE.Texture },
    uWaistBox: { value: new THREE.Vector3(0, 0, 0) },
    uWaistGain: { value: 0 },
    uWaistWet: { value: 0 },
  };
  return {
    shine(m) {
      const base = m.onBeforeCompile.bind(m);
      const key = m.customProgramCacheKey(); // 덮어쓴 뒤에 부르면 모든 재질이 같은 열쇠가 된다
      m.onBeforeCompile = (shader, renderer) => {
        base(shader, renderer);
        Object.assign(shader.uniforms, uniforms);
        shader.vertexShader = shader.vertexShader
          .replace('void main() {', 'varying vec3 vWaist;\nvoid main() {')
          .replace(
            '#include <project_vertex>',
            '#include <project_vertex>\nvWaist = (modelMatrix * vec4(transformed, 1.0)).xyz;',
          );
        shader.fragmentShader = shader.fragmentShader
          .replace('void main() {', `${WAIST_LIGHT_GLSL}\nvoid main() {`)
          .replace('#include <lights_fragment_begin>', APPLY);
      };
      m.customProgramCacheKey = () => `${key}-waist`;
    },
    set(g) {
      map?.dispose();
      map = new THREE.DataTexture(g.data, g.size, g.size);
      map.minFilter = THREE.LinearMipmapLinearFilter;
      map.magFilter = THREE.LinearFilter;
      map.generateMipmaps = true;
      map.needsUpdate = true;
      uniforms.uWaistMap.value = map;
      uniforms.uWaistBox.value.set(g.x, g.z, 1 / g.span);
    },
    update(env) {
      uniforms.uWaistWet.value = env.wetness;
      uniforms.uWaistGain.value = map ? GAIN * env.nightFactor * env.powerOn * env.neonGain : 0;
    },
    dispose() {
      map?.dispose();
      empty.dispose();
    },
  };
}
