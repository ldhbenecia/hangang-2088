// 달 원반은 여기 하나뿐. 별은 atmosphere가 그 위에 그린다.
import { VALUE_NOISE_GLSL } from '../core/shaders/glsl';
import * as THREE from 'three';
import { HORIZON_SIDE_GLSL } from './horizonGlsl';

const SKY_VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0);
  gl_Position = p.xyww;
}
`;

export const SKY_FRAGMENT = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uHorizonAnti;
uniform vec3 uGlow;
uniform vec3 uGround;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunVis;
uniform float uGlare;
uniform vec3 uMoonDir;
uniform vec3 uMoonColor;
uniform float uMoonVis;
uniform float uLinearOut;
varying vec3 vDir;
${HORIZON_SIDE_GLSL}
${VALUE_NOISE_GLSL}

void main() {
  vec3 dir = normalize(vDir);
  float h = dir.y;

  vec3 horizon = mix(uHorizonAnti, uHorizon, pow(horizonSide(dir, uSunDir), 2.2));

  float bend = sqrt(h * h + 0.0009); // 지평선에서 꺾이지 않게 둥글린 |h|. 그냥 꺾으면 하늘에 가로줄이 선다
  float up = 0.5 * (h + bend);
  vec3 col = mix(horizon, uZenith, 1.0 - exp(-up * 3.2));
  col += uGlow * exp(-(bend - 0.012) / 0.075);

  float cs = max(dot(dir, uSunDir), 0.0);
  float horizonMask = smoothstep(-0.015, 0.01, h);
  float disc = smoothstep(0.99990, 0.99994, cs) * horizonMask;
  vec3 sun = uSunColor * (disc * 18.0 + pow(cs, 600.0) * 1.2 + pow(cs, 32.0) * 0.07);
  col += sun * uSunVis;
  col += uSunColor * (pow(cs, 8.0) * 0.1 + pow(cs, 140.0) * 0.45) * uGlare * uSunVis * horizonMask; // 맑은 낮의 옅은 글레어

  float cm = dot(dir, uMoonDir);
  if (uMoonVis > 0.0) {
    vec3 mu = normalize(cross(uMoonDir, vec3(0.0, 1.0, 0.0)) + vec3(1e-5));
    vec3 mv = cross(mu, uMoonDir);
    vec2 uv = vec2(dot(dir, mu), dot(dir, mv)) / 0.021;
    float r = length(uv);
    float inDisc = 1.0 - smoothstep(0.92, 1.0, r);
    float shade = 0.72 + 0.28 * vnoise(uv * 3.0 + 7.0) - 0.18 * smoothstep(0.55, 0.9, vnoise(uv * 6.5));
    float lit = smoothstep(-0.15, 0.12, length(uv - vec2(-1.25, 0.3)) - 1.0);
    float moon = inDisc * shade * mix(0.25, 1.0, lit) * step(0.0, cm); // 접평면 투영은 정반대 방향도 uv 0으로 만든다
    float halo = pow(max(cm, 0.0), 900.0) * 0.5 + pow(max(cm, 0.0), 60.0) * 0.06;
    col += uMoonColor * (moon * 2.4 + halo) * uMoonVis * horizonMask;
  }

  // 능선 사이로 보이는 지평선 아래: 지면 안개로 가라앉게 섞는다(검게 뚫리지 않게)
  col = mix(col, uGround, smoothstep(0.0, -0.3, h));

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  // 디더는 sRGB 한 단계: 선형 타깃(컴포저)에선 sRGB로 바꿔 더해야 OutputPass 뒤 반짝이지 않는다
  float dither = (hash12(gl_FragCoord.xy) - 0.5) / 255.0;
  if (uLinearOut > 0.5) {
    vec3 s = pow(max(gl_FragColor.rgb, 0.0), vec3(1.0 / 2.2));
    gl_FragColor.rgb = pow(max(s + dither, 0.0), vec3(2.2));
  } else {
    gl_FragColor.rgb += dither;
  }
}
`;

export interface SkyUniforms {
  uZenith: THREE.IUniform<THREE.Color>;
  uHorizon: THREE.IUniform<THREE.Color>;
  uHorizonAnti: THREE.IUniform<THREE.Color>;
  uGlow: THREE.IUniform<THREE.Color>;
  uGround: THREE.IUniform<THREE.Color>;
  uSunDir: THREE.IUniform<THREE.Vector3>;
  uSunColor: THREE.IUniform<THREE.Color>;
  uSunVis: THREE.IUniform<number>;
  uGlare: THREE.IUniform<number>;
  uMoonDir: THREE.IUniform<THREE.Vector3>;
  uMoonColor: THREE.IUniform<THREE.Color>;
  uMoonVis: THREE.IUniform<number>;
  uLinearOut: THREE.IUniform<number>;
}

export interface Sky {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  uniforms: SkyUniforms;
  dispose(): void;
}

export function createSky(): Sky {
  const uniforms: SkyUniforms = {
    uZenith: { value: new THREE.Color() },
    uHorizon: { value: new THREE.Color() },
    uHorizonAnti: { value: new THREE.Color() },
    uGlow: { value: new THREE.Color() },
    uGround: { value: new THREE.Color() },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunColor: { value: new THREE.Color() },
    uSunVis: { value: 0 },
    uGlare: { value: 0 },
    uMoonDir: { value: new THREE.Vector3(0, 1, 0) },
    uMoonColor: { value: new THREE.Color() },
    uMoonVis: { value: 0 },
    uLinearOut: { value: 0 },
  };
  const material = new THREE.ShaderMaterial({
    name: 'HangangSky',
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    vertexShader: SKY_VERTEX,
    fragmentShader: SKY_FRAGMENT,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const geometry = new THREE.SphereGeometry(10, 32, 16);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'sky';
  mesh.frustumCulled = false;
  mesh.renderOrder = 1e6; // z = w + 마지막 렌더: early-z로 도시가 덮은 픽셀을 건너뛴다
  mesh.matrixAutoUpdate = false;
  mesh.onBeforeRender = (renderer) => {
    const target = renderer.getRenderTarget();
    uniforms.uLinearOut.value =
      target && target.texture.colorSpace !== THREE.SRGBColorSpace ? 1 : 0;
  };
  return {
    mesh,
    uniforms,
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
