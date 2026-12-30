import * as THREE from 'three';
import type { Env } from '../../core/types';
import { ROAD_UNIT, type GroundMesh } from './build';
import { Mark, SURFACE_COLORS, Surface } from './surfaces';

export interface GroundMaterial {
  readonly material: THREE.Material;
  geometry(mesh: GroundMesh): THREE.BufferGeometry;
  update(env: Env, elapsed: number): void;
  dispose(): void;
}

const LAYER_BIAS = 1.2e-6; // NDC. 같은 평면에 겹친 층의 깊이 다툼을 층 번호 순서로 푼다
const SURFACES = Object.keys(Surface) as (keyof typeof Surface)[];

const VERTEX_PARS = /* glsl */ `
attribute vec4 aRoad;
attribute vec4 aMat;
varying vec4 vRoad;
varying vec2 vTile;
flat varying vec4 vMat;
`;

const FRAGMENT_PARS = /* glsl */ `
varying vec4 vRoad;
varying vec2 vTile;
flat varying vec4 vMat;
uniform vec3 uSurface[ ${SURFACES.length} ];
uniform vec3 uFill;
uniform float uLamps;
uniform float uWetness;
uniform float uTime;

float gHash( vec2 p ) {
  vec3 q = fract( vec3( p.xyx ) * 0.1031 );
  q += dot( q, q.yzx + 33.33 );
  return fract( ( q.x + q.y ) * q.z );
}
float gNoise( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( gHash( i ), gHash( i + vec2( 1, 0 ) ), f.x ), mix( gHash( i + vec2( 0, 1 ) ), gHash( i + vec2( 1, 1 ) ), f.x ), f.y );
}
bool gHas( float bit ) { return mod( floor( vMat.z / bit ), 2.0 ) > 0.5; }
// 폭이 w인 선의 덮는 비율. 한 픽셀보다 가늘어지면 옅어진다
float gLine( float d, float w ) {
  float aa = fwidth( d ) + 1e-4;
  return clamp( ( w * 0.5 - abs( d ) ) / aa + 0.5, 0.0, 1.0 ) * min( 1.0, w / aa );
}
`;

const PAINT = /* glsl */ `
#include <color_fragment>
int gKind = int( vMat.x + 0.5 );
diffuseColor.rgb = uSurface[ gKind ];
float gFar = smoothstep( 120.0, 420.0, vViewPosition.z );
float gGrain = gNoise( vTile / 9.0 ) * 0.6 + mix( gNoise( vTile * 1.7 ), 0.5, gFar ) * 0.4;
diffuseColor.rgb *= 0.8 + 0.4 * gGrain;
float gPaint = 0.0;
vec3 gPaintColor = vec3( 0.42 );
float gA = vRoad.y;
float gB = vRoad.z;
float gIn = min( gA, gB );
if ( gHas( ${Mark.lanes}.0 ) && gIn > 1.0 ) {
  float lanes = max( vMat.w, 1.0 );
  float lane = 2.0 * vRoad.w / lanes;
  float x = vRoad.x + vRoad.w;
  bool oneway = gHas( ${Mark.oneway}.0 );
  float k = clamp( floor( x / lane + 0.5 ), 1.0, lanes - 1.0 );
  float d = x - k * lane;
  bool centre = ! oneway && abs( k * 2.0 - lanes ) < 0.5;
  float dash = smoothstep( 0.0, 0.3, 1.5 - abs( mod( gA, 8.0 ) - 1.5 ) );
  if ( centre ) {
    gPaint = max( gLine( d - 0.14, 0.12 ), gLine( d + 0.14, 0.12 ) );
    gPaintColor = vec3( 0.46, 0.28, 0.03 );
  } else if ( lanes > 1.5 ) {
    gPaint = gLine( d, 0.13 ) * ( gIn < 24.0 ? 1.0 : dash );
  }
  float edge = gLine( vRoad.w - abs( vRoad.x ) - 0.35, 0.12 );
  if ( edge > gPaint ) { gPaint = edge; gPaintColor = vec3( 0.42 ); }
  // 정지선은 교차로로 들어가는 쪽 차로에만 긋는다(우측 통행)
  float stopB = gHas( ${Mark.stopB}.0 ) ? gLine( gB - 4.5, 0.45 ) * ( oneway || vRoad.x > 0.0 ? 1.0 : 0.0 ) : 0.0;
  float stopA = gHas( ${Mark.stopA}.0 ) && ! oneway ? gLine( gA - 4.5, 0.45 ) * ( vRoad.x < 0.0 ? 1.0 : 0.0 ) : 0.0;
  float stop = max( stopA, stopB );
  if ( stop > gPaint ) { gPaint = stop; gPaintColor = vec3( 0.42 ); }
}
if ( gHas( ${Mark.zebra}.0 ) ) {
  float s = fract( gA / 1.0 );
  float aa = fwidth( gA ) + 1e-4;
  float bar = clamp( ( 0.25 - abs( s - 0.5 ) ) / aa + 0.5, 0.0, 1.0 );
  gPaint = mix( bar, 0.5, clamp( aa * 1.5 - 0.5, 0.0, 1.0 ) );
}
gPaint *= 0.7 + 0.3 * gNoise( vTile * 3.1 );
diffuseColor.rgb = mix( diffuseColor.rgb, gPaintColor, gPaint );
if ( gHas( ${Mark.walk}.0 ) ) {
  float kerb = gLine( abs( vRoad.x ) - vRoad.w - 0.12, 0.24 );
  diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.12 ), kerb );
}
`;

const LIGHT = /* glsl */ `
#include <emissivemap_fragment>
totalEmissiveRadiance += diffuseColor.rgb * uFill;
if ( uLamps > 0.0 && vRoad.w > 0.0 ) {
  // 가로등: 길 양옆에 28 m마다 엇갈려 선다. 실제 광원 없이 웅덩이 모양만 더한다
  float side = vRoad.x < 0.0 ? 0.0 : 14.0;
  float along = mod( gA + side, 28.0 ) - 14.0;
  float off = abs( vRoad.x ) - vRoad.w;
  float pool = exp( - ( along * along + off * off ) / 60.0 );
  float lit = mix( pool, 0.32, smoothstep( 500.0, 1500.0, vViewPosition.z ) );
  if ( vMat.z < 0.5 ) lit = 0.35;
  totalEmissiveRadiance += ( diffuseColor.rgb + 0.004 ) * vec3( 1.0, 0.74, 0.46 ) * lit * uLamps * 2.6;
}
`;

const ROUGH = /* glsl */ `
#include <roughnessmap_fragment>
if ( gKind == ${Surface.water} ) roughnessFactor = 0.12;
else roughnessFactor *= 1.0 - 0.45 * uWetness * ( gKind == ${Surface.grass} || gKind == ${Surface.forest} ? 0.2 : 1.0 ) * ( 0.5 + 0.5 * gGrain );
`;

export function createGroundMaterial(): GroundMaterial {
  const uniforms = {
    uSurface: { value: SURFACES.map((k) => new THREE.Color(SURFACE_COLORS[k])) },
    uFill: { value: new THREE.Color() },
    uLamps: { value: 0 },
    uWetness: { value: 0 },
    uTime: { value: 0 },
  };
  const material = new THREE.MeshStandardMaterial({
    roughness: 0.92,
    side: THREE.DoubleSide, // 다리 옆면과 밑면
  });
  material.name = 'world.ground';
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${VERTEX_PARS}`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vRoad = aRoad * ${ROAD_UNIT};
        vMat = aMat;
        vTile = position.xz;`,
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        gl_Position.z -= aMat.y * ${LAYER_BIAS.toExponential()} * gl_Position.w;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${FRAGMENT_PARS}`)
      .replace('#include <color_fragment>', PAINT)
      .replace('#include <roughnessmap_fragment>', ROUGH)
      .replace('#include <emissivemap_fragment>', LIGHT);
  };
  return {
    material,
    geometry(m) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(m.position, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(m.normal, 4, true));
      g.setAttribute('aRoad', new THREE.BufferAttribute(m.aRoad, 4));
      g.setAttribute('aMat', new THREE.BufferAttribute(m.aMat, 4));
      g.setIndex(new THREE.BufferAttribute(m.index, 1));
      return g;
    },
    update(env, elapsed) {
      if (env.surfaceFill) uniforms.uFill.value.copy(env.surfaceFill);
      uniforms.uLamps.value = env.lampsOn * env.powerOn;
      uniforms.uWetness.value = env.wetness;
      uniforms.uTime.value = elapsed % 1000;
    },
    dispose() {
      material.dispose();
    },
  };
}
