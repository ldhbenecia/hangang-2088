import {
  ACESFilmicToneMapping,
  AgXToneMapping,
  CineonToneMapping,
  CustomToneMapping,
  LinearToneMapping,
  NeutralToneMapping,
  ReinhardToneMapping,
  type ToneMapping,
} from 'three';
import { TIME_WRAP } from './time';
import { HASH12_GLSL } from '../core/shaders/glsl';
import { HDR_SAFE_GLSL } from './hdrGuard';

export const FINAL_VERTEX = /* glsl */ `
precision highp float;
attribute vec3 position;
attribute vec2 uv;
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4( position.xy, 0.0, 1.0 );
}
`;

export const FINAL_FRAGMENT = /* glsl */ `
precision highp float;
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform float uBloomOn;
uniform float uTime;
uniform float uAberration;
uniform float uVignette;
uniform float uGrain;
uniform float uAspect;
uniform float uDrops;
uniform float uNanView;
#include <tonemapping_pars_fragment>
#include <colorspace_pars_fragment>
varying vec2 vUv;
${HASH12_GLSL}
${HDR_SAFE_GLSL}

// 셀당 물방울 하나, 셀 밖으로 안 나간다(이웃 조회 없음). 격자 두 개로 줄 맞춤을 피한다
vec2 lensDropCell( vec2 uv, float scale, vec2 shift, float salt ) {
  vec2 p = uv * vec2( uAspect, 1.0 ) * scale + shift;
  vec2 id = floor( p ) + salt;
  vec2 f = fract( p );
  float h = hash12( id );
  // 래핑 주기당 정수 수명, 수명 번호는 mod로 돌려 래핑 때 같은 물방울로 이어진다
  float lives = floor( ${TIME_WRAP.lens.toFixed(1)} / ( 6.0 + 8.0 * h ) + 0.5 );
  float period = ${TIME_WRAP.lens.toFixed(1)} / lives;
  float cycle = uTime / period + hash12( id + 7.1 );
  float life = fract( cycle );
  float n = mod( floor( cycle ), lives );
  if ( hash12( id + n * 13.7 ) < 1.0 - 0.45 * uDrops ) return vec2( 0.0 );
  float r0 = 0.035 + 0.06 * hash12( id + 9.4 + n );
  // 흘러내릴 자리를 두려고 위쪽 절반에서 시작
  vec2 center = vec2(
    0.05 + r0 + ( 0.9 - 2.0 * r0 ) * hash12( id + 3.3 + n ),
    0.45 + ( 0.5 - r0 ) * hash12( id + 5.9 + n )
  );
  float run = max( 0.0, life - 0.55 ) / 0.45;
  center.y -= run * run * 1.6;
  center.x += sin( run * 9.0 + h * 6.3 ) * 0.03 * run;
  float r = r0 * smoothstep( 0.0, 0.2, life ) * ( 1.0 - 0.45 * run );
  vec2 d = f - center;
  d.x /= 1.0 - 0.25 * run;
  d.y /= 1.0 + 1.2 * run;
  vec2 t = f - center;
  float trail = run * ( 1.0 - smoothstep( 0.0, r * 0.35 + 1e-3, abs( t.x ) ) )
    * smoothstep( 0.0, r * 0.5 + 1e-3, t.y ) * ( 1.0 - smoothstep( 0.0, run * 1.4 + 1e-3, t.y ) )
    * ( 1.0 - smoothstep( 0.8, 1.0, f.y ) );
  float ang = atan( d.y, d.x + 1e-5 );
  float edge = r * ( 0.85 + 0.1 * sin( ang * 2.0 + h * 40.0 ) + 0.05 * sin( ang * 5.0 + n ) );
  float q = clamp( dot( d, d ) / max( edge * edge, 1e-6 ), 0.0, 1.0 );
  // 테두리에서 굴절 0: 정지 화면에 원 경계가 안 보인다
  vec2 bend = -d / max( r, 1e-3 ) * ( 1.0 - q ) * ( 1.0 - q ) * 0.013;
  bend.x -= t.x / ( r * 0.35 + 1e-3 ) * trail * 0.004;
  // 늘어난 아래 끝이 셀 경계에 닿기 전에 사라진다
  return bend * smoothstep( 0.05, 0.2, center.y - r * ( 1.0 + 1.2 * run ) );
}

vec2 lensDrops( vec2 uv ) {
  return lensDropCell( uv, 4.3, vec2( 0.0 ), 0.0 ) + lensDropCell( uv, 6.7, vec2( 0.37, 0.61 ), 41.0 );
}

void main() {
  vec2 uv = vUv;
  if ( uNanView > 0.5 ) {
    bool badScene = nonFinite( texture2D( tScene, vUv ).rgb );
    bool badBloom = uBloomOn > 0.5 && nonFinite( texture2D( tBloom, vUv ).rgb );
    if ( badScene || badBloom ) {
      gl_FragColor = badScene ? vec4( 1.0, 0.0, 1.0, 1.0 ) : vec4( 0.0, 1.0, 1.0, 1.0 );
      return;
    }
  }
  if ( uDrops > 0.001 ) uv += lensDrops( uv );

  vec2 c = uv - 0.5;
  vec2 off = c * uAberration * ( 0.4 + 3.0 * dot( c, c ) );
  vec3 col = vec3(
    finiteHdr( texture2D( tScene, uv + off ).rgb ).r,
    finiteHdr( texture2D( tScene, uv ).rgb ).g,
    finiteHdr( texture2D( tScene, uv - off ).rgb ).b
  );
  col += finiteHdr( texture2D( tBloom, uv ).rgb ) * uBloomOn;

  vec4 outColor = vec4( col, 1.0 );
  #ifdef LINEAR_TONE_MAPPING
    outColor.rgb = LinearToneMapping( outColor.rgb );
  #elif defined( REINHARD_TONE_MAPPING )
    outColor.rgb = ReinhardToneMapping( outColor.rgb );
  #elif defined( CINEON_TONE_MAPPING )
    outColor.rgb = CineonToneMapping( outColor.rgb );
  #elif defined( ACES_FILMIC_TONE_MAPPING )
    outColor.rgb = ACESFilmicToneMapping( outColor.rgb );
  #elif defined( AGX_TONE_MAPPING )
    outColor.rgb = AgXToneMapping( outColor.rgb );
  #elif defined( NEUTRAL_TONE_MAPPING )
    outColor.rgb = NeutralToneMapping( outColor.rgb );
  #elif defined( CUSTOM_TONE_MAPPING )
    outColor.rgb = CustomToneMapping( outColor.rgb );
  #endif

  vec2 vc = ( vUv - 0.5 ) * vec2( uAspect, 1.0 );
  outColor.rgb *= 1.0 - uVignette * smoothstep( 0.3, 1.05, length( vc ) );

  #ifdef SRGB_TRANSFER
    outColor = sRGBTransferOETF( outColor );
  #endif

  // 1e4 s 래핑 근처에선 uTime * 7.31 해상도가 1/128이라 따로 짧게 감는다
  float g = hash12( gl_FragCoord.xy + fract( mod( uTime, 100.0 ) * 7.31 ) * 517.0 ) - 0.5;
  float lum = dot( outColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
  outColor.rgb += g * uGrain * smoothstep( 0.0, 0.12, lum );
  gl_FragColor = outColor;
}
`;

export function toneMappingDefine(t: ToneMapping): string | null {
  switch (t) {
    case LinearToneMapping:
      return 'LINEAR_TONE_MAPPING';
    case ReinhardToneMapping:
      return 'REINHARD_TONE_MAPPING';
    case CineonToneMapping:
      return 'CINEON_TONE_MAPPING';
    case ACESFilmicToneMapping:
      return 'ACES_FILMIC_TONE_MAPPING';
    case AgXToneMapping:
      return 'AGX_TONE_MAPPING';
    case NeutralToneMapping:
      return 'NEUTRAL_TONE_MAPPING';
    case CustomToneMapping:
      return 'CUSTOM_TONE_MAPPING';
    default:
      return null;
  }
}
