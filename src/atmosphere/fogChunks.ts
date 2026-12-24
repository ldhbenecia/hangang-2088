// 머티리얼 컴파일 전에 설치해야 한다: three는 #include를 컴파일 시점에 푼다
import { glslFloat } from '../core/shaders/glsl';
import { ShaderChunk, ShaderLib, type IUniform } from 'three';
import { FAR_HAZE, FOG_UNIFORMS, HEIGHT_FOG, SUN_SCATTER_POWER } from '../core/shaders/emissiveFog';

const FOG_PARS_VERTEX = /* glsl */ `
#ifdef USE_FOG
  varying float vFogDepth;
  varying vec3 vFogWorld;
#endif
`;

const FOG_VERTEX = /* glsl */ `
#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  vFogWorld = ( vec4( mvPosition.xyz, 0.0 ) * viewMatrix ).xyz; // v * M은 전치 곱: 뷰 오프셋을 월드로
#endif
`;

const FOG_PARS_FRAGMENT = /* glsl */ `
#ifdef USE_FOG
  #define CITY_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  varying vec3 vFogWorld;
  uniform float fogDensity;
  uniform vec4 cityFogHeight;
  uniform vec4 cityFogSun;
  uniform vec3 cityFogSunColor;
  uniform vec4 cityFogFar;
  uniform vec3 cityFogFarSun;
  uniform vec3 cityFogFarAnti;

  // emissiveFog.ts의 heightFogFloorIntegral / heightFogThinIntegral과 같은 식, h = heightTop
  float cityFogFloor( float y, float h ) {
    float top = cityFogHeight.y;
    return ( 1.0 - top ) * ( y < h ? y * y / ( 2.0 * h ) : y - 0.5 * h );
  }
  float cityFogThin( float y, float h ) {
    float top = cityFogHeight.y;
    float c = max( ${glslFloat(HEIGHT_FOG.clearTop)}, h + 1.0 );
    if ( y < h ) return cityFogFloor( y, h );
    float atH = ( 1.0 - top ) * h * 0.5;
    if ( y < c ) {
      float t = y - h;
      return atH + ( 1.0 - top ) * t + top * t * t / ( 2.0 * ( c - h ) );
    }
    return atH + ( 1.0 - top ) * ( c - h ) + top * ( c - h ) * 0.5 + ( y - c );
  }

  float cityFogAmount( const in float densityScale ) {
    float fd = fogDensity * densityScale * vFogDepth;
    float fogF = 1.0 - exp( - fd * fd );
    if ( cityFogHeight.w > 0.5 ) {
      float fy = cameraPosition.y + vFogWorld.y;
      float fh = mix( 1.0, cityFogHeight.y, smoothstep( 0.0, cityFogHeight.x, fy ) );
      // 위에서 볼 때는 광선 평균 밀도를 써서 topdown이 보이게 한다
      float fH = cityFogHeight.x;
      float fLo = max( min( fy, cameraPosition.y ), 0.0 );
      float fHi = max( max( fy, cameraPosition.y ), 0.0 );
      if ( fHi - fLo > 1.0 ) {
        float fD = fHi - fLo;
        float fFloor = 1.0 - ( cityFogFloor( fHi, fH ) - cityFogFloor( fLo, fH ) ) / fD;
        float fClear = 1.0 - ( cityFogThin( fHi, fH ) - cityFogThin( fLo, fH ) ) / fD;
        // 가파른 광선만 맑은 상층을 쓴다
        float fSteep = abs( vFogWorld.y ) / max( length( vFogWorld ), 1e-3 );
        float fW = smoothstep( ${glslFloat(HEIGHT_FOG.clearSteep[0])}, ${glslFloat(HEIGHT_FOG.clearSteep[1])}, fSteep );
        fh = min( fh, mix( fFloor, fClear, fW ) );
      }
      // 멀리 위에서 보면 fy가 y = 0 근처에서 반올림 오차가 나서 그 아래에서 물 보정을 램프한다(공원 y -2, 물 -4)
      fh *= mix( 1.0, cityFogHeight.z, 1.0 - smoothstep( ${glslFloat(HEIGHT_FOG.waterRamp[1])}, ${glslFloat(HEIGHT_FOG.waterRamp[0])}, fy ) );
      fogF = min( fogF * fh, 1.0 );
    }
    return fogF;
  }

  vec3 cityFogTint() {
    vec3 fv = normalize( vFogWorld + vec3( 0.0, 1e-4, 0.0 ) );
    float fs = pow( max( dot( fv, cityFogSun.xyz ), 0.0 ), ${SUN_SCATTER_POWER.toFixed(1)} ) * cityFogSun.w;
    return mix( fogColor, cityFogSunColor, fs );
  }

  // fog_fragment는 톤맵과 인코딩 뒤에 돌아서 능선 발치 색도 캔버스 출력처럼 톤맵·인코딩한다
  vec3 cityFogFarColor() {
    float dl = length( vFogWorld.xz );
    float sl = length( cityFogSun.xz );
    float side = sl < 1e-4 || dl < 1e-4 ? 0.5
      : clamp( dot( vFogWorld.xz / dl, cityFogSun.xz / sl ) * 0.5 + 0.5, 0.0, 1.0 );
    vec3 haze = mix( cityFogFarAnti, cityFogFarSun, pow( max( side, 0.0 ), 2.2 ) );
    #ifdef TONE_MAPPING
      haze = toneMapping( haze );
    #endif
    return linearToOutputTexel( vec4( haze, 1.0 ) ).rgb;
  }

  vec3 cityFogFarHaze( vec3 color ) {
    float dl = length( vFogWorld.xz );
    float steep = abs( vFogWorld.y ) / max( length( vFogWorld ), 1e-3 );
    float t = smoothstep( cityFogFar.x, cityFogFar.y, dl ) * cityFogFar.z
      * ( 1.0 - smoothstep( ${glslFloat(FAR_HAZE.steep[0])}, ${glslFloat(FAR_HAZE.steep[1])}, steep ) );
    return t > 0.0 ? mix( color, cityFogFarColor(), t ) : color;
  }
#endif
`;

const FOG_FRAGMENT = /* glsl */ `
#ifdef USE_FOG
  gl_FragColor.rgb = cityFogFarHaze( mix( gl_FragColor.rgb, cityFogTint(), cityFogAmount( 1.0 ) ) );
#endif
`;

type FogChunkName = 'fog_pars_vertex' | 'fog_vertex' | 'fog_pars_fragment' | 'fog_fragment';

const REPLACEMENTS: Record<FogChunkName, string> = {
  fog_pars_vertex: FOG_PARS_VERTEX,
  fog_vertex: FOG_VERTEX,
  fog_pars_fragment: FOG_PARS_FRAGMENT,
  fog_fragment: FOG_FRAGMENT,
};

const UNIFORM_NAMES = Object.keys(FOG_UNIFORMS) as (keyof typeof FOG_UNIFORMS)[];

export function installFogChunks(): () => void {
  const original = {} as Record<FogChunkName, string>;
  for (const name of Object.keys(REPLACEMENTS) as FogChunkName[]) {
    original[name] = ShaderChunk[name];
    ShaderChunk[name] = REPLACEMENTS[name];
  }
  const patched: Record<string, IUniform>[] = [];
  for (const lib of Object.values(ShaderLib)) {
    if (!('fogDensity' in lib.uniforms)) continue;
    for (const u of UNIFORM_NAMES) lib.uniforms[u] = FOG_UNIFORMS[u];
    patched.push(lib.uniforms);
  }
  return () => {
    for (const name of Object.keys(original) as FogChunkName[]) ShaderChunk[name] = original[name];
    for (const uniforms of patched)
      for (const u of UNIFORM_NAMES) Reflect.deleteProperty(uniforms, u);
  };
}
