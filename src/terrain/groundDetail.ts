import * as THREE from 'three';
import { GREENBELT_COLORS as GB, TERRAIN_COLORS as TC } from '../core/palette';
import { createRng } from '../core/random';
import type { BeltField } from './greenbelt';
import { FIELD, FIELD_AXIS, FIELD_LAMP, FIELD_SIZE, FIELD_WARP as FW } from './greenbeltFormat';

export const GROUND_GRAIN = { min: 0.72, max: 1.3 } as const; // 지면 잡음이 반사율에 곱하는 범위

const NOISE_CELLS = 256; // 이 칸 수마다 잡음이 되풀이된다

function noiseTexture(): THREE.DataTexture {
  const rng = createRng(2088);
  const data = Uint8Array.from({ length: NOISE_CELLS ** 2 }, () => Math.floor(rng.next() * 256));
  const tex = new THREE.DataTexture(data, NOISE_CELLS, NOISE_CELLS, THREE.RedFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

interface GroundDetail {
  patch(material: THREE.Material, city?: boolean): void; // 재질의 기존 onBeforeCompile(rim 패치) 다음에 돈다
  update(skyFill: THREE.Color | undefined, night: number): void;
  dispose(): void;
}

const lin = (hex: number): string => {
  const c = new THREE.Color().setHex(hex);
  return `vec3( ${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)} )`;
};

const flt = (v: number): string => v.toFixed(2);

// 그린벨트 필지: 워커가 정한 쓰임(fieldPlan.ts)을 칸마다 읽어 논, 밭, 비닐하우스, 저수지를 그린다. 숲과 공원은 텍스처 채널을 따른다.
// 필지 칸의 낮은 v 쪽에 농로, 낮은 u 쪽에 수로가 있다. 이랑과 포기는 픽셀이 커지면 평균으로 바뀐다
const BELT_GLSL = /* glsl */ `
{
  vec2 gw = fwidth( vGroundXZ );
  float px = max( gw.x, gw.y );
  if ( belt.r + belt.g > 0.004 ) {
    vec2 p = mat2( ${flt(FIELD_AXIS[0])}, ${flt(FIELD_AXIS[1])}, -${flt(FIELD_AXIS[1])}, ${flt(FIELD_AXIS[0])} ) * vGroundXZ;
    p.x += ${flt(FW.u)} * sin( p.y / ${flt(FW.uLen)} );
    p.y += ${flt(FW.v)} * sin( p.x / ${flt(FW.vLen)} );
    vec2 size = vec2( ${flt(FIELD_SIZE[0])}, ${flt(FIELD_SIZE[1])} );
    vec2 cell = floor( p / size );
    vec2 m = p - cell * size;
    ivec2 grid = textureSize( uFields, 0 );
    vec4 info = texelFetch( uFields, clamp( ivec2( cell ) + grid / 2, ivec2( 0 ), grid - 1 ), 0 );
    float kind = floor( info.r * 255.0 + 0.5 );
    float clump = groundNoise( vGroundXZ / 21.0 ) * 0.6 + groundNoise( vGroundXZ / 6.0 ) * 0.4;
    vec3 grass = ${lin(GB.scrub)} * ( 0.75 + 0.6 * clump );
    float blade = 1.0 - smoothstep( 0.2, 0.7, px ); // 가까이서는 풀포기와 마른 풀 얼룩
    if ( blade > 0.0 ) {
      float tuft = groundNoise( vGroundXZ / 1.3 ) * 0.6 + groundNoise( vGroundXZ / 0.45 ) * 0.4;
      grass *= mix( 1.0, 0.55 + 0.9 * tuft, blade );
    }
    grass = mix( grass, ${lin(GB.ripe)} * 0.7, 0.3 * smoothstep( 0.35, 0.85, groundNoise( vGroundXZ / 31.0 + 40.0 ) * 0.5 + groundNoise( vGroundXZ / 4.0 + 9.0 ) * 0.5 ) );
    vec3 land = grass;
    float glow = 0.0;
    float wet = 0.0;
    if ( kind > ${FIELD.meadow}.5 && kind < ${FIELD.pond - 1}.5 ) {
      vec2 a = m - vec2( 2.4, 4.4 );
      vec2 area = size - vec2( 3.4, 5.4 );
      float plots = kind > ${FIELD.dry}.5 ? 1.0 : 2.0 + floor( info.b * 2.99 );
      bool turn = groundHash( cell + 53.0 ) < 0.4; // 어떤 필지는 다른 쪽으로 나눈다
      float span = turn ? area.y : area.x;
      float cross_ = turn ? area.x : area.y;
      float s = turn ? a.y : a.x;
      float t = turn ? a.x : a.y;
      float skew = ( groundHash( cell + 71.0 ) - 0.5 ) * 0.34 * step( 1.5, plots );
      float s1 = s + skew * ( t - cross_ * 0.5 ) + 5.0 * sin( s / span * 6.2832 + info.a * 6.2832 ); // 비스듬하고 고르지 않은 폭
      float w = span / plots;
      float sub = clamp( floor( s1 / w ), 0.0, plots - 1.0 );
      float r1 = groundHash( cell * 3.0 + sub + 7.0 );
      float r2 = groundHash( cell * 5.0 + sub * 2.0 + 31.0 );
      float inner = min( sub > 0.5 ? s1 - sub * w : 1e3, sub < plots - 1.5 ? ( sub + 1.0 ) * w - s1 : 1e3 );
      float side = min( inner, min( min( a.x, area.x - a.x ), min( a.y, area.y - a.y ) ) );
      float near = 1.0 - smoothstep( 0.12, 0.4, px );
      if ( kind < ${FIELD.paddy}.5 ) {
        vec2 q = abs( fract( a / vec2( 0.9, 0.6 ) ) - 0.5 ) * 2.0;
        float plant = mix( 0.35, smoothstep( 0.75, 0.35, length( q ) ), near );
        float stage = fract( info.a + r1 * 0.35 ); // 이웃한 논은 비슷한 때에 심는다
        float full = stage < 0.4 ? 0.55 : 1.0;
        float cover = stage < 0.4 ? plant * full : 0.75 + 0.25 * plant;
        vec3 leaf = stage < 0.4 ? ${lin(GB.sprout)} : stage < 0.78 ? ${lin(GB.crop)} * 1.15 : ${lin(GB.ripe)} * 1.1;
        leaf *= 0.85 + 0.3 * groundNoise( vGroundXZ / vec2( 9.0, 4.0 ) );
        land = mix( ${lin(GB.paddyWater)}, leaf, cover );
        wet = 1.0 - cover;
      } else if ( kind < ${FIELD.dry}.5 ) {
        float along = r2 < 0.5 ? a.x : a.y;
        float ridge = 0.5 + 0.5 * cos( along * 6.2832 / 1.5 );
        float bed = mix( 0.5, smoothstep( 0.25, 0.75, ridge ), near );
        float across = r2 < 0.5 ? a.y : a.x;
        vec2 hill = vec2( along / 1.5, across / 0.7 );
        vec2 off = fract( hill + vec2( 0.5, 0.0 ) ) - 0.5;
        vec2 id = floor( hill + vec2( 0.5, 0.0 ) );
        float h1 = groundHash( id );
        float h2 = groundHash( id + 17.0 );
        vec2 leafAt = off * vec2( 1.5, 0.75 ) + ( vec2( h1, h2 ) - 0.5 ) * 0.12; // m
        float reach = length( leafAt );
        float lobe = 0.8 + 0.2 * cos( atan( leafAt.y, leafAt.x + 1e-4 ) * ( 5.0 + floor( h2 * 3.0 ) ) + h1 * 6.28 ); // 갈라진 잎
        float size1 = ( 0.22 + 0.16 * h1 ) * lobe * ( near > 0.0 ? 0.7 + 0.6 * groundNoise( vGroundXZ / 0.09 ) : 1.0 ); // 고른 별 모양이 되지 않게
        float head = mix( 0.6, 1.0 - smoothstep( size1 - 0.03 - px, size1 + 0.03 + px, reach ), near );
        float core = mix( 1.0, ( 0.42 + 0.6 * smoothstep( 0.0, 0.3, reach ) ) * ( 0.8 + 0.4 * h2 ), near ); // 포기 안쪽 그늘
        vec3 crop = r1 < 0.35 ? ${lin(GB.leafy)} : r1 < 0.7 ? ${lin(GB.crop)} : ${lin(GB.soil)} * 1.25;
        land = mix( ${lin(GB.soil)} * 0.8, r1 < 0.7 ? crop * core : crop, bed * ( r1 < 0.7 ? head : 1.0 ) );
      } else {
        land = mix( ${lin(GB.lane)} * 0.75, grass, 0.35 + 0.4 * groundNoise( vGroundXZ / 2.7 ) ); // 하우스 사이의 다진 바닥(형태는 farmMesh.ts)
      }
      land *= 0.85 + 0.3 * r2;
      float across6 = r2 < 0.5 ? a.x : a.y;
      float down = r2 < 0.5 ? a.y : a.x;
      float row = groundNoise( vec2( across6 / 1.9, down / 55.0 ) + cell * 7.0 ); // 농기계가 지나간 결. 하늘에서도 읽힌다
      float patchy = 0.6 * groundNoise( vGroundXZ / 17.0 + 60.0 ) + 0.4 * groundNoise( vGroundXZ / 5.0 );
      land *= 1.0 + 0.5 * ( row - 0.5 ) * ( 1.0 - smoothstep( 0.9, 2.2, px ) );
      land *= 0.72 + 0.56 * patchy;
      land = mix( land, grass, 0.4 * ( 1.0 - 0.8 * near ) * smoothstep( 0.55, 0.8, patchy ) * step( 1.5, kind ) ); // 덜 자란 자리와 잡초
      float bank = 1.0 - smoothstep( 0.45 - px * 0.5, 0.75 + px * 0.5, side ); // 둑
      bank *= 1.0 / ( 1.0 + px * 0.6 );
      land = mix( land, grass * 1.35, bank );
      wet *= 1.0 - bank;
      float lane = 1.0 - smoothstep( 1.5 - px * 0.5, 1.7 + px * 0.5, abs( m.y - 1.9 ) );
      if ( lane > 0.0 ) {
        vec3 laneC = ${lin(GB.lane)} * ( 0.85 + 0.3 * groundNoise( p / 1.7 ) );
        laneC *= 1.0 - 0.25 * near * ( 1.0 - smoothstep( 0.03, 0.08, abs( fract( m.x / 6.0 ) - 0.5 ) * 6.0 ) ); // 줄눈
        land = mix( land, laneC, lane );
      }
      wet *= 1.0 - lane;
      if ( fieldLamp( info.g ) ) {
        float pool = length( m - vec2( ${flt(FIELD_LAMP.u)}, ${flt(FIELD_LAMP.v)} ) );
        glow = exp( - pool * pool / 42.0 ) * ( 0.4 + 0.6 * lane );
      }
      float gap = abs( m.x - 1.1 );
      float wall = ( 1.0 - smoothstep( 0.7 - px * 0.5, 0.8 + px * 0.5, gap ) ) * ( 1.0 - lane ) / ( 1.0 + px * 0.4 );
      float stream = wall * ( 1.0 - smoothstep( 0.4 - px * 0.5, 0.45 + px * 0.5, gap ) );
      land = mix( land, ${lin(GB.channel)}, wall );
      land = mix( land, ${lin(GB.paddyWater)}, stream );
      wet = mix( wet, 1.0, stream );
    } else if ( kind > ${FIELD.pond - 1}.5 ) {
      vec2 q = ( m - size * 0.5 ) / vec2( 47.0, 32.0 );
      float shore = length( q ) + 0.12 * ( groundNoise( p / 17.0 ) - 0.5 );
      float edge = px / 40.0;
      float water = 1.0 - smoothstep( 0.93 - edge, 0.94 + edge, shore );
      float stone = 1.0 - smoothstep( 1.0 - edge, 1.02 + edge, shore );
      land = mix( grass, ${lin(GB.channel)} * ( 0.55 + 0.6 * groundNoise( p / 0.9 ) ), stone );
      land = mix( land, ${lin(GB.paddyWater)}, water );
      wet = water;
    }
    float brush = groundNoise( vGroundXZ / 3.1 + 21.0 );
    brush = mix( 0.5, brush, 1.0 - smoothstep( 1.0, 3.0, px ) );
    vec3 forest = mix( ${lin(GB.forest)} * 0.62, mix( ${lin(GB.forest)}, ${lin(GB.shrub)}, 0.45 ), smoothstep( 0.2, 0.85, 0.6 * clump + 0.4 * brush ) ); // 덤불과 그늘
    float wood = kind > 0.5 ? 0.0 : smoothstep( 0.4, 0.6, belt.b );
    land = mix( land, forest, wood );
    vec3 park = mix( ${lin(GB.lawn)}, ${lin(GB.forest)}, smoothstep( 0.5, 0.75, clump ) ) * ( 0.85 + 0.3 * clump );
    float ragged = clamp( belt.r + ( clump - 0.5 ) * 4.0 * belt.r * ( 1.0 - belt.r ), 0.0, 1.0 ); // 풀이 들쭉날쭉 파고든다
    diffuseColor.rgb = mix( diffuseColor.rgb, land, kind > 0.5 ? smoothstep( 0.2, 0.3, belt.r ) : ragged );
    diffuseColor.rgb = mix( diffuseColor.rgb, park, belt.g );
    beltGlow = glow * belt.r;
    beltWet = wet * belt.r;
  }
}
`;

// 환경 맵에는 도시 네온이 담겨 논에 색 띠로 비친다. 물에서는 색을 빼고 밝기만 남긴다
const WET_ENV = /* glsl */ `
{
  vec3 env = reflectedLight.indirectSpecular;
  float lum = dot( env, vec3( 0.2126, 0.7152, 0.0722 ) );
  vec3 calm = lum * mix( vec3( 0.95, 0.9, 0.95 ), vec3( 0.32, 0.38, 0.42 ), uGroundNight );
  reflectedLight.indirectSpecular = mix( env, calm, 0.92 * beltWet );
}
`;

// 도시 안에서 포장되지 않은 땅: 시멘트 바닥과 다진 흙이 얼룩지고 높은 곳일수록 흙과 풀이 많다.
// 얼룩은 이미 읽은 잡음을 쓰고, 줄눈과 자갈과 잡초는 픽셀이 작을 때만 읽는다
const CITY_GLSL = /* glsl */ `
if ( uGroundCity > 0.5 ) {
  float slope = smoothstep( 1.5, 14.0, vGroundY );
  float cement = smoothstep( 0.44, 0.52, 0.6 * n9 + 0.4 * n37 + 0.22 - 0.42 * slope ) * ( 1.0 - smoothstep( 14.0, 24.0, vGroundY ) );
  vec3 dirt = diffuseColor.rgb;
  vec3 slab = ${lin(TC.groundCement)} * ( 0.75 + 0.5 * n2 );
  float near = 1.0 - smoothstep( 0.12, 0.5, gpx );
  if ( near > 0.0 ) {
    float mid = groundNoise( vGroundXZ / 0.7 + 31.0 );
    float fine = mix( 0.5, groundNoise( vGroundXZ / 0.045 + 77.0 ), 1.0 - smoothstep( 0.012, 0.045, gpx ) );
    float weed = groundNoise( vGroundXZ / 1.6 + 113.0 );
    vec2 j = abs( fract( vGroundXZ / 3.0 + 0.5 ) - 0.5 ) * 3.0;
    float seam = min( j.x, j.y );
    float w = 0.02 + gpx;
    float joint = ( 1.0 - smoothstep( 0.5 * w, w, seam ) ) * min( 1.0, 0.04 / w );
    float vein = abs( 0.65 * n2 + 0.35 * mid - 0.5 );
    float crack = ( 1.0 - smoothstep( 0.006, 0.006 + 0.25 * gpx + 0.006, vein ) ) * min( 1.0, 0.03 / w );
    slab *= mix( 1.0, ( 0.82 + 0.36 * mid ) * ( 0.88 + 0.24 * fine ) * ( 1.0 - 0.6 * max( joint, 0.7 * crack ) ), near );
    float stone = smoothstep( 0.74, 0.86, fine );
    dirt *= mix( 1.0, ( 0.78 + 0.44 * mid ) * ( 0.88 + 0.24 * fine + 0.4 * stone ), near );
    float tuft = smoothstep( 0.6, 0.9, 0.75 * weed + 0.25 * mid + 0.2 * ( fine - 0.5 ) + 0.2 * slope );
    vec3 green = ${lin(TC.groundWeed)} * ( 0.7 + 0.6 * fine );
    dirt = mix( dirt, green, 0.85 * near * tuft );
    slab = mix( slab, green, 0.7 * near * smoothstep( 0.6, 0.75, weed ) * ( 1.0 - smoothstep( 0.03, 0.1 + gpx, seam + 0.1 * ( fine - 0.5 ) ) ) ); // 줄눈에 난 풀
  }
  diffuseColor.rgb = mix( dirt, slab, cement );
}
`;

// 둔치와 섬의 잔디(초록이 붉은색의 두 배쯤인 꼭짓점 색). 돌 사면과 습지 둘레는 그대로 둔다.
// 가까이서는 풀포기, 중간 거리에서는 토끼풀과 밟혀 마른 자리로 읽히고, 픽셀이 커지면 평균으로 바뀐다
const LAWN_GLSL = /* glsl */ `
if ( uGroundCity < 0.5 ) {
  float lawn = smoothstep( 1.9, 2.6, vColor.g / max( vColor.r, 1e-4 ) );
  if ( lawn > 0.0 ) {
    float px = sqrt( gw.x * gw.y ); // 비스듬히 볼 때 긴 쪽만 재면 풀 결이 몇 m 앞에서 사라진다
    float mid = 1.0 - smoothstep( 0.4, 1.6, px );
    float near = 1.0 - smoothstep( 0.07, 0.3, px );
    float clover = smoothstep( 0.5, 0.75, groundNoise( vGroundXZ / 3.1 + 57.0 ) );
    float bare = smoothstep( 0.6, 0.8, 0.6 * groundNoise( vGroundXZ / 5.3 + 131.0 ) + 0.4 * n2 );
    vec3 turf = diffuseColor.rgb * vec3( 1.5, 1.0, 0.85 );
    turf *= mix( vec3( 1.0 ), vec3( 0.84, 0.92, 0.95 ), mid * clover );
    turf = mix( turf, ${lin(GB.ripe)} * 0.62, 0.4 * bare );
    if ( near > 0.0 ) {
      float tuft = groundNoise( vGroundXZ / 0.31 );
      float clump = groundNoise( mat2( 0.8, -0.6, 0.6, 0.8 ) * vGroundXZ / 0.11 );
      float blade = mix( 0.5, groundNoise( vGroundXZ / vec2( 0.03, 0.05 ) + 19.0 ), 1.0 - smoothstep( 0.012, 0.05, px ) );
      turf *= mix( 1.0, ( 0.85 + 0.3 * tuft ) * ( 0.62 + 0.76 * clump ) * ( 0.7 + 0.6 * blade ), near );
    }
    diffuseColor.rgb = mix( diffuseColor.rgb, turf, lawn );
  }
}
`;

export function createGroundDetail(belt?: BeltField): GroundDetail {
  const uSkyFill = { value: new THREE.Color(0, 0, 0) };
  const uNight = { value: 0 };
  const tex = new THREE.DataTexture(
    belt ? belt.data : new Uint8Array(4),
    belt ? belt.size : 1,
    belt ? belt.size : 1,
    THREE.RGBAFormat,
  );
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  const cells = new THREE.DataTexture(
    belt ? belt.cells.data : new Uint8Array(4),
    belt ? belt.cells.w : 1,
    belt ? belt.cells.h : 1,
    THREE.RGBAFormat,
  );
  cells.needsUpdate = true;
  const uBelt = { value: tex };
  const uGroundNoise = { value: noiseTexture() };
  const uBeltExtent = { value: belt ? belt.extent : 1 };
  const lo = GROUND_GRAIN.min.toFixed(3);
  const span = (GROUND_GRAIN.max - GROUND_GRAIN.min).toFixed(3);
  const pars = /* glsl */ `
uniform vec3 uGroundSkyFill;
uniform sampler2D uBelt;
uniform sampler2D uFields;
uniform sampler2D uGroundNoise;
uniform float uBeltExtent;
uniform float uGroundNight;
uniform float uGroundCity;
varying vec2 vGroundXZ;
varying float vGroundY;
float beltGlow = 0.0;
float beltWet = 0.0;
float groundHash( vec2 p ) {
  return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 );
}
bool fieldLamp( float roll ) {
  return mod( floor( roll * 255.0 + 0.5 ) * 37.0, 256.0 ) < ${flt(FIELD_LAMP.share)};
}
float groundNoise( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  vec2 u = f * f * ( 3.0 - 2.0 * f );
  return textureLod( uGroundNoise, ( i + u + 0.5 ) / ${NOISE_CELLS.toFixed(1)}, 0.0 ).r;
}
`;
  const grain = /* glsl */ `
#include <color_fragment>
vec4 belt = texture2D( uBelt, vGroundXZ / ( 2.0 * uBeltExtent ) + 0.5 );
vec2 gw = fwidth( vGroundXZ ); // 분기 안에서는 미분이 정해지지 않는다
float gpx = max( gw.x, gw.y );
if ( max( belt.r, belt.g ) < 0.999 ) { // 그린벨트 안은 아래에서 색을 통째로 덮는다
  float n37 = groundNoise( vGroundXZ / 37.0 );
  float n9 = groundNoise( vGroundXZ / 9.0 );
  float n2 = groundNoise( vGroundXZ / 2.3 );
  diffuseColor.rgb *= ${lo} + ${span} * smoothstep( 0.25, 0.75, 0.55 * n37 + 0.3 * n9 + 0.15 * n2 );
  ${CITY_GLSL}
  ${LAWN_GLSL}
}
${BELT_GLSL}
`;
  const fill = /* glsl */ `
#include <emissivemap_fragment>
totalEmissiveRadiance += diffuseColor.rgb * uGroundSkyFill;
totalEmissiveRadiance += vec3( 0.9, 0.66, 0.38 ) * 0.09 * beltGlow * uGroundNight; // 농로 가로등
{
  float graze = pow( clamp( 1.0 - dot( normal, normalize( vViewPosition ) ), 0.0, 1.0 ), 4.0 );
  totalEmissiveRadiance += beltWet * ( uGroundSkyFill + emissive * 2.0 ) * ( 0.06 + 0.34 * graze ); // 물에 비친 하늘
}
`;
  const apply = (shader: THREE.WebGLProgramParametersWithUniforms, city: boolean): void => {
    shader.uniforms.uGroundCity = { value: city ? 1 : 0 }; // 둔치와 제방도 같은 프로그램을 쓴다
    shader.uniforms.uGroundSkyFill = uSkyFill;
    shader.uniforms.uBelt = uBelt;
    shader.uniforms.uFields = { value: cells };
    shader.uniforms.uGroundNoise = uGroundNoise;
    shader.uniforms.uBeltExtent = uBeltExtent;
    shader.uniforms.uGroundNight = uNight;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec2 vGroundXZ;\nvarying float vGroundY;',
      )
      .replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nvec3 groundPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;\nvGroundXZ = groundPos.xz;\nvGroundY = groundPos.y;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${pars}`)
      .replace('#include <color_fragment>', grain)
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = mix( roughnessFactor, 0.14, beltWet );',
      )
      .replace('#include <emissivemap_fragment>', fill)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${WET_ENV}`);
  };
  return {
    patch(material, city = false) {
      const prev = material.onBeforeCompile.bind(material);
      const prevKey = material.customProgramCacheKey.bind(material);
      material.onBeforeCompile = (shader, renderer) => {
        prev(shader, renderer);
        apply(shader, city);
      };
      material.customProgramCacheKey = () => `${prevKey()}:ground-detail`;
    },
    update(skyFill, night) {
      if (skyFill) uSkyFill.value.copy(skyFill);
      else uSkyFill.value.setRGB(0, 0, 0);
      uNight.value = night;
    },
    dispose() {
      tex.dispose();
      cells.dispose();
      uGroundNoise.value.dispose();
    },
  };
}
