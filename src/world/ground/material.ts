import * as THREE from 'three';
import { NEON } from '../../core/palette';
import type { Ctx, Env } from '../../core/types';
import { materialGlsl } from '../../materials/glsl';
import { createMaterialLibrary } from '../../materials/library';
import { bindMaterial } from '../../materials/uniforms';
import { ROAD_UNIT, type GroundMesh } from './build';
import { CHARGE, POD_LANE, POLE_GAP, RAIL, RAIL_HALF } from './profile';
import { Mark, SURFACE_COLORS, SURFACE_FLOOR, Surface } from './surfaces';

export interface GroundMaterial {
  readonly material: THREE.Material;
  geometry(mesh: GroundMesh): THREE.BufferGeometry;
  update(env: Env, dt: number, elapsed: number): void;
  dispose(): void;
}

// 같은 평면에 겹친 층의 깊이 다툼을 층 번호 순서로 푼다. w에 대한 일차식이라야 다르게 쪼갠 삼각형끼리 어긋나지 않는다
const LAYER_BIAS = 1.2e-6; // NDC, 층마다
const LAYER_BIAS_NEAR = 4e-5; // 클립 공간, 층마다. 가까운 곳(w가 작은 곳)의 깊이 오차를 넘긴다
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
uniform float uDay; // 해가 지평선 아래면 0. 밤에는 가로등과 간판 빛이 노면을 밝힌다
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
bool gHard = gRoad || gKind == ${Surface.land} || gKind == ${Surface.paving} || gKind == ${Surface.granite} || gKind == ${Surface.concrete};
// 빗물이 고인 자리. 512 m 타일의 이음매가 보이지 않게 격자 주기를 접는다
float gPool = gHard ? smoothstep( 0.6, 0.84, gWrap( vTile, 8.0 ) * 0.6 + gWrap( vTile, 2.0 ) * 0.4 ) : 0.0;
gPool *= uWetness * ( 1.0 - smoothstep( 0.6, 2.5, gPx ) );
diffuseColor.rgb *= 1.0 - 0.45 * uWetness * ( gHard ? 0.6 + 0.4 * gPool : 0.3 );
vec3 gGlow = vec3( 0.0 );
float gInlay = 0.0; // 꺼진 발광선의 유리 띠
float gA = vRoad.y;
float gB = vRoad.z;
float gIn = min( gA, gB );
float gEdge = vRoad.w - abs( vRoad.x );
bool gOne = gHas( ${Mark.oneway}.0 );
float gDir = gOne || vRoad.x > 0.0 ? 1.0 : -1.0; // 우측 통행
if ( gHas( ${Mark.lanes}.0 ) && gIn > 1.0 ) {
  bool wide = gHas( ${Mark.boulevard}.0 );
  float n = max( vMat.w, 1.0 );
  // u: 가운데(일방통행은 왼쪽 끝)에서 바깥으로 잰 거리
  float u = gOne ? vRoad.x + vRoad.w : abs( vRoad.x );
  float rail = wide ? ( gOne ? ${RAIL.toFixed(1)} : ${RAIL_HALF.toFixed(1)} ) : 0.0;
  if ( ! wide && ! gOne ) n = max( floor( n * 0.5 ), 1.0 );
  float lane = wide ? ${POD_LANE.toFixed(1)} : ( gOne ? 2.0 : 1.0 ) * vRoad.w / n;
  float x = u - rail;
  float k = floor( x / lane );
  float aa = fwidth( vRoad.x ) + 1e-4;
  float fine = 1.0 - smoothstep( 0.15, 0.5, gPx );
  float phase = gA * gDir - uTime * ( 9.0 + 2.0 * gHash( vec2( k, 3.0 ) ) );
  if ( x > 0.0 && k < n ) {
    float mid = x - ( k + 0.5 ) * lane;
    float guide = gLine( mid, 0.08 );
    float run = fract( phase / 32.0 + gHash( vec2( k, 7.0 ) ) );
    float soft = mix( pow( max( run, 0.0 ), 7.0 ), 0.12, smoothstep( 3.0, 12.0, gPx ) );
    gGlow += uCyan * guide * ( 0.08 + 1.5 * soft );
    // 포드 차로 표시: 진행 방향을 가리키는 화살 세 겹이 24 m마다
    float c = mod( gA * gDir, 24.0 ) + abs( mid ) * 1.1;
    float chev = step( abs( mid ), 1.0 ) * step( c, 4.2 ) * step( 1.8, c ) * step( 0.5, fract( c / 0.8 ) ) * fine;
    gGlow += vec3( 0.6, 0.85, 1.0 ) * chev * 0.16;
    gInlay = max( gInlay, max( guide, chev * 0.5 ) );
    float seam = k > 0.5 ? gLine( x - k * lane, 0.1 ) * step( abs( mod( gA, 8.0 ) - 4.0 ), 0.3 ) : 0.0;
    gGlow += vec3( 0.75, 0.9, 1.0 ) * seam * 0.6;
    gInlay = max( gInlay, seam );
  }
  if ( wide ) {
    float side = rail + n * lane + ${CHARGE.toFixed(1)};
    if ( u < rail ) {
      // 셔틀 레일: 어두운 판 위의 두 줄. 긴 빛이 빠르게 지난다
      float panel = gLine( mod( gA, 4.0 ) - 2.0, 0.05 ) * fine;
      diffuseColor.rgb = vec3( 0.006, 0.008, 0.01 ) * ( 1.0 - 0.6 * panel );
      float off = gOne ? abs( u - rail * 0.5 ) - 0.72 : u - 0.72;
      float bar = gLine( off, 0.14 );
      float run = fract( ( gA * gDir - uTime * 28.0 ) / 160.0 );
      gGlow += mix( uAmber, vec3( 1.0, 0.9, 0.75 ), run ) * bar * ( 0.16 + 2.2 * pow( max( run, 0.0 ), 12.0 ) );
      gInlay = max( gInlay, bar );
    } else if ( u > side - ${CHARGE.toFixed(1)} && u < side ) {
      float cell = step( abs( mod( gA, 3.0 ) - 1.5 ), 1.0 );
      float level = step( fract( gA / 3.0 ), fract( uTime * 0.25 + gHash( vec2( floor( gA / 3.0 ), 5.0 ) ) ) );
      gGlow += uTeal * cell * ( 0.05 + 0.2 * level ) * mix( 0.4, 1.0, fine );
      gInlay = 0.6;
    } else if ( u >= side ) {
      // 바깥 띠: 화단과 보행로. 96 m마다 포드가 서는 자리
      float total = ( gOne ? 2.0 * vRoad.w : vRoad.w ) - side;
      float v = u - side;
      float bay = step( abs( mod( gA, 96.0 ) - 48.0 ), 8.0 );
      float bed = min( total * 0.45, 5.0 );
      float hedge = step( v, bed ) * step( 2.0, mod( gA, 16.0 ) ) * ( 1.0 - bay );
      diffuseColor.rgb = mix( uSurface[ ${Surface.paving} ] * gSurf.tint, vec3( 0.006, 0.022, 0.012 ) * ( 0.6 + 0.8 * gWrap( vTile, 0.5 ) ), hedge );
      float joint = max( gLine( mod( v, 0.8 ) - 0.4, 0.02 ), gLine( mod( gA, 1.6 ) - 0.8, 0.02 ) ) * fine;
      diffuseColor.rgb *= 1.0 - 0.5 * joint * ( 1.0 - hedge );
      gPool *= 1.0 - hedge;
      float rim = max( gLine( v - bed, 0.05 ) * ( 1.0 - bay ), gLine( v - 0.15, 0.1 ) );
      gGlow += uTeal * rim * 0.22;
      gGlow += mix( uMagenta, uCyan, 0.35 ) * bay * gLine( abs( mod( gA, 96.0 ) - 48.0 ) - 7.6, 0.2 ) * 0.7;
      // 환기구: 격자 아래에서 더운 빛이 샌다
      vec2 q = vec2( mod( gA, 48.0 ) - 9.0, v - mix( bed, total, 0.55 ) );
      float vent = step( max( abs( q.x ) - 0.9, abs( q.y ) - 0.45 ), 0.0 ) * step( 1.4, total );
      diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.008 ), vent );
      gGlow += vec3( 1.0, 0.45, 0.15 ) * vent * step( 0.5, fract( q.x * 6.0 ) ) * 0.12 * fine;
    }
  }
  float stop = 0.0;
  bool drive = u > rail && x < n * lane;
  if ( drive && gHas( ${Mark.stopB}.0 ) && gDir > 0.0 ) stop = gLine( gB - 4.5, 0.3 );
  if ( drive && gHas( ${Mark.stopA}.0 ) && gDir < 0.0 ) stop = max( stop, gLine( gA - 4.5, 0.3 ) );
  gGlow += uMagenta * stop * 0.9;
  gInlay = max( gInlay, stop );
}
if ( gKind == ${Surface.land} ) {
  // 건물 사이의 빈 땅: 8 m 판을 이은 도시의 바닥
  vec2 q = mod( vTile, 8.0 ) - 4.0;
  float seen = 1.0 - smoothstep( 0.2, 0.8, gPx );
  diffuseColor.rgb *= 1.0 + 0.35 * ( gHash( mod( floor( vTile / 8.0 ), 64.0 ) ) - 0.5 );
  diffuseColor.rgb *= 1.0 - 0.6 * max( gLine( q.x, 0.08 ), gLine( q.y, 0.08 ) ) * seen;
  vec2 cell = mod( floor( vTile / 8.0 ), 64.0 );
  float dot_ = 1.0 - smoothstep( 0.05, 0.05 + gPx, length( mod( vTile, 8.0 ) - 0.4 ) );
  gGlow += uTeal * dot_ * step( 0.6, gHash( cell + 11.0 ) ) * 0.5 * seen;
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
  float sweep = 0.35 + 0.65 * pow( max( 0.5 + 0.5 * sin( ( floor( gA ) - uTime * 5.0 ) * 0.5 ), 0.0 ), 3.0 );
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
  gGlow += mix( uTeal, uCyan, a ) * ( 0.12 + 0.6 * vein );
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
    vec2 along = mod( vec2( gA, gA + ${(POLE_GAP / 2).toFixed(1)} ), ${POLE_GAP.toFixed(1)} ) - ${(POLE_GAP / 2).toFixed(1)};
    vec2 off = vec2( vRoad.x - vRoad.w, vRoad.x + vRoad.w );
    vec2 pool = exp( - ( along * along + off * off ) / 42.0 );
    pool = mix( pool, vec2( 0.14 ), smoothstep( 2.0, 8.0, gPx ) );
    if ( gOne ) pool.y = 0.0;
    vec3 lamp = vec3( 0.62, 0.9, 1.0 ) * pool.x + vec3( 0.8, 0.88, 1.0 ) * pool.y;
    totalEmissiveRadiance += ( diffuseColor.rgb + 0.014 ) * lamp * uLamps * 2.2;
  }
  float far = 1.0 - 0.55 * smoothstep( 2.0, 10.0, gPx );
  totalEmissiveRadiance += gGlow * uLamps * far;
  // 멀리서 본 길: 큰길은 흐르는 청록의 강, 작은 길은 따뜻한 실핏줄
  float river = smoothstep( 0.5, 2.5, min( length( gDx ), length( gDy ) ) ); // 눈높이에서 비스듬히 본 길에는 켜지지 않는다
  if ( gHas( ${Mark.artery}.0 ) ) {
    float run = gWrap( vTile - uTime * vec2( 18.0, 11.0 ), 64.0 ); // 길 조각마다 끊기지 않게 땅 좌표로 흐른다
    totalEmissiveRadiance += ( uCyan * 0.11 + mix( uCyan, vec3( 1.0, 0.85, 0.6 ), 0.6 ) * 0.6 * pow( max( run, 0.0 ), 4.0 ) ) * river * uLamps;
  } else if ( gRoad && vRoad.w > 1.5 ) totalEmissiveRadiance += uAmber * 0.035 * river * uLamps;
}
if ( gKind == ${Surface.lamp} ) totalEmissiveRadiance += vec3( 0.7, 0.93, 1.0 ) * ( 0.3 + 1.1 * uLamps ) * uPower;
totalEmissiveRadiance += gGlow * 0.8 * ( 1.0 - uLamps ) * uPower; // 낮에도 켜져 있다
`;

// 거친 자리까지 하늘을 다 비추면 낮의 노면이 잿빛으로 뜬다. 고인 물만 거울로 남긴다
const REFLECT = /* glsl */ `
#include <lights_fragment_end>
if ( gHard ) {
  float l = dot( reflectedLight.indirectSpecular, vec3( 0.2126, 0.7152, 0.0722 ) );
  reflectedLight.indirectSpecular = mix( l * vec3( 0.14, 0.2, 0.24 ), reflectedLight.indirectSpecular, 0.5 * gPool );
  reflectedLight.indirectDiffuse *= mix( vec3( 0.6, 0.8, 0.95 ), vec3( 4.2, 4.6, 4.8 ) * ( 1.0 + 2.0 * uLamps ), uDay ); // 노을은 하늘빛이 약해 더 올린다
  reflectedLight.directDiffuse *= mix( vec3( 0.62, 0.8, 0.92 ), vec3( 1.6, 1.75, 1.85 ), uDay );
  reflectedLight.directSpecular *= mix( vec3( 0.2, 0.27, 0.32 ), vec3( 0.8 ), gPool ); // 따뜻한 해가 비스듬히 비치면 노면이 갈색으로 뜬다
}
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
    wanted: () => ctx.env.powerOn >= 1 && ctx.camera.position.y < FLOOR_ALTITUDE,
  });
  const uniforms = {
    uSurface: { value: SURFACES.map((k) => new THREE.Color(SURFACE_COLORS[k])) },
    uFill: { value: new THREE.Color() },
    uLamps: { value: 0 },
    uDay: { value: 0 },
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
    Object.assign(shader.uniforms, uniforms);
    bindMaterial('floor', floor.uniforms, shader.uniforms);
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
        gl_Position.z -= aMat.y * ( ${LAYER_BIAS.toExponential()} * gl_Position.w + ${LAYER_BIAS_NEAR.toExponential()} );`,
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
      uniforms.uDay.value = env.dayFactor;
      uniforms.uWetness.value = env.wetness;
      uniforms.uTime.value = elapsed % 1000;
    },
    dispose() {
      material.dispose();
      floor.dispose();
    },
  };
}
