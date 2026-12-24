import { DEG, smoothstep, wrap01 } from '../city/math';
import {
  CLEAR_DAY,
  DAWN,
  DAY,
  NIGHT,
  SUNSET,
  paletteSegment,
  type PaletteKey,
} from '../core/palette';

interface Vec3Out {
  x: number;
  y: number;
  z: number;
}

// 일몰 19:19: 팔레트 일몰 구간(18:15–19:10) 동안 해가 0–15° 위에 머문다
export const SUN_PATH = {
  sunrise: 0.255,
  sunset: 0.805,
  maxElevation: 62 * DEG,
  nightDepth: 50 * DEG,
  overshoot: 25 * DEG,
} as const;

const MOON_PATH = {
  rise: 0.79,
  span: 0.46,
  maxElevation: 28 * DEG, // 히어로 카메라에서 능선 위로 보이게 일부러 낮게
  riseAngle: -20 * DEG, // atan2(z, x). 북쪽이 -Z라 음수 각이 북쪽
  setAngle: -160 * DEG,
} as const;

function fromAngles(elevation: number, angle: number, out: Vec3Out): Vec3Out {
  const c = Math.cos(elevation);
  out.x = c * Math.cos(angle);
  out.y = Math.sin(elevation);
  out.z = c * Math.sin(angle);
  return out;
}

export function sunDirectionAt(timeOfDay: number, out: Vec3Out = { x: 0, y: 0, z: 0 }): Vec3Out {
  const t = wrap01(timeOfDay);
  const { sunrise, sunset, maxElevation, nightDepth, overshoot } = SUN_PATH;
  const dayLen = sunset - sunrise;
  if (t >= sunrise && t <= sunset) {
    const p = (t - sunrise) / dayLen;
    const angle = -overshoot + (Math.PI + 2 * overshoot) * p;
    return fromAngles(maxElevation * Math.sin(Math.PI * p), angle, out);
  }
  const q = wrap01(t - sunset) / (1 - dayLen);
  const angle = Math.PI + overshoot + (Math.PI - 2 * overshoot) * q;
  return fromAngles(-nightDepth * Math.sin(Math.PI * q), angle, out);
}

export function moonDirectionAt(timeOfDay: number, out: Vec3Out = { x: 0, y: 0, z: 0 }): Vec3Out {
  const { rise, span, maxElevation, riseAngle, setAngle } = MOON_PATH;
  const q = wrap01(timeOfDay - rise);
  if (q <= span) {
    const p = q / span;
    return fromAngles(
      maxElevation * Math.sin(Math.PI * p),
      riseAngle + (setAngle - riseAngle) * p,
      out,
    );
  }
  const p = (q - span) / (1 - span);
  const angle = setAngle + (riseAngle + 2 * Math.PI - setAngle) * p;
  return fromAngles(-maxElevation * Math.sin(Math.PI * p), angle, out);
}

export function dayFactorAt(sunElevation: number): number {
  return smoothstep(-0.1, 0.15, sunElevation);
}

// 투광 조명 점등(env.lampsOn). 해가 0.4 아래로 내려가는 노을부터 켜져 밤까지 간다
export function lampsOnAt(sunElevation: number): number {
  return 1 - smoothstep(0.15, 0.4, sunElevation);
}

// 해가 높을 때만 켜는 낮 하늘 채움(env.skyFill). 낮은 해의 역광 벽은 어둡게 둔다
export function skyFillAt(
  sunElevation: number,
  sky: readonly [number, number, number],
  strength: number,
  out: [number, number, number] = [0, 0, 0],
): [number, number, number] {
  const k =
    (smoothstep(0.4, 0.65, sunElevation) * strength) / Math.max(sky[0], sky[1], sky[2], 1e-6);
  for (let i = 0; i < 3; i++) out[i] = (sky[i] ?? 0) * k;
  return out;
}

// 노을 하늘빛의 세기(env.surfaceFill). skyFillAt이 물러나는 만큼 이어받고 해가 지면 0이라 밤 화면은 그대로다
export function duskFillAt(sunElevation: number): number {
  return smoothstep(-0.1, 0.1, sunElevation) * (1 - smoothstep(0.4, 0.65, sunElevation));
}

// 하늘 채움 색조: 흐리면 천정색, 맑을수록 clearTint. 둘 다 가장 밝은 채널을 1로 맞춰 섞는다
export function blendFillTint(
  zenith: readonly [number, number, number],
  clearTint: readonly [number, number, number],
  clear: number,
  out: [number, number, number] = [0, 0, 0],
): [number, number, number] {
  const c = Math.min(1, Math.max(0, clear));
  const zMax = Math.max(zenith[0], zenith[1], zenith[2], 1e-6);
  const tMax = Math.max(clearTint[0], clearTint[1], clearTint[2], 1e-6);
  for (let i = 0; i < 3; i++) {
    const z = (zenith[i] ?? 0) / zMax;
    out[i] = z + ((clearTint[i] ?? 0) / tMax - z) * c;
  }
  return out;
}

// 밤·노을 채움 배율. 하늘이 화면에서 빠질 만큼 내려다보면 눈이 어둠에 익듯 키운다. 전경 구도(-0.45 안팎)는 1로 둔다
export function lookDownGain(lookY: number, dayFactor: number): number {
  return 1 + (1 + 4 * dayFactor) * smoothstep(0.55, 0.95, -lookY); // 노을 채움은 남색이라 같은 세기로는 안 읽힌다
}

// 밤 곡선을 0.2 늦춘 것: 낮은 해의 역광도 채우고, nightFactor 아래로 내려가지 않는다(테스트가 확인)
export function fillFactorAt(sunElevation: number): number {
  return 1 - smoothstep(0.1, 0.35, sunElevation);
}

// 그림자 채움 선형 RGB: 밤 청록 바닥에서, 낮은 해 몫만큼 하늘 색조로 기운다(황혼이 청록으로 뜨지 않게)
export function fillColorAt(
  sunElevation: number,
  sky: readonly [number, number, number],
  floor: readonly [number, number, number],
  out: [number, number, number] = [0, 0, 0],
): [number, number, number] {
  const fill = fillFactorAt(sunElevation);
  const night = 1 - dayFactorAt(sunElevation);
  const dusk = fill > 1e-4 ? Math.min(1, Math.max(0, 1 - night / fill)) : 0;
  const peak = Math.max(floor[0], floor[1], floor[2]);
  const skyPeak = Math.max(sky[0], sky[1], sky[2], 1e-6);
  for (let i = 0; i < 3; i++) {
    const tint = ((sky[i] ?? 0) / skyPeak) * peak;
    out[i] = ((floor[i] ?? 0) + (tint - (floor[i] ?? 0)) * dusk) * fill;
  }
  return out;
}

// 교대 지점에서 두 가중치가 모두 0이라 해·달을 바꿔도 튀지 않는다
export function keyLightAt(
  sunElevation: number,
  moonElevation: number,
): { body: 'sun' | 'moon'; weight: number } {
  if (sunElevation > -0.02) return { body: 'sun', weight: smoothstep(-0.02, 0.06, sunElevation) };
  return {
    body: 'moon',
    weight: smoothstep(0.02, 0.1, -sunElevation) * smoothstep(0, 0.12, moonElevation),
  };
}

// 잠금 중엔 진행 금지: ?time= 스크린샷과 e2e가 의존한다
export function advanceTime(
  timeOfDay: number,
  dt: number,
  dayLengthSeconds: number,
  locked: boolean,
): number {
  if (locked || dayLengthSeconds <= 0 || dt <= 0) return timeOfDay;
  return wrap01(timeOfDay + dt / dayLengthSeconds);
}

export type EnvKey = 'night' | 'dawn' | 'day' | 'sunset' | 'clearDay';

export const ENV_KEY_PALETTE: Readonly<Record<EnvKey, PaletteKey>> = {
  night: NIGHT,
  dawn: DAWN,
  day: DAY,
  sunset: SUNSET,
  clearDay: CLEAR_DAY, // 맑은 낮: 유리와 강이 파란 하늘을 비춘다
};

const KEY_NAMES = new Map(
  Object.entries(ENV_KEY_PALETTE).map(([env, pal]) => [pal, env as EnvKey] as const),
);

// paletteAt의 smoothstep 가중치가 0.5를 넘는 지점에서 바뀐다
export function envKeyAt(timeOfDay: number, clear = 0): EnvKey {
  const { a, b, w } = paletteSegment(timeOfDay);
  const key = KEY_NAMES.get(w < 0.5 ? a : b) ?? 'night';
  return key === 'day' && clear > 0.5 ? 'clearDay' : key;
}
