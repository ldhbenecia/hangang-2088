import * as THREE from 'three';
import { LOD_BAND, NEAR_R } from './vehicleLod';
import { PATH_PARS, neonMaterial, type NeonUniforms } from './glsl';

export const SHADOW_EDGE = 0.45; // m, 그늘이 차 밖으로 옅어지는 폭
const SHADOW_Y = 0.04; // m, 노면 위
const WAKE_Y = 0.12; // m, 수면 위

// 경로를 따라 움직이는 얇은 반투명 판. 차 밑 그늘과 배의 항적이 셰이더 하나를 나눠 쓴다.
// shadow: position은 모서리(±1, 0, ±1), iDim은 차 크기(길이, 높이, 폭).
// wake: position은 (뒤로 간 비율 0~1, 가로 -1~1, 항적 길이 m), iDim.x는 배 폭의 반
const VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uWake;
  attribute vec3 iDim;
  varying vec3 vMark;
  varying vec2 vHalf;
  varying float vKeep;
  #include <fog_pars_vertex>
  ${PATH_PARS}
  void main() {
    vec3 P; vec3 F; vec3 R; float fade;
    vehicleFrame(P, F, R, fade);
    vec3 world;
    if (uWake > 0.5) {
      float halfW = iDim.x * (0.95 + 2.6 * pow(max(position.x, 0.0), 0.8));
      world = P + R * position.y * halfW + vec3(0.0, ${WAKE_Y.toFixed(2)}, 0.0);
      vMark = vec3(position.xy, position.x * position.z);
      vHalf = vec2(halfW);
      vKeep = fade;
    } else {
      vHalf = iDim.xz * 0.5;
      vec2 at = position.xz * (vHalf + ${SHADOW_EDGE.toFixed(2)});
      vec3 up = cross(R, F);
      world = P + F * at.x + R * at.y + up * ${SHADOW_Y.toFixed(2)};
      vMark = vec3(at, 0.0);
      vKeep = fade * (1.0 - smoothstep(${(NEAR_R - LOD_BAND).toFixed(1)}, ${(NEAR_R + LOD_BAND).toFixed(1)}, distance(cameraPosition, P)));
    }
    vec4 mvPosition = viewMatrix * vec4(world, 1.0);
    gl_Position = vKeep > 0.0 ? projectionMatrix * mvPosition : vec4(0.0, 0.0, 2.0, 1.0);
    #include <fog_vertex>
  }
`;

// 항적은 가장자리로 벌어지는 두 줄의 물결과 가운데 거품이고, 밤에는 옅게만 남는다
const FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uNight;
  uniform float uWake;
  uniform vec3 uTint;
  varying vec3 vMark;
  varying vec2 vHalf;
  varying float vKeep;
  #include <fog_pars_fragment>
  float dHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float dNoise(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(dHash(i), dHash(i + vec2(1, 0)), f.x), mix(dHash(i + vec2(0, 1)), dHash(i + vec2(1, 1)), f.x), f.y);
  }
  void main() {
    float a;
    if (uWake > 0.5) {
      float x = abs(vMark.y);
      vec2 m = vec2(vMark.z - uTime * 1.5, vMark.y * vHalf.x);
      float n = dNoise(m * vec2(0.5, 0.9)) * 0.6 + dNoise(m * vec2(1.4, 2.3)) * 0.4;
      float arms = smoothstep(0.62, 0.88, x) * (1.0 - smoothstep(0.9, 1.0, x));
      float core = (1.0 - smoothstep(0.1, 0.5, x)) * (1.0 - smoothstep(0.1, 0.75, vMark.x));
      a = min((arms * 0.7 + core) * smoothstep(0.32, 0.72, n), 1.0) * pow(max(1.0 - vMark.x, 0.0), 1.3) * smoothstep(0.0, 0.04, vMark.x);
      a *= mix(0.75, 0.3, uNight);
    } else {
      vec2 d = abs(vMark.xy) - vHalf + 0.3;
      float edge = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
      a = 0.8 * (1.0 - smoothstep(-0.25, ${(SHADOW_EDGE + 0.3).toFixed(2)}, edge));
    }
    a *= vKeep;
    #ifdef USE_FOG
      #ifdef FOG_EXP2
        float fogD = fogDensity * vFogDepth;
        a *= exp(-fogD * fogD);
      #endif
    #endif
    gl_FragColor = vec4(uTint * mix(0.85, 0.3, uNight), a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function pathDecalMaterial(
  shared: NeonUniforms,
  pathTex: THREE.DataTexture,
  schedTex: THREE.DataTexture,
  wake: boolean,
): THREE.ShaderMaterial {
  const m = neonMaterial(shared, {
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uPath: { value: pathTex },
      uSched: { value: schedTex },
      uWake: { value: wake ? 1 : 0 },
      uTint: { value: new THREE.Color(wake ? 0xe6f2f2 : 0) },
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
  });
  m.forceSinglePass = true; // 한 겹 판이라 앞뒤 면을 나눠 그릴 까닭이 없다
  m.polygonOffset = true;
  m.polygonOffsetFactor = -1;
  m.polygonOffsetUnits = -2;
  return m;
}
