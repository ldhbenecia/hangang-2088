// onBeforeCompile에서 applyEmissiveFog(shader)를 부른다. ShaderMaterial은 <fog_fragment> 자리에 EMISSIVE_FOG_FRAGMENT를
// 넣고 UniformsLib.fog 옆에 FOG_UNIFORMS를 펼친다(없으면 기본 FogExp2로 떨어진다)
import { glslFloat } from './glsl';
import { FAR_EMISSIVE } from '../palette';

export const EMISSIVE_FOG_DENSITY_SCALE = 0.55;
export const EMISSIVE_FOG_GLOW = 0.25;

export const HEIGHT_FOG = {
  heightTop: 260,
  top: 0.35,
  // m, 가파른 시선에서 공기가 맑아지는 높이. heightTop부터 여기까지 밀도가 top에서 0으로 옅어져 내려다볼 때 뿌옇지 않다.
  // 수평에 가까운 시선은 top을 지켜 먼 탑 꼭대기의 공기 원근이 남는다
  clearTop: 1040,
  clearSteep: [0.6, 0.95], // 시선 기울기(|Δy| / 거리), 이 구간에서 맑은 공기가 섞여 든다
  water: 1.25,
  waterRamp: [-0.5, -2], // m, 물안개가 짙어지는 높이. y = 0 지면은 걸리지 않는다
} as const;

const ramp = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// 옅어짐(1 − 밀도 배율) (1 − top)·min(y / heightTop, 1)을 0부터 y까지 적분한 값
export function heightFogFloorIntegral(y: number): number {
  const { heightTop: H, top } = HEIGHT_FOG;
  if (y <= 0) return 0;
  return (1 - top) * (y < H ? (y * y) / (2 * H) : y - H / 2);
}

// 맑은 공기 쪽 적분: heightTop까지는 위와 같고, clearTop에서 1이 되도록 선형으로 는다. 셰이더의 cityFogThin과 같은 식
export function heightFogThinIntegral(y: number): number {
  const { heightTop: H, top } = HEIGHT_FOG;
  const C = Math.max(HEIGHT_FOG.clearTop, H + 1);
  if (y < H) return heightFogFloorIntegral(y);
  const atH = ((1 - top) * H) / 2;
  if (y < C) {
    const t = y - H;
    return atH + (1 - top) * t + (top * t * t) / (2 * (C - H));
  }
  return atH + (1 - top) * (C - H) + (top * (C - H)) / 2 + (y - C);
}

export function clearAirWeight(steep: number): number {
  return ramp(HEIGHT_FOG.clearSteep[0], HEIGHT_FOG.clearSteep[1], steep);
}

export function waterFogBoost(y: number): number {
  return 1 + (HEIGHT_FOG.water - 1) * ramp(HEIGHT_FOG.waterRamp[0], HEIGHT_FOG.waterRamp[1], y);
}

export const SUN_SCATTER_POWER = 8;

// 낮의 먼 안개: 수평 거리 start(m)부터 가까운 능선 발치 색으로 옅어져 end에서 다 섞인다. 도시가 원반 끝에서 끊겨 보이지 않게
export const FAR_HAZE = {
  start: 1500,
  end: 5200,
  steep: [0.3, 0.55], // 시선 기울기, 이 구간에서 사라져 내려다보는 화면은 맑다
} as const;

// cityFogFarHaze의 CPU 식
export function farHazeAmount(dist: number, strength: number, steep = 0): number {
  return (
    ramp(FAR_HAZE.start, FAR_HAZE.end, dist) *
    strength *
    (1 - ramp(FAR_HAZE.steep[0], FAR_HAZE.steep[1], steep))
  );
}

// atmosphere가 제자리에서 고치는 공용 배열. UniformsUtils.clone이 타입 배열은 참조로 두므로 모든 재질이 같은 값을 본다.
// 모두 0이면 기본 FogExp2다
export const FOG_UNIFORMS = {
  // heightTop, top, water, 켜짐(0 또는 1)
  cityFogHeight: {
    value: new Float32Array([HEIGHT_FOG.heightTop, HEIGHT_FOG.top, HEIGHT_FOG.water, 1]),
  },
  cityFogSun: { value: new Float32Array([0, 1, 0, 0]) },
  cityFogSunColor: { value: new Float32Array([0, 0, 0]) },
  // start, end(m), 세기(0 = 끔), 안 씀. 아래 두 색(가까운 능선 발치의 해 쪽과 반대쪽, 선형)과 함께 terrain이 쓴다
  cityFogFar: { value: new Float32Array([FAR_HAZE.start, FAR_HAZE.end, 0, 0]) },
  cityFogFarSun: { value: new Float32Array([0, 0, 0]) },
  cityFogFarAnti: { value: new Float32Array([0, 0, 0]) },
};

export const EMISSIVE_FOG_FRAGMENT = /* glsl */ `
#ifdef USE_FOG
  #ifdef CITY_FOG
    float fogE = cityFogAmount( ${glslFloat(EMISSIVE_FOG_DENSITY_SCALE)} );
    vec3 glowFog = cityFogTint() + gl_FragColor.rgb * ${glslFloat(EMISSIVE_FOG_GLOW)};
    gl_FragColor.rgb = cityFogFarHaze( mix( gl_FragColor.rgb, glowFog, fogE ) );
  #else
    #ifdef FOG_EXP2
      float fogD = fogDensity * ${glslFloat(EMISSIVE_FOG_DENSITY_SCALE)} * vFogDepth;
      float fogE = 1.0 - exp( - fogD * fogD );
    #else
      float fogE = smoothstep( fogNear, fogFar, vFogDepth ) * ${glslFloat(EMISSIVE_FOG_DENSITY_SCALE)};
    #endif
    vec3 glowFog = fogColor + gl_FragColor.rgb * ${glslFloat(EMISSIVE_FOG_GLOW)};
    gl_FragColor.rgb = mix( gl_FragColor.rgb, glowFog, fogE );
  #endif
#endif
`;

export interface ShaderSource {
  fragmentShader: string;
}

export function applyEmissiveFog(shader: ShaderSource): boolean {
  const chunk = '#include <fog_fragment>';
  if (!shader.fragmentShader.includes(chunk)) return false;
  shader.fragmentShader = shader.fragmentShader.replace(chunk, EMISSIVE_FOG_FRAGMENT);
  return true;
}

export function heightFogEnabled(): boolean {
  return (FOG_UNIFORMS.cityFogHeight.value[3] ?? 0) >= 0.5;
}

// 셰이더 높이 안개의 CPU 식. distance는 카메라에서 점까지(m), 기본값은 수직 시선으로 본다
export function heightFogScale(
  worldY: number,
  cameraY = worldY,
  enabled = true,
  distance = Math.abs(worldY - cameraY),
): number {
  if (!enabled) return 1;
  const H = HEIGHT_FOG.heightTop;
  const t = Math.min(1, Math.max(0, worldY / H));
  const s = t * t * (3 - 2 * t);
  let k = 1 + (HEIGHT_FOG.top - 1) * s;
  const lo = Math.max(Math.min(worldY, cameraY), 0);
  const hi = Math.max(Math.max(worldY, cameraY), 0);
  if (hi - lo > 1) {
    const d = hi - lo;
    const floor = 1 - (heightFogFloorIntegral(hi) - heightFogFloorIntegral(lo)) / d;
    const clear = 1 - (heightFogThinIntegral(hi) - heightFogThinIntegral(lo)) / d;
    const w = clearAirWeight(Math.abs(worldY - cameraY) / Math.max(distance, 1e-3));
    k = Math.min(k, floor + (clear - floor) * w);
  }
  return k * waterFogBoost(worldY);
}

export function fogFactor(
  fogDensity: number,
  depth: number,
  worldY = 0,
  cameraY = worldY,
  heightFog = true,
): number {
  const x = fogDensity * depth;
  return Math.min(1, (1 - Math.exp(-x * x)) * heightFogScale(worldY, cameraY, heightFog, depth));
}

export function emissiveFogFactor(
  fogDensity: number,
  depth: number,
  worldY = 0,
  cameraY = worldY,
  heightFog = true,
): number {
  return fogFactor(fogDensity * EMISSIVE_FOG_DENSITY_SCALE, depth, worldY, cameraY, heightFog);
}

// 등 머리 같은 점광원 메시용. 후광과 차량 스프라이트에는 쓰지 않는다(glow.ts가 따로 줄여, 겹치면 먼 도시가 어두워진다).
// 모든 배율(neonGain, powerOn, 세기)을 곱한 뒤, 안개 앞에서 부른다: 나중에 곱하면 블룸 문턱을 다시 넘는다.
// dist는 카메라 거리(m)이고 vFogDepth로도 된다
export const FAR_EMISSIVE_GLSL = /* glsl */ `
vec3 farEmissive( vec3 color, float dist ) {
  float t = smoothstep( ${glslFloat(FAR_EMISSIVE.near, 3)}, ${glslFloat(FAR_EMISSIVE.far, 3)}, dist );
  float lum = dot( color, vec3( 0.2126, 0.7152, 0.0722 ) );
  return color * mix( 1.0, min( 1.0, ${glslFloat(FAR_EMISSIVE.peak, 3)} / max( lum, 1e-4 ) ), t );
}
`;

// farEmissive()가 색에 곱하는 배율의 CPU 식
export function farEmissiveScale(luminance: number, dist: number): number {
  const { near, far, peak } = FAR_EMISSIVE;
  const x = Math.min(1, Math.max(0, (dist - near) / (far - near)));
  const t = x * x * (3 - 2 * x);
  return 1 + (Math.min(1, peak / Math.max(luminance, 1e-4)) - 1) * t;
}
