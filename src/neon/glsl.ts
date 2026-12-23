import * as THREE from 'three';
import { EMISSIVE_FOG_FRAGMENT, FOG_UNIFORMS } from '../core/shaders/emissiveFog';

export interface NeonUniforms {
  uTime: THREE.IUniform<number>;
  uGain: THREE.IUniform<number>;
  uScreenGain: THREE.IUniform<number>;
  uPower: THREE.IUniform<number>;
  uMotion: THREE.IUniform<number>;
  uScroll: THREE.IUniform<number>;
  uWet: THREE.IUniform<number>;
  uNight: THREE.IUniform<number>;
  uSkyFill: THREE.IUniform<THREE.Color>; // 낮 하늘 채움(선형)
  uViewH: THREE.IUniform<number>; // 얇은 튜브 화면 폭 계산용
}

export const PANEL_ALBEDO = 0.06;

// 모든 재질이 같은 uniform 객체를 참조: 프레임당 한 번 쓰기
export function createNeonUniforms(): NeonUniforms {
  return {
    uTime: { value: 0 },
    uGain: { value: 1 },
    uScreenGain: { value: 1 },
    uPower: { value: 1 },
    uMotion: { value: 1 },
    uScroll: { value: 1 },
    uWet: { value: 0.55 },
    uNight: { value: 1 },
    uSkyFill: { value: new THREE.Color(0, 0, 0) },
    uViewH: { value: 1080 },
  };
}

export const COMMON_PARS = /* glsl */ `
uniform float uTime;
uniform float uGain;
uniform float uScreenGain;
uniform float uPower;
uniform float uMotion;
uniform float uScroll;
uniform float uWet;
uniform float uNight;
// NaN 방지: 블룸이 NaN 한 픽셀을 검은 블록으로 키움. 0 벡터 정규화, 음수 pow 금지
vec3 safeNormalize(vec3 v, vec3 fallback) {
  float l2 = dot(v, v);
  return l2 > 1e-12 ? v * inversesqrt(l2) : fallback;
}
float nHash(float n) { return fract(sin(n * 12.9898 + 4.1414) * 43758.5453); }
float nHash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float powerOn(float zone, float seed) {
  float t = (uPower - zone) / 0.05;
  if (t <= 0.0) return 0.0;
  if (t >= 1.0) return 1.0;
  float blink = step(0.45, fract(t * 2.0 + seed * 0.13));
  return mix(blink, 1.0, smoothstep(0.75, 1.0, t));
}
float flicker(float seed) {
  float period = mix(8.0, 40.0, nHash(seed));
  float ph = mod(uTime + seed * 37.0, period);
  if (ph > 0.3 || uMotion < 0.5) return 1.0;
  float n = floor(mix(2.0, 5.99, nHash(seed + 1.0)));
  return mix(0.08, 1.0, step(0.5, fract(ph / 0.3 * n)));
}
`;

export const SCHED_W = 1024; // 신호 궤적 텍스처 폭(텍셀)

// iExtra: (높이, 시드, 궤적 머리 텍셀 + 1 또는 0, 앞차 뒤로 물러선 거리(경로 비율)). 궤적 차는 iMotion.x가 위상(s)
export const BANK_PACK = 0.49; // packW: 기울기 ±1 m/m를 w의 소수 ±0.49에 담는다

// pathSample은 xyz와 노면 가로 기울기(packW). vehicleFrame은 숨은 차(fade 0)면 자리를 구하지 않고 끝낸다
export const PATH_PARS = /* glsl */ `
uniform sampler2D uPath;
uniform sampler2D uSched;
attribute vec4 iPath;
attribute vec4 iMotion;
attribute vec4 iExtra;
float pathN(float row) { return floor(texelFetch(uPath, ivec2(0, int(row + 0.5)), 0).w); }
vec4 pathSample(float row, float n, float u) {
  int r = int(row + 0.5);
  float f = clamp(u, 0.0, 1.0) * (n - 1.0);
  float i = min(floor(f), n - 2.0);
  vec4 a = texelFetch(uPath, ivec2(int(i), r), 0);
  vec4 b = texelFetch(uPath, ivec2(int(i) + 1, r), 0);
  a.w = (fract(a.w) - 0.5) * ${(1 / BANK_PACK).toFixed(6)};
  b.w = (fract(b.w) - 0.5) * ${(1 / BANK_PACK).toFixed(6)};
  return mix(a, b, f - i);
}
vec4 schedTexel(int k) { return texelFetch(uSched, ivec2(k % ${SCHED_W}, k / ${SCHED_W}), 0); }
float vehDist = 0.0; // m, 경로를 달린 거리(바퀴 회전)
float vehBrake = 0.0; // 줄이거나 서 있으면 1
float vehBlink = 0.0; // 방향지시등이 켜진 순간 도는 쪽(오른쪽 +1)
float schedU(int base, float phase, float back) {
  vec4 h = schedTexel(base); // 한 바퀴 s, 한 바퀴 길이, 구간 수, 출발점 앞 여유(경로 비율)
  float tau = mod(uTime - phase, h.x);
  int lo = 0;
  int hi = int(h.z + 0.5) - 1;
  for (int it = 0; it < 8; it++) {
    if (lo >= hi) break;
    int mid = (lo + hi + 1) / 2;
    if (schedTexel(base + 1 + mid).x <= tau) lo = mid;
    else hi = mid - 1;
  }
  vec4 sg = schedTexel(base + 1 + lo);
  float dt = tau - sg.x;
  vehBrake = sg.w < 0.0 || (sg.z <= 0.0 && sg.w <= 0.0) ? 1.0 : 0.0;
  return mod(sg.y + (sg.z + 0.5 * sg.w * dt) * dt - back, h.y) - h.w;
}
float wrapU(float u, float closed) { return closed > 0.5 ? fract(u) : clamp(u, 0.0, 1.0); }
void vehicleFrame(out vec3 P, out vec3 F, out vec3 R, out float fade) {
  P = vec3(0.0);
  F = vec3(1.0, 0.0, 0.0);
  R = vec3(0.0, 0.0, 1.0);
  float ff = iPath.z;
  float u;
  if (iExtra.z > 0.5) {
    u = schedU(int(iExtra.z + 0.5) - 1, iMotion.x, iExtra.w); // 0..1 밖은 숨는다
    fade = smoothstep(0.0, ff, u) * smoothstep(1.0, 1.0 - ff, u);
    float toArc = (u - abs(iMotion.y)) * 10.0 / ff; // m, ff = 10 m / 경로 길이
    if (iMotion.y != 0.0 && toArc > -45.0 && toArc < 8.0)
      vehBlink = sign(iMotion.y) * step(0.45, fract(uTime * 1.5 + iExtra.y * 0.37));
  } else {
    u = fract(iMotion.x + iMotion.y * uTime) * max(-iPath.y, 1.0); // 1 넘는 구간은 끝 뒤에 숨는다
    fade = iPath.y > 0.5 ? 1.0 : smoothstep(0.0, ff, u) * smoothstep(1.0, 1.0 - ff, u);
  }
  if (fade <= 0.0) return;
  float uu = iMotion.z > 0.0 ? u : 1.0 - u;
  float n = pathN(iPath.x);
  float du = 1.0 / max(n - 1.0, 1.0);
  vec3 p0 = pathSample(iPath.x, n, wrapU(uu - du, iPath.y)).xyz;
  vec3 p1 = pathSample(iPath.x, n, wrapU(uu + du, iPath.y)).xyz;
  vec3 d = (p1 - p0) * iMotion.z;
  vehDist = u * length(d) / (iPath.y > 0.5 ? 2.0 * du : max(wrapU(uu + du, 0.0) - wrapU(uu - du, 0.0), 1e-4));
  F = length(d) > 1e-4 ? normalize(d) : vec3(1.0, 0.0, 0.0);
  vec3 r = vec3(-F.z, 0.0, F.x); // 수직 접선은 오른쪽 벡터가 없음
  R = dot(r, r) > 1e-12 ? normalize(r) : vec3(0.0, 0.0, 1.0);
  vec4 c = pathSample(iPath.x, n, uu);
  R.y = c.w * iMotion.z; // 기운 노면에서 차로 높이를 맞추고 차체도 같이 기운다
  P = c.xyz + R * iMotion.w + vec3(0.0, iExtra.x, 0.0);
  if (iPath.w > 0.5) P.y += sin(uTime * 0.8 + iExtra.y) * 1.2;
}
`;

export const EMISSIVE_TAIL = /* glsl */ `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  ${EMISSIVE_FOG_FRAGMENT}
`;

export const ADDITIVE_TAIL = /* glsl */ `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #ifdef USE_FOG
    #ifdef FOG_EXP2
      float fogD = fogDensity * 0.55 * vFogDepth;
      float fogA = 1.0 - exp( - fogD * fogD );
    #else
      float fogA = smoothstep( fogNear, fogFar, vFogDepth );
    #endif
    gl_FragColor.rgb *= 1.0 - fogA * 0.85;
  #endif
`;

export function neonMaterial(
  shared: NeonUniforms,
  opts: {
    vertexShader: string;
    fragmentShader: string;
    uniforms?: Record<string, THREE.IUniform>;
    additive?: boolean;
    side?: THREE.Side;
    defines?: Record<string, string | number>;
    depthWrite?: boolean;
    transparent?: boolean;
  },
): THREE.ShaderMaterial {
  const additive = opts.additive ?? false;
  const m = new THREE.ShaderMaterial({
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      ...THREE.UniformsUtils.clone(FOG_UNIFORMS),
      ...shared,
      ...(opts.uniforms ?? {}),
    },
    vertexShader: opts.vertexShader,
    fragmentShader: opts.fragmentShader,
    defines: opts.defines ?? {},
    fog: true,
    transparent: opts.transparent ?? additive,
    depthWrite: opts.depthWrite ?? !additive,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    side: opts.side ?? THREE.FrontSide,
  });
  // 가산 블렌딩은 순서와 무관해 한 패스로 충분
  m.forceSinglePass = additive;
  return m;
}
