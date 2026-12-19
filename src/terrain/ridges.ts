// The ridge shader ignores scene fog on purpose: FogExp2 would erase the ridges entirely.
import * as THREE from 'three';
import type { Ridge } from '../city/layout';
import { NEON, RIDGE_BEACON_HDR, RIDGE_COLORS } from '../core/palette';
import { HASH12_GLSL } from '../core/shaders/glsl';
import { createRng } from '../core/random';
import { HORIZON_SIDE_GLSL } from '../lighting/horizonGlsl';
import { ridgeAngles, ridgePeaks, ridgeProfile } from './shape';

const RIDGE_VERTEX = /* glsl */ `
attribute float aFog;
attribute float aTop;
attribute vec3 aMetro;
varying vec3 vColor;
varying vec3 vWorld;
varying float vFog;
varying float vTop;
varying vec3 vMetro;
void main() {
  vColor = color;
  vMetro = aMetro;
  vFog = aFog;
  vTop = aTop;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const RIDGE_FRAGMENT = /* glsl */ `
uniform vec3 uHorizon;
uniform vec3 uHorizonAnti;
uniform vec3 uSunDir;
uniform float uDay;
uniform float uRain;
uniform float uClear;
uniform vec3 uFogColor;
uniform vec3 uWindow;
varying vec3 vColor;
varying vec3 vWorld;
varying float vFog;
varying float vTop;
varying vec3 vMetro;
${HORIZON_SIDE_GLSL}
${HASH12_GLSL}
void main() {
  vec3 dir = normalize(vWorld - cameraPosition);
  vec3 horizon = mix(uHorizonAnti, uHorizon, pow(horizonSide(dir, uSunDir), 2.2));
  // vMetro: x 낮 밝기, y 0 능선·불 없음 / 1 창 불빛 / 2 통째로 빛남(색은 vColor), z 창 격자 가로 좌표(m). 수도권 원경이 쓴다
  vec3 base = mix(vMetro.y > 1.5 ? vec3(0.0) : vColor, horizon * vMetro.x, uDay);
  float mist = (1.0 - smoothstep(0.0, 0.7, vTop)) * 0.22;
  float fog = clamp(vFog + (1.0 - vFog) * mist, 0.0, 1.0) * (1.0 - 0.45 * uClear);
  // Rain thickens the scene fog over the buildings; the ridges sink into it the same way.
  fog = 1.0 - (1.0 - fog) * (1.0 - 0.75 * uRain);
  vec3 col = mix(base, mix(horizon, uFogColor, uRain), fog);
  if (vMetro.y > 0.5) {
    vec3 glow = vColor * 0.8;
    if (vMetro.y < 1.5) {
      float on = step(0.75, hash12(floor(vec2(vMetro.z / 6.0, vWorld.y / 4.0))));
      // 창 칸이 픽셀보다 작아지면 평균(켜진 비율)으로 바꿔 움직일 때 반짝이지 않게
      float blur = clamp(max(fwidth(vMetro.z) / 6.0, fwidth(vWorld.y) / 4.0) * 2.0 - 1.0, 0.0, 1.0);
      // 위층은 덜 켜서 밤에는 땅에 붙은 낮은 불빛 띠로 읽히게
      glow = uWindow * mix(on, 0.25, blur) * smoothstep(-20.0, 10.0, vWorld.y) * mix(1.0, 0.3, smoothstep(25.0, 150.0, vWorld.y));
    }
    col += glow * (1.0 - uDay) * (1.0 - 0.6 * fog) * (1.0 - 0.7 * uRain);
  }
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const BEACON_VERTEX = /* glsl */ `
uniform float uTime;
uniform float uSize;
attribute float aPhase;
attribute float aFog;
varying float vBlink;
varying float vFog;
void main() {
  float f = fract(uTime + aPhase);
  vBlink = smoothstep(0.0, 0.06, f) * (1.0 - smoothstep(0.34, 0.46, f));
  vFog = aFog;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = uSize;
}
`;

const BEACON_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uGain;
varying float vBlink;
varying float vFog;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float core = 1.0 - smoothstep(0.0, 0.35, d);
  float halo = pow(max(1.0 - d, 0.0), 2.5) * 0.35;
  float a = (core + halo) * vBlink * uGain * (1.0 - vFog * 0.55);
  if (a < 0.002) discard;
  gl_FragColor = vec4(uColor * a, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export const BEACON_COUNT = 6;
const RIDGE_SHADE = 0.28; // 낮 능선 = 지평선 색 × 이 값
const WINDOW_GAIN = 0.22; // 원경 창 불빛(선형), 블룸 문턱 아래
const BEACON_PX = 9;
const SKIRT = 2000; // m, baseY 아래로 늘인 밑동. 높은 카메라의 시선이 앞 능선을 넘어 뒤 능선 아래로 빠지면 하늘이 띠로 보인다

export interface Ridges {
  group: THREE.Group;
  material: THREE.ShaderMaterial; // 수도권 원경이 같은 프로그램으로 그린다
  update(elapsed: number, env: RidgeEnv, pixelRatio: number): void;
  dispose(): void;
}

export interface RidgeEnv {
  horizon: THREE.Color;
  horizonAnti: THREE.Color;
  sunDirection: THREE.Vector3;
  dayFactor: number;
  rain: number;
  clear: number; // env.clear, 맑으면 원경 안개가 옅어 능선이 또렷하다
  fogColor: THREE.Color; // env.fogColor(비에 밝아진 안개)
}

function ringGeometry(ridges: readonly Ridge[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const fog: number[] = [];
  const top: number[] = [];
  const metro: number[] = [];
  const idx: number[] = [];
  const tmp = new THREE.Color();
  let base = 0;
  for (const r of ridges) {
    tmp.setHex(RIDGE_COLORS[r.id]);
    const angles = ridgeAngles(r);
    const n = angles.length - 1;
    for (let i = 0; i <= n; i++) {
      const a = angles[i] ?? 0;
      const x = Math.cos(a) * r.radius;
      const z = Math.sin(a) * r.radius;
      pos.push(x, ridgeProfile(r, a), z, x, r.baseY, z, x, r.baseY - SKIRT, z);
      col.push(tmp.r, tmp.g, tmp.b, tmp.r, tmp.g, tmp.b, tmp.r, tmp.g, tmp.b);
      fog.push(r.fog, r.fog, r.fog);
      top.push(1, 0, 0);
      metro.push(RIDGE_SHADE, 0, 0, RIDGE_SHADE, 0, 0, RIDGE_SHADE, 0, 0);
      if (i > 0) {
        const t0 = base + (i - 1) * 3;
        // Wound to face inward, toward the city.
        idx.push(t0, t0 + 1, t0 + 3, t0 + 1, t0 + 4, t0 + 3);
        idx.push(t0 + 1, t0 + 2, t0 + 4, t0 + 2, t0 + 5, t0 + 4);
      }
    }
    base += (n + 1) * 3;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aFog', new THREE.Float32BufferAttribute(fog, 1));
  g.setAttribute('aTop', new THREE.Float32BufferAttribute(top, 1));
  g.setAttribute('aMetro', new THREE.Float32BufferAttribute(metro, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

function beaconGeometry(ridges: readonly Ridge[]): THREE.BufferGeometry {
  const near = ridges.find((r) => r.id === 'ridge-near');
  const mid = ridges.find((r) => r.id === 'ridge-mid');
  const rng = createRng(2471);
  const pos: number[] = [];
  const phase: number[] = [];
  const fog: number[] = [];
  const place = (r: Ridge | undefined, count: number): void => {
    if (!r) return;
    for (const a of ridgePeaks(r, count)) {
      const y = ridgeProfile(r, a) + 4;
      pos.push(Math.cos(a) * r.radius * 0.995, y, Math.sin(a) * r.radius * 0.995);
      phase.push(rng.next());
      fog.push(r.fog);
    }
  };
  place(near, BEACON_COUNT - 2);
  place(mid, 2);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aPhase', new THREE.Float32BufferAttribute(phase, 1));
  g.setAttribute('aFog', new THREE.Float32BufferAttribute(fog, 1));
  g.computeBoundingSphere();
  return g;
}

export function createRidges(ridges: readonly Ridge[]): Ridges {
  const group = new THREE.Group();
  group.name = 'ridges';

  const ringGeo = ringGeometry(ridges);
  const ringU = {
    uHorizon: { value: new THREE.Color() },
    uHorizonAnti: { value: new THREE.Color() },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uDay: { value: 0 },
    uRain: { value: 0 },
    uClear: { value: 0 },
    uFogColor: { value: new THREE.Color() },
    uWindow: { value: new THREE.Color().setHex(NEON.windowWarm.hex).multiplyScalar(WINDOW_GAIN) },
  };
  const ringMat = new THREE.ShaderMaterial({
    name: 'RidgeSilhouette',
    uniforms: ringU,
    vertexShader: RIDGE_VERTEX,
    fragmentShader: RIDGE_FRAGMENT,
    vertexColors: true,
    fog: false,
    // The orbit target is not clamped: from outside the map the near rings must still hide the
    // ground disc's edge.
    side: THREE.DoubleSide,
  });
  const rings = new THREE.Mesh(ringGeo, ringMat);
  rings.name = 'ridge-rings';
  rings.frustumCulled = false;
  group.add(rings);

  const beaconGeo = beaconGeometry(ridges);
  const beaconU = {
    uTime: { value: 0 },
    uSize: { value: BEACON_PX },
    uGain: { value: 1 },
    uColor: {
      value: new THREE.Color().setHex(NEON.neonRed.hex).multiplyScalar(RIDGE_BEACON_HDR),
    },
  };
  const beaconMat = new THREE.ShaderMaterial({
    name: 'RidgeBeacons',
    uniforms: beaconU,
    vertexShader: BEACON_VERTEX,
    fragmentShader: BEACON_FRAGMENT,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
  const beacons = new THREE.Points(beaconGeo, beaconMat);
  beacons.name = 'ridge-beacons';
  beacons.frustumCulled = false;
  group.add(beacons);

  return {
    group,
    material: ringMat,
    update(elapsed, env, pixelRatio) {
      ringU.uHorizon.value.copy(env.horizon);
      ringU.uHorizonAnti.value.copy(env.horizonAnti);
      ringU.uSunDir.value.copy(env.sunDirection);
      ringU.uDay.value = env.dayFactor;
      ringU.uRain.value = env.rain;
      ringU.uClear.value = env.clear;
      ringU.uFogColor.value.copy(env.fogColor);
      beaconU.uTime.value = elapsed;
      beaconU.uGain.value = (1 - 0.75 * env.dayFactor) * (1 - 0.7 * env.rain);
      beaconU.uSize.value = BEACON_PX * pixelRatio;
    },
    dispose() {
      ringGeo.dispose();
      ringMat.dispose();
      beaconGeo.dispose();
      beaconMat.dispose();
    },
  };
}
