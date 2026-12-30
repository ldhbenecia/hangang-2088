import * as THREE from 'three';
import { NEON } from '../../core/palette';
import type { Ctx, Env } from '../../core/types';
import { materialGlsl } from '../../materials/glsl';
import { createMaterialLibrary } from '../../materials/library';
import { ROAD_UNIT, type GroundMesh } from './build';
import { Mark, SURFACE_COLORS, SURFACE_FLOOR, Surface } from './surfaces';

export interface GroundMaterial {
  readonly material: THREE.Material;
  geometry(mesh: GroundMesh): THREE.BufferGeometry;
  update(env: Env, dt: number, elapsed: number): void;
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
uniform float uPower;
uniform vec3 uCyan;
uniform vec3 uMagenta;
uniform vec3 uAmber;
uniform vec3 uTeal;
const int GROUND_FLOOR[ ${SURFACES.length} ] = int[ ${SURFACES.length} ]( ${SURFACES.map((k) => SURFACE_FLOOR[k]).join(', ')} );
${materialGlsl('floor')}

float gHash( vec2 p ) {
  vec3 q = fract( vec3( p.xyx ) * 0.1031 );
  q += dot( q, q.yzx + 33.33 );
  return fract( ( q.x + q.y ) * q.z );
}
// 격자 step(m)의 잡음. 512 m에서 되풀이되어 타일 사이에 이음매가 없다
float gWrap( vec2 p, float step_ ) {
  float n = 512.0 / step_;
  vec2 q = p / step_;
  vec2 i = floor( q );
  vec2 f = q - i;
  f = f * f * ( 3.0 - 2.0 * f );
  vec2 a = mod( i, n );
  vec2 b = mod( i + 1.0, n );
  return mix( mix( gHash( a ), gHash( vec2( b.x, a.y ) ), f.x ), mix( gHash( vec2( a.x, b.y ) ), gHash( b ), f.x ), f.y );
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
int gFloor = GROUND_FLOOR[ gKind ];
vec2 gDx = dFdx( vTile );
vec2 gDy = dFdy( vTile );
float gPx = max( length( gDx ), length( gDy ) ); // 한 픽셀이 덮는 m
FloorSurface gSurf = FloorSurface( vec3( 1.0 ), vec2( 0.0 ), 0.0 );
if ( gFloor >= 0 ) gSurf = floorSurface( gFloor, vTile, gDx, gDy );
diffuseColor.rgb = uSurface[ gKind ] * gSurf.tint;
bool gRoad = gKind == ${Surface.asphalt} || gKind == ${Surface.asphaltOld} || gKind == ${Surface.cycle};
bool gHard = gRoad || gKind == ${Surface.paving} || gKind == ${Surface.granite} || gKind == ${Surface.concrete};
// 빗물이 고인 자리. 512 m 타일의 이음매가 보이지 않게 격자 주기를 접는다
float gPool = gHard ? smoothstep( 0.52, 0.7, gWrap( vTile, 8.0 ) * 0.65 + gWrap( vTile, 2.0 ) * 0.35 ) : 0.0;
gPool *= uWetness * ( 1.0 - smoothstep( 0.6, 2.5, gPx ) );
diffuseColor.rgb *= 1.0 - 0.45 * uWetness * ( gHard ? 0.6 + 0.4 * gPool : 0.3 );
vec3 gGlow = vec3( 0.0 );
float gInlay = 0.0; // 꺼진 발광선의 유리 띠
float gA = vRoad.y;
float gB = vRoad.z;
float gIn = min( gA, gB );
float gEdge = vRoad.w - abs( vRoad.x );
if ( gHas( ${Mark.lanes}.0 ) && gIn > 1.0 ) {
  // 자율주행 차로: 차로마다 가운데에 박힌 유도선. 빛 토막이 진행 방향으로 흐른다(우측 통행)
  bool oneway = gHas( ${Mark.oneway}.0 );
  float lane = 2.0 * vRoad.w / max( vMat.w, 1.0 );
  float x = vRoad.x + vRoad.w;
  float k = clamp( floor( x / lane ), 0.0, max( vMat.w - 1.0, 0.0 ) );
  float guide = gLine( x - ( k + 0.5 ) * lane, 0.09 );
  float dir = oneway || vRoad.x > 0.0 ? 1.0 : -1.0;
  float run = fract( ( gA * dir - uTime * ( 9.0 + 2.0 * gHash( vec2( k, 3.0 ) ) ) ) / 32.0 + gHash( vec2( k, 7.0 ) ) );
  float pulse = pow( run, 7.0 );
  float soft = mix( pulse, 0.12, smoothstep( 3.0, 12.0, gPx ) );
  gGlow += uCyan * guide * ( 0.1 + 1.5 * soft );
  gInlay = max( gInlay, guide );
  // 차로 경계는 어두운 홈과 짧은 표지 불빛
  float kk = clamp( floor( x / lane + 0.5 ), 1.0, max( vMat.w - 1.0, 1.0 ) );
  float stud = vMat.w > 1.5 ? gLine( x - kk * lane, 0.12 ) * smoothstep( 0.0, 0.2, 0.35 - abs( mod( gA, 8.0 ) - 4.0 ) ) : 0.0;
  bool centre = ! oneway && abs( kk * 2.0 - vMat.w ) < 0.5;
  gGlow += ( centre ? uAmber : vec3( 0.75, 0.9, 1.0 ) ) * stud * 0.7;
  gInlay = max( gInlay, stud );
  float stop = 0.0;
  if ( gHas( ${Mark.stopB}.0 ) && ( oneway || vRoad.x > 0.0 ) ) stop = gLine( gB - 4.5, 0.3 );
  if ( gHas( ${Mark.stopA}.0 ) && ! oneway && vRoad.x < 0.0 ) stop = max( stop, gLine( gA - 4.5, 0.3 ) );
  gGlow += uMagenta * stop * 0.9;
  gInlay = max( gInlay, stop );
}
if ( gRoad && vRoad.w > 1.5 && gIn > 0.0 && ! gHas( ${Mark.zebra}.0 ) ) {
  float rim = gLine( gEdge - 0.18, 0.07 );
  gGlow += ( gHas( ${Mark.artery}.0 ) ? uCyan : uAmber ) * rim * 0.28;
  gInlay = max( gInlay, rim * 0.6 );
}
if ( gHas( ${Mark.zebra}.0 ) ) {
  // 홀로 횡단보도: 막대가 건너는 방향으로 차례로 밝아진다
  float s = fract( gA );
  float aa = fwidth( gA ) + 1e-4;
  float bar = clamp( ( 0.27 - abs( s - 0.5 ) ) / aa + 0.5, 0.0, 1.0 );
  bar = mix( bar, 0.54, clamp( aa * 1.5 - 0.5, 0.0, 1.0 ) );
  float inside = smoothstep( 0.0, 0.25, gEdge );
  float sweep = 0.35 + 0.65 * pow( 0.5 + 0.5 * sin( ( floor( gA ) - uTime * 5.0 ) * 0.5 ), 3.0 );
  float scan = 0.75 + 0.25 * step( 0.5, fract( vRoad.x * 6.0 ) ) * ( 1.0 - smoothstep( 0.03, 0.1, gPx ) );
  gGlow += mix( uCyan, vec3( 0.9, 1.0, 1.0 ), 0.45 ) * bar * inside * sweep * scan * 0.55;
  gInlay = max( gInlay, bar * inside );
}
diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.02, 0.05, 0.055 ), gInlay * 0.85 );
if ( gHas( ${Mark.walk}.0 ) ) {
  float kerb = gLine( - gEdge - 0.12, 0.24 );
  diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.1 ), kerb );
}
if ( gKind == ${Surface.water} ) {
  // 빛나는 물길: 느리게 흐르는 물결의 마루에 빛이 맺힌다
  vec2 q = vTile + vec2( uTime * 0.6, uTime * 0.25 );
  float a = gWrap( q, 8.0 );
  float b = gWrap( vTile - vec2( uTime * 0.4, - uTime * 0.5 ), 4.0 );
  float vein = 1.0 - abs( a - b ) * 5.0;
  vein = mix( pow( clamp( vein, 0.0, 1.0 ), 4.0 ), 0.16, smoothstep( 1.0, 5.0, gPx ) );
  gGlow += mix( uTeal, uCyan, a ) * ( 0.05 + 0.42 * vein );
}
`;

const NORMAL = /* glsl */ `
#include <normal_fragment_maps>
normal = normalize( normal + ( viewMatrix * vec4( gSurf.slope.x, 0.0, gSurf.slope.y, 0.0 ) ).xyz * ( 1.0 - 0.85 * gPool ) );
`;

const LIGHT = /* glsl */ `
#include <emissivemap_fragment>
totalEmissiveRadiance += diffuseColor.rgb * uFill * ( gHard ? vec3( 0.5, 0.72, 0.82 ) : vec3( 0.8 ) );
if ( uLamps > 0.0 ) {
  if ( vRoad.w > 0.0 ) {
    // 스마트 폴: 길 양옆에 32 m마다 엇갈려 선다. 실제 광원 없이 웅덩이 모양만 더한다
    vec2 along = mod( vec2( gA, gA + 16.0 ), 32.0 ) - 16.0;
    vec2 off = vec2( vRoad.x - vRoad.w, vRoad.x + vRoad.w );
    vec2 pool = exp( - ( along * along + off * off ) / 42.0 );
    pool = mix( pool, vec2( 0.14 ), smoothstep( 2.0, 8.0, gPx ) );
    vec3 lamp = vec3( 0.62, 0.9, 1.0 ) * pool.x + vec3( 1.0, 0.66, 0.36 ) * pool.y;
    totalEmissiveRadiance += ( diffuseColor.rgb + 0.014 ) * lamp * uLamps * 2.2;
    // 젖은 바닥에 번진 네온. 비스듬히 볼수록 진하다
    float graze = pow( 1.0 - clamp( dot( normal, normalize( vViewPosition ) ), 0.0, 1.0 ), 3.0 );
    float tone = gWrap( vTile, 32.0 );
    vec3 neon = mix( uCyan, uMagenta, smoothstep( 0.3, 0.8, tone ) );
    neon = mix( neon, uAmber, smoothstep( 0.5, 0.9, gWrap( vTile + 77.0, 32.0 ) ) );
    totalEmissiveRadiance += neon * ( 0.004 + 0.035 * gPool ) * graze * uWetness * uLamps;
  }
  float far = 1.0 - 0.55 * smoothstep( 2.0, 10.0, gPx );
  totalEmissiveRadiance += gGlow * uLamps * far;
  if ( gHas( ${Mark.artery}.0 ) ) totalEmissiveRadiance += uCyan * ( 0.022 + 0.16 * pow( fract( ( gA - uTime * 24.0 ) / 128.0 ), 5.0 ) ) * smoothstep( 1.0, 5.0, gPx ) * uLamps;
}
totalEmissiveRadiance += gGlow * 0.8 * ( 1.0 - uLamps ) * uPower; // 낮에도 켜져 있다
`;

// 거친 자리까지 하늘을 다 비추면 낮의 노면이 잿빛으로 뜬다. 고인 물만 거울로 남긴다
const REFLECT = /* glsl */ `
#include <lights_fragment_end>
if ( gHard ) reflectedLight.indirectSpecular *= mix( vec3( 0.22, 0.3, 0.34 ), vec3( 1.0 ), gPool );
`;

const ROUGH = /* glsl */ `
#include <roughnessmap_fragment>
if ( gKind == ${Surface.water} ) roughnessFactor = 0.08;
else {
  float wetGloss = gHard ? mix( 0.2, 0.88, gPool ) : 0.1;
  roughnessFactor = clamp( ( roughnessFactor + gSurf.rough ) * ( 1.0 - wetGloss * uWetness ), 0.06, 1.0 );
}
roughnessFactor = mix( roughnessFactor, 0.25, gInlay * 0.7 );
`;

const FLOOR_ALTITUDE = 260; // m, 지붕 위로 이보다 높이 뜬 동안에는 바닥 질감을 받지 않는다

export function createGroundMaterial(ctx: Ctx): GroundMaterial {
  const floor = createMaterialLibrary({
    renderer: ctx.renderer,
    set: 'floor',
    quality: ctx.env.quality,
    onQuality: ctx.onQuality,
    wanted: () => ctx.camera.position.y < FLOOR_ALTITUDE,
  });
  const uniforms = {
    uSurface: { value: SURFACES.map((k) => new THREE.Color(SURFACE_COLORS[k])) },
    uFill: { value: new THREE.Color() },
    uLamps: { value: 0 },
    uWetness: { value: 0 },
    uTime: { value: 0 },
    uPower: { value: 0 },
    uCyan: { value: new THREE.Color(NEON.neonCyan.hex) },
    uMagenta: { value: new THREE.Color(NEON.neonMagenta.hex) },
    uAmber: { value: new THREE.Color(NEON.neonAmber.hex) },
    uTeal: { value: new THREE.Color(NEON.neonTeal.hex) },
  };
  const material = new THREE.MeshStandardMaterial({
    roughness: 0.92,
    side: THREE.DoubleSide, // 다리 옆면과 밑면
  });
  material.name = 'world.ground';
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, floor.uniforms);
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
      .replace('#include <normal_fragment_maps>', NORMAL)
      .replace('#include <emissivemap_fragment>', LIGHT)
      .replace('#include <lights_fragment_end>', REFLECT);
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
    update(env, dt, elapsed) {
      floor.update(dt);
      uniforms.uPower.value = env.powerOn;
      if (env.surfaceFill) uniforms.uFill.value.copy(env.surfaceFill);
      uniforms.uLamps.value = env.lampsOn * env.powerOn;
      uniforms.uWetness.value = env.wetness;
      uniforms.uTime.value = elapsed % 1000;
    },
    dispose() {
      material.dispose();
      floor.dispose();
    },
  };
}
