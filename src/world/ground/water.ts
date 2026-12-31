import * as THREE from 'three';
import type { Env } from '../../core/types';
import { createRng } from '../../core/random';
import { ROAD_UNIT } from './build';

export const WATER_TOWERS = 16; // 물에 비치는 타워 수. 셰이더 배열의 길이

export interface WaterTower {
  x: number;
  z: number;
  half: number; // m, 폭의 절반
  base: number; // m, 해발
  top: number;
  color: number;
}

// 카메라에서 크게 보이는 타워부터 고른다
export function pickTowers<T extends WaterTower>(
  towers: readonly T[],
  x: number,
  z: number,
  max = WATER_TOWERS,
): T[] {
  const size = (t: T): number =>
    ((t.top - t.base) * Math.sqrt(t.half)) / (Math.hypot(t.x - x, t.z - z) + 100);
  return [...towers].sort((a, b) => size(b) - size(a)).slice(0, max);
}

const WAVE_CELLS = 32; // 칸 크기(m)와 곱한 값이 512의 약수라야 타일 사이가 이어진다
const WAVE_TEXELS = 256;
const SLOPE_MAX = 1.5; // 한 칸을 1로 본 기울기의 끝

// 사방으로 이어지는 물결의 기울기. RG에 -SLOPE_MAX..SLOPE_MAX를 담는다
export function waveSlopes(): Uint8Array<ArrayBuffer> {
  const rng = createRng(0x3a7e);
  const n = WAVE_CELLS;
  const lattice = Float32Array.from({ length: n * n }, () => rng.next());
  const at = (x: number, y: number): number => lattice[(y % n) * n + (x % n)] ?? 0;
  const out = new Uint8Array(WAVE_TEXELS * WAVE_TEXELS * 4).fill(255);
  const enc = (v: number): number => Math.round(127.5 + (v * 127.5) / SLOPE_MAX);
  for (let j = 0; j < WAVE_TEXELS; j++) {
    for (let i = 0; i < WAVE_TEXELS; i++) {
      const [qx, qy] = [((i + 0.5) * n) / WAVE_TEXELS, ((j + 0.5) * n) / WAVE_TEXELS];
      const [ix, iy] = [Math.floor(qx), Math.floor(qy)];
      const [fx, fy] = [qx - ix, qy - iy];
      const [ux, uy] = [fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)];
      const [a, b, c, d] = [at(ix, iy), at(ix + 1, iy), at(ix, iy + 1), at(ix + 1, iy + 1)];
      const o = (j * WAVE_TEXELS + i) * 4;
      out[o] = enc(6 * fx * (1 - fx) * (b - a + (d - c - b + a) * uy));
      out[o + 1] = enc(6 * fy * (1 - fy) * (c - a + (d - b - c + a) * ux));
    }
  }
  return out;
}

const WATER_PARS = /* glsl */ `
varying float vShore; // m, 물가까지의 거리
varying float vRise; // m, 면이 지형을 따라 수면에서 솟은 높이
varying vec2 vTile;
uniform float uTime;
uniform float uLamps;
uniform float uWetness;
uniform vec3 uWaterLow;
uniform vec3 uWaterHigh;
uniform vec3 uWaterAnti; // 해 반대쪽 지평선
uniform vec3 uWaterSun;
uniform sampler2D uWaves;
uniform vec4 uTowerAt[ ${WATER_TOWERS} ]; // xyz: 카메라에서 잰 타워 밑, w: 폭의 절반
uniform vec4 uTowerGlow[ ${WATER_TOWERS} ]; // rgb: 빛, a: 높이(m). 0이면 빈 자리
vec2 gWave = vec2( 0.0 ); // 물결의 기울기
float wPx = 0.0; // 한 픽셀이 덮는 m
float gVar = 0.0; // 픽셀보다 작아 그리지 못한 기울기의 분산

vec2 wSlope( vec2 p, float cell ) {
  return texture2D( uWaves, p / ( cell * ${WAVE_CELLS}.0 ) ).rg * ${(2 * SLOPE_MAX).toFixed(1)} - ${SLOPE_MAX.toFixed(1)};
}
void wAdd( vec2 slope, float wave, float steep ) {
  float lost = smoothstep( 0.1, 0.5, wPx / wave );
  gWave += slope * steep * ( 1.0 - lost );
  gVar += 0.2 * steep * steep * lost;
}
`;

// 정수 행렬로만 돌려야 512 m 주기가 남아 타일 사이가 이어진다
const WATER_NORMAL = /* glsl */ `
{
  vec2 p = vTile + vec2( uTime * 0.7, 0.0 ); // 한강은 서쪽으로 흐른다
  wPx = max( length( dFdx( vTile ) ), length( dFdy( vTile ) ) );
  const mat2 M1 = mat2( 1.0, 1.0, -1.0, 1.0 );
  const mat2 M2 = mat2( 2.0, 1.0, -1.0, 2.0 );
  float steep = 0.075 * ( 1.0 + 0.4 * uWetness );
  wAdd( wSlope( p + uTime * vec2( 0.5, 0.2 ), 16.0 ), 16.0, steep );
  wAdd( wSlope( M1 * p - uTime * vec2( 0.4, 0.9 ), 8.0 ) * M1 * 0.707, 5.6, steep );
  wAdd( wSlope( M2 * p + uTime * vec2( 1.1, -0.7 ), 4.0 ) * M2 * 0.447, 1.8, steep );
  wAdd( wSlope( p + uTime * vec2( -0.5, 0.6 ), 0.5 ), 0.5, steep * 0.7 );
  normal = normalize( ( viewMatrix * vec4( normalize( vec3( -gWave.x, 1.0, -gWave.y ) ), 0.0 ) ).xyz );
  roughnessFactor = pow( max( 1e-4 + 2.0 * gVar, 0.0 ), 0.25 );
}
`;

// 환경 맵의 네온 판은 실제 불빛 자리와 맞지 않아 평평한 물에 얼룩으로 맺힌다. 하늘색과 실제 타워로 바꾼다
const WATER_LIGHT = /* glsl */ `
{
  vec3 toEye = transformDirectionByInverseViewMatrix( geometryViewDir, viewMatrix );
  vec3 from = - toEye * length( vViewPosition ); // 카메라에서 잰 물의 자리
  vec2 fwd = - toEye.xz / max( length( toEye.xz ), 1e-3 );
  vec2 side = vec2( - fwd.y, fwd.x );
  vec2 g = fwd * dot( gWave, fwd ) + side * dot( gWave, side ) * 0.3; // 옆 흔들림을 줄여 빛이 세로로 늘어진다
  vec3 n = normalize( vec3( - g.x, 1.0, - g.y ) );
  vec3 r = reflect( - toEye, n );
  float flat_ = max( length( r.xz ), 1e-3 );
  vec2 dir = r.xz / flat_;
  float rise = abs( r.y ) / flat_;
  float sig = sqrt( gVar );
  float fr = 0.02 + 0.98 * pow( clamp( 1.0 - dot( n, toEye ), 0.0, 1.0 ), 5.0 * exp( -2.69 * sig ) ) / ( 1.0 + 22.7 * pow( max( sig, 0.0 ), 1.5 ) );
  float sunward = 0.5 + 0.5 * dot( dir, uWaterSun.xz ) / max( length( uWaterSun.xz ), 1e-3 );
  vec3 low = mix( uWaterAnti, uWaterLow, smoothstep( 0.0, 1.0, sunward ) );
  vec3 sky = mix( low, uWaterHigh, 1.0 - exp( -3.2 * ( abs( r.y ) + 0.5 * sig ) ) );
  vec3 lights = vec3( 0.0 );
  float shade = 0.0;
  for ( int i = 0; i < ${WATER_TOWERS}; i ++ ) {
    vec4 at = uTowerAt[ i ];
    vec4 glow = uTowerGlow[ i ];
    if ( glow.a <= 0.0 ) break;
    vec2 to = at.xz - from.xz;
    float s = dot( to, dir );
    if ( s <= 0.0 ) continue;
    float miss = abs( to.x * dir.y - to.y * dir.x );
    float soft_ = 1.0 + s * ( 0.01 + 0.35 * sig );
    if ( miss > at.w + soft_ ) continue;
    float hy = s * rise + from.y - at.y;
    float tall = 2.0 + 2.0 * s * sig;
    float body = ( 1.0 - smoothstep( at.w - soft_, at.w + soft_, miss ) ) * at.w / ( at.w + 0.5 * soft_ )
      * smoothstep( - tall, tall, hy ) * ( 1.0 - smoothstep( glow.a - tall, glow.a + tall, hy ) );
    shade = max( shade, body );
    lights += glow.rgb * body;
  }
  vec3 deep = mix( low, uWaterHigh, 0.5 ) * vec3( 0.05, 0.094, 0.086 );
  // 물가는 바닥이 비쳐 밝고 푸르다
  deep = mix( deep * vec3( 2.2, 2.6, 2.1 ), deep, smoothstep( 0.0, 22.0, vShore ) );
  reflectedLight.indirectDiffuse = deep * ( 1.0 - fr ) + vec3( 0.002, 0.007, 0.008 ) * uLamps;
  reflectedLight.indirectSpecular = ( sky * ( 1.0 - 0.75 * shade ) + lights * uLamps ) * fr;
  vec3 ds = reflectedLight.directSpecular;
  float peak = max( max( ds.r, ds.g ), max( ds.b, 1e-4 ) );
  reflectedLight.directSpecular = ds * mix( 0.6 / ( 0.6 + peak ), 0.07 / ( 0.25 + peak ), uLamps ); // 해와 달이 한 덩어리로 날아가지 않게 누른다
  // 수면보다 솟은 자리는 물이 아니라 젖은 돌 기슭이다
  float bank = smoothstep( 0.1, 1.6, vRise );
  reflectedLight.indirectDiffuse = mix( reflectedLight.indirectDiffuse, mix( low, uWaterHigh, 0.6 ) * vec3( 0.13, 0.135, 0.12 ), bank );
  reflectedLight.indirectSpecular *= 1.0 - bank;
  reflectedLight.directSpecular *= 1.0 - bank;
}
`;

const EMPTY = new THREE.Vector4();

export interface RiverWater {
  readonly material: THREE.Material;
  setTowers(list: readonly WaterTower[]): void;
  update(env: Env, camera: THREE.Vector3, elapsed: number): void;
  dispose(): void;
}

// 땅 셰이더에 얹으면 땅 전체가 느려져 재질을 따로 둔다
export function createRiverWater(): RiverWater {
  const at = Array.from({ length: WATER_TOWERS }, () => new THREE.Vector4());
  const glow = Array.from({ length: WATER_TOWERS }, () => new THREE.Vector4());
  const waves = new THREE.DataTexture(waveSlopes(), WAVE_TEXELS, WAVE_TEXELS);
  waves.wrapS = waves.wrapT = THREE.RepeatWrapping;
  waves.magFilter = THREE.LinearFilter;
  waves.minFilter = THREE.LinearMipmapLinearFilter;
  waves.generateMipmaps = true;
  waves.anisotropy = 4;
  waves.needsUpdate = true;
  const uniforms = {
    uWaves: { value: waves },
    uTime: { value: 0 },
    uLamps: { value: 0 },
    uWetness: { value: 0 },
    uWaterLow: { value: new THREE.Color() },
    uWaterHigh: { value: new THREE.Color() },
    uWaterAnti: { value: new THREE.Color() },
    uWaterSun: { value: new THREE.Vector3(1, 0, 0) },
    uTowerAt: { value: at },
    uTowerGlow: { value: glow },
  };
  let towers: readonly WaterTower[] = [];
  let shown: WaterTower[] = [];
  let picked: { x: number; z: number } | null = null;
  const color = new THREE.Color();

  const material = new THREE.MeshStandardMaterial({ color: 0x000000 });
  material.name = 'world.water';
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec4 aRoad;
        attribute vec4 aMat;
        varying float vShore;
        varying float vRise;
        varying vec2 vTile;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vShore = aRoad.x * ${ROAD_UNIT};
        vRise = aRoad.y * ${ROAD_UNIT};
        vTile = position.xz;`,
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        gl_Position.z -= aMat.y * ( 1.2e-6 * gl_Position.w + 4e-5 );`, // 밑의 지형과 같은 평면이다. 식은 material.ts의 층 치우침과 같다
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${WATER_PARS}`)
      .replace('#include <normal_fragment_maps>', WATER_NORMAL)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${WATER_LIGHT}`);
  };

  return {
    material,
    setTowers(list) {
      towers = list;
      picked = null;
    },
    update(env, camera, elapsed) {
      uniforms.uTime.value = elapsed % 1000;
      uniforms.uLamps.value = env.lampsOn * env.powerOn;
      uniforms.uWetness.value = env.wetness;
      uniforms.uWaterLow.value.copy(env.horizonColor);
      uniforms.uWaterHigh.value.copy(env.skyColor);
      uniforms.uWaterAnti.value.copy(env.horizonAntiColor ?? env.horizonColor);
      uniforms.uWaterSun.value.copy(env.sunDirection);
      if (!picked || Math.hypot(picked.x - camera.x, picked.z - camera.z) > 60) {
        picked = { x: camera.x, z: camera.z };
        shown = pickTowers(towers, camera.x, camera.z);
        glow.forEach((g, i) => {
          const t = shown[i];
          if (!t) return g.copy(EMPTY);
          color.setHex(t.color);
          return g.set(color.r, color.g, color.b, t.top - t.base);
        });
      }
      shown.forEach((t, i) =>
        at[i]?.set(t.x - camera.x, t.base - camera.y, t.z - camera.z, t.half),
      );
    },
    dispose() {
      waves.dispose();
      material.dispose();
    },
  };
}
