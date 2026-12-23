import * as THREE from 'three';
import { GREENBELT_COLORS as GB, TERRAIN_COLORS as TC } from '../core/palette';
import { createRng } from '../core/random';
import type { BeltField } from './greenbelt';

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

export interface GroundDetail {
  patch(material: THREE.Material, city?: boolean): void; // 재질의 기존 onBeforeCompile(rim 패치) 다음에 돈다
  update(skyFill: THREE.Color | undefined, night: number): void;
  dispose(): void;
}

const lin = (hex: number): string => {
  const c = new THREE.Color().setHex(hex);
  return `vec3( ${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)} )`;
};

// 그린벨트 필지: 회전한 110 x 80 m 격자마다 해시로 논밭, 비닐하우스, 맨흙, 풀을 고른다. 숲과 공원은 텍스처 채널을 따른다
const BELT_GLSL = /* glsl */ `
{
  vec4 belt = texture2D( uBelt, vGroundXZ / ( 2.0 * uBeltExtent ) + 0.5 );
  if ( belt.r + belt.g > 0.004 ) {
    vec2 p = mat2( 0.94, 0.34, -0.34, 0.94 ) * vGroundXZ;
    vec2 size = vec2( 110.0, 80.0 );
    vec2 cell = floor( p / size );
    vec2 f = fract( p / size );
    float h = groundHash( cell + 17.0 );
    float h2 = groundHash( cell + 53.0 );
    float edge = min( min( f.x, 1.0 - f.x ) * size.x, min( f.y, 1.0 - f.y ) * size.y );
    vec2 q = h2 < 0.5 ? p : p.yx;
    float rows = q.x / ( 3.0 + 3.0 * h2 );
    float stripe = smoothstep( 0.3, 0.5, abs( fract( rows ) - 0.5 ) * 2.0 );
    float tone = 0.85 + 0.3 * groundHash( cell + 91.0 );
    vec3 land;
    float glow = 0.0;
    if ( h < 0.34 ) {
      land = mix( ${lin(GB.crop)}, ${lin(GB.ripe)}, step( 0.65, h2 ) ) * ( 0.9 + 0.15 * stripe );
    } else if ( h < 0.44 ) {
      float house = fract( q.x / 9.0 );
      float roof = smoothstep( 0.04, 0.12, house ) * ( 1.0 - smoothstep( 0.72, 0.8, house ) );
      land = mix( ${lin(GB.path)}, ${lin(GB.greenhouse)}, roof );
      glow = roof * step( 0.55, h2 ); // 밤에 불 켠 하우스
    } else if ( h < 0.54 ) {
      land = ${lin(GB.soil)} * ( 0.85 + 0.25 * stripe );
    } else {
      land = ${lin(GB.scrub)};
    }
    land *= tone;
    land = mix( mix( ${lin(GB.path)}, land, 0.5 ), land, smoothstep( 0.8, 2.2, edge ) );
    float clump = groundNoise( vGroundXZ / 21.0 ) * 0.6 + groundNoise( vGroundXZ / 6.0 ) * 0.4;
    vec3 forest = ${lin(GB.forest)} * ( 0.6 + 0.8 * clump );
    float wood = smoothstep( 0.4, 0.6, belt.b );
    land = mix( land, forest, wood );
    vec3 park = mix( ${lin(GB.lawn)}, ${lin(GB.forest)}, smoothstep( 0.5, 0.75, clump ) ) * ( 0.85 + 0.3 * clump );
    diffuseColor.rgb = mix( diffuseColor.rgb, land, belt.r );
    diffuseColor.rgb = mix( diffuseColor.rgb, park, belt.g );
    beltGlow = glow * belt.r * ( 1.0 - wood );
  }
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
  const uBelt = { value: tex };
  const uGroundNoise = { value: noiseTexture() };
  const uBeltExtent = { value: belt ? belt.extent : 1 };
  const lo = GROUND_GRAIN.min.toFixed(3);
  const span = (GROUND_GRAIN.max - GROUND_GRAIN.min).toFixed(3);
  const pars = /* glsl */ `
uniform vec3 uGroundSkyFill;
uniform sampler2D uBelt;
uniform sampler2D uGroundNoise;
uniform float uBeltExtent;
uniform float uGroundNight;
uniform float uGroundCity;
varying vec2 vGroundXZ;
varying float vGroundY;
float beltGlow = 0.0;
float groundHash( vec2 p ) {
  return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 );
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
{
  float n37 = groundNoise( vGroundXZ / 37.0 );
  float n9 = groundNoise( vGroundXZ / 9.0 );
  float n2 = groundNoise( vGroundXZ / 2.3 );
  vec2 gw = fwidth( vGroundXZ );
  float gpx = max( gw.x, gw.y );
  diffuseColor.rgb *= ${lo} + ${span} * smoothstep( 0.25, 0.75, 0.55 * n37 + 0.3 * n9 + 0.15 * n2 );
  ${CITY_GLSL}
}
${BELT_GLSL}
`;
  const fill = /* glsl */ `
#include <emissivemap_fragment>
totalEmissiveRadiance += diffuseColor.rgb * uGroundSkyFill;
totalEmissiveRadiance += vec3( 0.9, 0.62, 0.3 ) * 0.06 * beltGlow * uGroundNight; // 하우스 불빛
`;
  const apply = (shader: THREE.WebGLProgramParametersWithUniforms, city: boolean): void => {
    shader.uniforms.uGroundCity = { value: city ? 1 : 0 }; // 둔치와 제방도 같은 프로그램을 쓴다
    shader.uniforms.uGroundSkyFill = uSkyFill;
    shader.uniforms.uBelt = uBelt;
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
      .replace('#include <emissivemap_fragment>', fill);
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
      uGroundNoise.value.dispose();
    },
  };
}
