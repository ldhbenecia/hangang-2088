import * as THREE from 'three';
import type { Env } from '../../core/types';
import { Surface } from './surfaces';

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

const WATER_PARS = /* glsl */ `
uniform vec3 uWaterLow;
uniform vec3 uWaterHigh;
uniform vec4 uTowerAt[ ${WATER_TOWERS} ]; // xyz: 카메라에서 잰 타워 밑, w: 폭의 절반
uniform vec4 uTowerGlow[ ${WATER_TOWERS} ]; // rgb: 빛, a: 높이(m). 0이면 빈 자리
vec2 gWave = vec2( 0.0 ); // 물결의 기울기
float wPx = 0.0; // 한 픽셀이 덮는 m
float gVar = 0.0; // 픽셀보다 작아 그리지 못한 기울기의 분산

float wHash( vec2 p ) {
  vec3 q = fract( vec3( p.xyx ) * 0.1031 );
  q += dot( q, q.yzx + 33.33 );
  return fract( ( q.x + q.y ) * q.z );
}
// 격자 한 칸을 1로 본 기울기. 512 m에서 되풀이된다
vec2 wSlope( vec2 p, float step_ ) {
  float n = 512.0 / step_;
  vec2 q = p / step_;
  vec2 i = floor( q );
  vec2 f = q - i;
  vec2 u = f * f * ( 3.0 - 2.0 * f );
  vec2 du = 6.0 * f * ( 1.0 - f );
  vec2 a = mod( i, n );
  vec2 b = mod( i + 1.0, n );
  float h00 = wHash( a );
  float h10 = wHash( vec2( b.x, a.y ) );
  float h01 = wHash( vec2( a.x, b.y ) );
  float h11 = wHash( b );
  return du * vec2( mix( h10 - h00, h11 - h01, u.y ), mix( h01 - h00, h11 - h10, u.x ) );
}
void wAdd( vec2 slope, float wave, float steep ) {
  float lost = smoothstep( 0.1, 0.5, wPx / wave );
  gWave += slope * steep * ( 1.0 - lost );
  gVar += 0.2 * steep * steep * lost;
}
`;

// 정수 행렬로만 돌려야 512 m 주기가 남아 타일 사이가 이어진다
const WATER_NORMAL = /* glsl */ `
if ( gKind == ${Surface.water} ) {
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
  roughnessFactor = pow( pow( 0.1, 4.0 ) + 2.0 * gVar, 0.25 );
}
`;

// 환경 맵의 네온 판은 실제 불빛 자리와 맞지 않아 평평한 물에 얼룩으로 맺힌다. 하늘색과 실제 타워로 바꾼다
const WATER_LIGHT = /* glsl */ `
if ( gKind == ${Surface.water} ) {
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
  float fr = 0.02 + 0.98 * pow( 1.0 - clamp( dot( n, toEye ), 0.0, 1.0 ), 5.0 * exp( -2.69 * sig ) ) / ( 1.0 + 22.7 * pow( sig, 1.5 ) );
  vec3 sky = mix( uWaterLow, uWaterHigh, 1.0 - exp( -3.2 * ( abs( r.y ) + 0.5 * sig ) ) );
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
    float hy = s * rise + from.y - at.y;
    float tall = 2.0 + 2.0 * s * sig;
    float body = ( 1.0 - smoothstep( at.w - soft_, at.w + soft_, miss ) ) * at.w / ( at.w + 0.5 * soft_ )
      * smoothstep( - tall, tall, hy ) * ( 1.0 - smoothstep( glow.a - tall, glow.a + tall, hy ) );
    shade = max( shade, body );
    lights += glow.rgb * body;
  }
  vec3 deep = mix( uWaterLow, uWaterHigh, 0.5 ) * vec3( 0.05, 0.094, 0.086 );
  // 물가는 바닥이 비쳐 밝고 푸르다
  deep = mix( deep * vec3( 2.2, 2.6, 2.1 ), deep, smoothstep( 0.0, 22.0, vRoad.x ) );
  reflectedLight.indirectDiffuse = deep * ( 1.0 - fr ) + vec3( 0.002, 0.007, 0.008 ) * uLamps;
  reflectedLight.indirectSpecular = ( sky * ( 1.0 - 0.75 * shade ) + lights * uLamps ) * fr;
  vec3 ds = reflectedLight.directSpecular;
  float peak = max( max( ds.r, ds.g ), max( ds.b, 1e-4 ) );
  reflectedLight.directSpecular = ds * mix( 0.6 / ( 0.6 + peak ), min( 1.0, 0.05 / peak ), uLamps ); // 해와 달이 한 덩어리로 날아가지 않게 누른다
}
`;

const EMPTY = new THREE.Vector4();

export interface RiverWater {
  setTowers(list: readonly WaterTower[]): void;
  update(env: Env, camera: THREE.Vector3): void;
}

// 땅 재질에 물을 얹는다. material.ts의 셰이더가 정한 gKind, vTile, uTime, uLamps, uWetness를 읽는다
export function createRiverWater(material: THREE.Material): RiverWater {
  const at = Array.from({ length: WATER_TOWERS }, () => new THREE.Vector4());
  const glow = Array.from({ length: WATER_TOWERS }, () => new THREE.Vector4());
  const uniforms = {
    uWaterLow: { value: new THREE.Color() },
    uWaterHigh: { value: new THREE.Color() },
    uTowerAt: { value: at },
    uTowerGlow: { value: glow },
  };
  let towers: readonly WaterTower[] = [];
  let shown: WaterTower[] = [];
  let picked: { x: number; z: number } | null = null;
  const color = new THREE.Color();

  const ground = material.onBeforeCompile.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    ground(shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', `${WATER_PARS}\nvoid main() {`)
      .replace(
        '#include <lights_physical_fragment>',
        `${WATER_NORMAL}\n#include <lights_physical_fragment>`,
      )
      .replace('#include <aomap_fragment>', `${WATER_LIGHT}\n#include <aomap_fragment>`);
  };

  return {
    setTowers(list) {
      towers = list;
      picked = null;
    },
    update(env, camera) {
      uniforms.uWaterLow.value.copy(env.horizonColor);
      uniforms.uWaterHigh.value.copy(env.skyColor);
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
  };
}
