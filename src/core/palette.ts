// Color palette and exposure constants (ART_DIRECTION 3). Owned by lighting.
// Every module imports colors from here instead of hard-coding hex values.
// Colors are sRGB hex; feed them to three with `color.setHex(hex)` (ColorManagement converts),
// or `color.setRGB(r, g, b, SRGBColorSpace)` for the interpolated tuples from `paletteAt`.
import { wrap01 } from '../city/math';

/** sRGB color as 0..1 floats. */
export type RGB = readonly [number, number, number];

export interface PaletteKey {
  skyColor: number;
  /** Horizon on the sun side. */
  horizonColor: number;
  /** Horizon away from the sun (sunset: teal on the far side). */
  horizonAntiSun: number;
  /** City light dome near the horizon (0..12°) and its strength. */
  cityGlow: number;
  cityGlowIntensity: number;
  fogColor: number;
  /** Fog tint toward the sun (sunset scattering). */
  fogSunColor: number;
  /** FogExp2 density before rain. */
  fogDensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  /** Key directional light (moon at night, sun otherwise). */
  sunColor: number;
  sunIntensity: number;
  /** 1 = directional shadows on. Interpolated; lighting casts shadows when > 0.5. */
  shadows: number;
  /** Star visibility 0..1. */
  stars: number;
  toneMappingExposure: number;
  neonGain: number;
  /** City-wide lit window ratio (median); buildings scales per district (WINDOW_LIT). */
  windowLitRatio: number;
  envMapIntensity: number;
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
}

/** 3.1 Night (22:00–04:00). */
export const NIGHT: PaletteKey = {
  skyColor: 0x010407,
  horizonColor: 0x0a2a2c,
  horizonAntiSun: 0x0a2a2c,
  cityGlow: 0x14463f,
  cityGlowIntensity: 0.6,
  fogColor: 0x0b2f31,
  fogSunColor: 0x0b2f31,
  fogDensity: 0.00105,
  hemiSky: 0x0d2a2e,
  hemiGround: 0x0a0706,
  hemiIntensity: 0.35,
  sunColor: 0x8fb5c8,
  sunIntensity: 0.12,
  shadows: 0,
  stars: 1,
  toneMappingExposure: 1.0,
  neonGain: 1.0,
  windowLitRatio: 0.32,
  envMapIntensity: 0.6,
  bloomStrength: 0.7,
  bloomRadius: 0.42,
  bloomThreshold: 0.85,
};

/** 3.1 Sunset (18:15–19:10). */
export const SUNSET: PaletteKey = {
  skyColor: 0x1a2444,
  horizonColor: 0xff8a4a,
  horizonAntiSun: 0x2e5560,
  cityGlow: 0x4a3a40,
  cityGlowIntensity: 0.3,
  fogColor: 0x4b4650,
  fogSunColor: 0xff9a5c,
  fogDensity: 0.00085,
  hemiSky: 0x5a5070,
  hemiGround: 0x2a1a14,
  hemiIntensity: 0.6,
  sunColor: 0xff9a58,
  sunIntensity: 1.4,
  shadows: 1,
  stars: 0.2,
  toneMappingExposure: 0.92,
  neonGain: 0.7,
  windowLitRatio: 0.32,
  envMapIntensity: 0.8,
  bloomStrength: 0.45,
  bloomRadius: 0.4,
  bloomThreshold: 0.9,
};

/** 3.1 Day (10:00–15:00). */
export const DAY: PaletteKey = {
  skyColor: 0x6c8e96,
  horizonColor: 0xb7c6c1,
  horizonAntiSun: 0xb7c6c1,
  cityGlow: 0xb7c6c1,
  cityGlowIntensity: 0,
  fogColor: 0x9cb0aa,
  fogSunColor: 0x9cb0aa,
  fogDensity: 0.00055,
  hemiSky: 0xa9c4c6,
  hemiGround: 0x4a4238,
  hemiIntensity: 0.9,
  sunColor: 0xfff0d8,
  sunIntensity: 2.6,
  shadows: 1,
  stars: 0,
  toneMappingExposure: 0.78,
  neonGain: 0.3,
  windowLitRatio: 0.02,
  envMapIntensity: 1.0,
  bloomStrength: 0.15,
  bloomRadius: 0.3,
  bloomThreshold: 1.0,
};

/**
 * Dawn (06:00). Not tabulated in 3.1; a cooler, dimmer sunset: blue-grey sky, pale salmon
 * horizon, dawn window ratio ~0.11 (3.4 dawn row). Lighting may tune it.
 */
export const DAWN: PaletteKey = {
  skyColor: 0x14243a,
  horizonColor: 0xc98a6a,
  horizonAntiSun: 0x24474f,
  cityGlow: 0x2a3e40,
  cityGlowIntensity: 0.35,
  fogColor: 0x3a4a50,
  fogSunColor: 0xd8936a,
  fogDensity: 0.0009,
  hemiSky: 0x3e5262,
  hemiGround: 0x1a1612,
  hemiIntensity: 0.5,
  sunColor: 0xffb47a,
  sunIntensity: 0.9,
  shadows: 1,
  stars: 0.3,
  toneMappingExposure: 0.95,
  neonGain: 0.75,
  windowLitRatio: 0.11,
  envMapIntensity: 0.7,
  bloomStrength: 0.5,
  bloomRadius: 0.4,
  bloomThreshold: 0.9,
};

// 맑음(env.clear = 1): 같은 시각의 맑은 날. 안개가 옅고 해가 세며 하늘이 파랗다. 네온 배율은 그대로
const CLEAR_NIGHT: PaletteKey = {
  ...NIGHT,
  skyColor: 0x01050d,
  horizonColor: 0x0d2f3a,
  horizonAntiSun: 0x0d2f3a,
  cityGlow: 0x164a48,
  cityGlowIntensity: 0.3,
  fogColor: 0x072028,
  fogSunColor: 0x072028,
  fogDensity: 0.0005,
  hemiSky: 0x15344a,
  hemiIntensity: 0.42,
  sunColor: 0xa9c8e0,
  sunIntensity: 0.22,
};

const CLEAR_SUNSET: PaletteKey = {
  ...SUNSET,
  skyColor: 0x22386e,
  horizonColor: 0xff7a36,
  horizonAntiSun: 0x3a6e86,
  fogColor: 0x584e5c,
  fogSunColor: 0xff8a48,
  fogDensity: 0.00042,
  hemiSky: 0x6a6488,
  hemiIntensity: 0.75,
  sunColor: 0xffa060,
  sunIntensity: 2.2,
  stars: 0.3,
  toneMappingExposure: 0.98,
};

export const CLEAR_DAY: PaletteKey = {
  ...DAY,
  skyColor: 0x2a6cc8,
  horizonColor: 0xa9cbe4, // 2088년 연무는 지평선 띠에만
  horizonAntiSun: 0xa9cbe4,
  cityGlow: 0xa9cbe4,
  fogColor: 0xaec8de,
  fogSunColor: 0xe6dcc6,
  fogDensity: 0.00011,
  hemiSky: 0xabb9cd, // 하늘색 그대로면 그늘진 도로와 횡단보도가 남색으로 물든다. 휘도는 0x8fbcec와 같다
  hemiGround: 0xb0a796, // 햇빛 받은 콘크리트 바닥의 반사광. 환경맵 아랫면도 이 색이라 구름다리 아랫면이 검게 꺼지지 않는다
  hemiIntensity: 1.08,
  sunColor: 0xfff1de, // 노란 해는 밝은 바닥을 모래색으로 물들인다
  sunIntensity: 10, // 알베도가 밤 기준으로 어둡고 벽은 고도 62°의 해를 cos 0.47로만 받는다. 양지 벽은 그늘의 약 2.5배
  toneMappingExposure: 1.05,
  envMapIntensity: 1.2,
  bloomThreshold: 3.5, // 흰 차 지붕과 흰 컨테이너(선형 2~3)는 번지지 않고 해 반사만 번진다
};

const CLEAR_DAWN: PaletteKey = {
  ...DAWN,
  skyColor: 0x1a3058,
  horizonColor: 0xe08e62,
  horizonAntiSun: 0x2e5a6c,
  fogColor: 0x3e4c58,
  fogDensity: 0.00045,
  hemiSky: 0x4a6280,
  hemiIntensity: 0.65,
  sunIntensity: 1.4,
};

const CLEAR_OF: ReadonlyMap<PaletteKey, PaletteKey> = new Map([
  [NIGHT, CLEAR_NIGHT],
  [SUNSET, CLEAR_SUNSET],
  [DAY, CLEAR_DAY],
  [DAWN, CLEAR_DAWN],
]);

export const CLEAR_SKY_FILL_GAIN = 1.8; // 맑은 낮 그늘의 하늘 채움 배율(DAY_SKY_FILL에 곱한다). 낮추면 양지와 그늘 대비가 커진다
export const CLEAR_SKY_FILL_TINT = 0xb4c4d4; // 맑은 낮 그늘 채움 색. 천정색만 쓰면 빨강·초록이 거의 없어 그늘이 검은 남색이 된다

/**
 * Keyframes over timeOfDay (0 = midnight). Plateaus hold the 3.1 ranges; between keys
 * `paletteAt` blends with smoothstep. Sorted, first at 0 and last at 1 (same palette → seamless wrap).
 */
export const PALETTE_KEYS: readonly { t: number; key: PaletteKey }[] = [
  { t: 0, key: NIGHT },
  { t: 4 / 24, key: NIGHT }, // 04:00
  { t: 0.25, key: DAWN }, // 06:00
  { t: 10 / 24, key: DAY }, // 10:00
  { t: 15 / 24, key: DAY }, // 15:00
  { t: 0.76, key: SUNSET }, // 18:15
  { t: 0.8, key: SUNSET }, // 19:10
  { t: 22 / 24, key: NIGHT }, // 22:00
  { t: 1, key: NIGHT },
];

const COLOR_FIELDS = [
  'skyColor',
  'horizonColor',
  'horizonAntiSun',
  'cityGlow',
  'fogColor',
  'fogSunColor',
  'hemiSky',
  'hemiGround',
  'sunColor',
] as const satisfies readonly (keyof PaletteKey)[];

const NUMBER_FIELDS = [
  'cityGlowIntensity',
  'fogDensity',
  'hemiIntensity',
  'sunIntensity',
  'shadows',
  'stars',
  'toneMappingExposure',
  'neonGain',
  'windowLitRatio',
  'envMapIntensity',
  'bloomStrength',
  'bloomRadius',
  'bloomThreshold',
] as const satisfies readonly (keyof PaletteKey)[];

type ColorField = (typeof COLOR_FIELDS)[number];
type NumberField = (typeof NUMBER_FIELDS)[number];

/** Interpolated palette: colors as sRGB 0..1 tuples, numbers as numbers. */
export type PaletteSample = { [K in ColorField]: RGB } & { [K in NumberField]: number };

export function hexToRgb(hex: number): RGB {
  return [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
}

const smooth = (x: number): number => x * x * (3 - 2 * x);

// 시각이 속한 팔레트 키 구간 a→b와 그 안의 선형 위치 w(0..1). 0..1 밖은 감싼다.
export function paletteSegment(timeOfDay: number): { a: PaletteKey; b: PaletteKey; w: number } {
  const t = wrap01(timeOfDay);
  let i = 0;
  while (i < PALETTE_KEYS.length - 2 && t >= (PALETTE_KEYS[i + 1] as { t: number }).t) i++;
  const a = PALETTE_KEYS[i] as { t: number; key: PaletteKey };
  const b = PALETTE_KEYS[i + 1] as { t: number; key: PaletteKey };
  const w = b.t > a.t ? Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t))) : 0;
  return { a: a.key, b: b.key, w };
}

function blendKeys(
  a: PaletteKey,
  b: PaletteKey,
  w: number,
  out: Record<string, RGB | number>,
  k: number,
): void {
  for (const f of COLOR_FIELDS) {
    const ca = hexToRgb(a[f]);
    const cb = hexToRgb(b[f]);
    const c: RGB = [
      ca[0] + (cb[0] - ca[0]) * w,
      ca[1] + (cb[1] - ca[1]) * w,
      ca[2] + (cb[2] - ca[2]) * w,
    ];
    const prev = out[f] as RGB | undefined;
    out[f] = prev
      ? [
          prev[0] + (c[0] - prev[0]) * k,
          prev[1] + (c[1] - prev[1]) * k,
          prev[2] + (c[2] - prev[2]) * k,
        ]
      : c;
  }
  for (const f of NUMBER_FIELDS) {
    const v = a[f] + (b[f] - a[f]) * w;
    const prev = out[f] as number | undefined;
    out[f] = prev === undefined ? v : prev + (v - prev) * k;
  }
}

// 순수 조회(0..1 밖은 감싼다). clear는 0 흐림..1 맑음
export function paletteAt(timeOfDay: number, clear = 0): PaletteSample {
  const { a, b, w: lin } = paletteSegment(timeOfDay);
  const w = smooth(lin);
  const out = {} as Record<string, RGB | number>;
  blendKeys(a, b, w, out, 1);
  const c = Math.min(1, Math.max(0, clear));
  if (c > 0) blendKeys(CLEAR_OF.get(a) ?? a, CLEAR_OF.get(b) ?? b, w, out, c);
  return out as PaletteSample;
}

/** 3.2 Neon / emissive colors with their night HDR multiplier range [min, max]. */
export const NEON = {
  neonRed: { hex: 0xff2a3a, hdr: [5, 7] },
  neonOrange: { hex: 0xff7a1a, hdr: [4, 6] },
  neonAmber: { hex: 0xffb000, hdr: [3, 5] },
  neonCyan: { hex: 0x19f2e6, hdr: [4, 6] },
  neonTeal: { hex: 0x2bffb0, hdr: [3, 5] },
  neonMagenta: { hex: 0xff2fa8, hdr: [4, 6] },
  neonWhite: { hex: 0xe8fbff, hdr: [3, 4] },
  windowWarm: { hex: 0xffc98a, hdr: [0.7, 1.1] },
  windowAmber: { hex: 0xff9f55, hdr: [0.6, 0.9] },
  windowCool: { hex: 0xcfe6ff, hdr: [0.6, 0.9] },
  windowTV: { hex: 0x6fa8ff, hdr: [0.5, 0.8] },
} as const satisfies Record<string, { hex: number; hdr: readonly [number, number] }>;

export type NeonName = keyof typeof NEON;

/** Window color mix (share of lit windows). */
export const WINDOW_MIX = {
  windowWarm: 0.7,
  windowAmber: 0.15,
  windowCool: 0.12,
} as const;

/** Big screens never drop below this neonGain. */
export const SCREEN_MIN_GAIN = 0.6;

/**
 * 3.4 Lit window ratio ranges per district and time band, [min, max].
 * buildings derives its per-district factor from these, relative to `env.windowLitRatio`.
 */
export const WINDOW_LIT = {
  night: {
    core: [0.15, 0.25],
    midtown: [0.2, 0.3],
    sangga: [0.3, 0.4],
    apartment: [0.35, 0.5],
    hillside: [0.3, 0.45],
  },
} as const;

/** 2.4 Far ridge night colors. */
export const RIDGE_COLORS = {
  'ridge-near': 0x06191b,
  'ridge-mid': 0x0a2628,
  'ridge-far': 0x10353a,
} as const;

/**
 * Ground, river and embankment albedos for the terrain module (2.3, 2.4, 6.1 #4). Kept very dark
 * (principle 1): the ground is mostly seen between buildings and under fog.
 */
// 지도 밖 그린벨트(src/terrain/greenbelt.ts). 지면 반사율이라 도시 지면처럼 어둡게 둔다
export const GREENBELT_COLORS = {
  forest: 0x17351f, // 숲 지면(수관 아래 그늘)
  tree: 0x243a1e, // 활엽수
  conifer: 0x17382a, // 침엽수: 조금 더 어둡고 푸르게
  shrub: 0x2c4220, // 관목: 옅은 풀빛
  bark: 0x3a2f26,
  crop: 0x2a3a1c, // 논밭: 작물, 익은 곡식, 갈아엎은 흙
  ripe: 0x3d3b1f,
  soil: 0x292319,
  scrub: 0x1c2a1a, // 묵은 땅과 풀
  sprout: 0x34502a, // 모와 어린 잎
  leafy: 0x3f5a2c, // 밭 채소
  paddyWater: 0x18211f, // 물 댄 논과 저수지 바닥
  lane: 0x34332e, // 콘크리트 농로
  channel: 0x4a4b47, // 수로 옹벽
  path: 0x151915, // 필지 사이 둑과 농로
  lawn: 0x24432a, // 공원 잔디
  pylon: 0x5a6066,
} as const;

// 들판의 농가와 시설(src/terrain/farmMesh.ts)
export const FARM_COLORS = {
  film: 0x434b4c, // 비닐. 정오에 흰 띠로 뜨지 않게 어둡다
  filmSide: 0x3c4345,
  glaze: 0x2c3b3f, // 온실 유리
  rib: 0x4c5356, // 골조와 문틀
  wall: 0x5f594d,
  wallNew: 0x646763,
  roof: 0x232d34, // 청회색 기와
  door: 0x4a3a2c,
  yard: 0x3f392e, // 다진 흙마당
  jar: 0x3a261c, // 장독
  stone: 0x474741,
  glass: 0x2c3a40,
  shed: 0x3d4842,
  shedRoof: 0x27362f,
  metal: 0x565d60,
  panel: 0x12171d, // 태양광 판. 하늘빛을 받으면 푸르러져 회색에 가깝게 둔다
  leaf: 0x2a4a22,
  lamp: 0xd8d2b8,
  growPink: 0xc27aa8,
} as const;

export const TERRAIN_COLORS = {
  groundUrban: 0x1d1c14, // 도로도 건물도 없는 맨땅: 다진 흙과 마른 풀. 아스팔트(0x16181a)와 색조로 구별되고 밤 휘도는 비슷하다
  groundCement: 0x22211d, // 맨땅 사이의 시멘트 바닥. 보도 판석보다 어둡게
  groundWeed: 0x1a2015,
  /** 별계단동 slopes: dark soil with scrub. */
  groundHill: 0x111a17,
  /** Wooded patches on the slopes and everything past the map edge. */
  groundWood: 0x0d1a14,
  /** Mountain forest canopy: deep green by day, a near-black mass under the night light. */
  groundForest: 0x16301f,
  /** Bare rock on steep mountain crests and cliffs. */
  groundRock: 0x1e2121,
  /** 둔치 park lawns. */
  park: 0x18301f,
  lakePark: 0x132315, // 석촌호수 둘레 잔디: 건물 재질로 그려 같은 알베도면 지면 셰이더 녹지보다 밝게 튄다
  /** Concrete embankment revetment. */
  embankment: 0x2a2c2c,
  /** Stone toe of the park where it meets the water. */
  parkEdge: 0x1f2224,
  /** River water albedo; reflections (environment map, moon) do the rest. */
  water: 0x050708,
} as const;

/**
 * Night fill (linear HDR, far below the bloom threshold): a teal floor for surfaces whose albedo
 * times the night light rounds to pure black. lighting turns it into env.fillColor (weighted by
 * env.fillFactor, sky-tinted at dusk); modules read that, not this constant.
 */
export const NIGHT_FILL_AMBIENT = [0.003, 0.005, 0.005] as const;

export const NIGHT_SKY_FILL = 0.035; // 해가 낮을 때 env.skyFill의 가장 밝은 채널. 알베도를 곱해 어두운 땅·숲·벽의 결을 남긴다

export const DUSK_FILL = 0.6; // 노을에 땅과 지붕이 받는 하늘빛(env.surfaceFill)의 가장 밝은 채널. 알베도에 곱한다
export const DUSK_FILL_TINT = 0xe6bfa8; // 주황 지평선과 남색 천정이 섞인 빛. 지평선색 그대로면 숲의 초록이 갈색이 된다

/**
 * Day sky fill strength: the brightest channel of env.skyFill at full day. Consumers multiply it
 * by albedo, so very dark facades in shade read instead of going black next to sunlit ones.
 */
export const DAY_SKY_FILL = 0.35;

/**
 * Far point emitters (lamp heads, bridge lights): full strength within `near` m; from there to
 * `far` their luminance is pulled down to `peak`, just under the lowest bloom threshold (0.85,
 * night), so a far lamp stays a small dot instead of a blurred blob. Dimmer emitters keep theirs.
 */
export const FAR_EMISSIVE = { near: 300, far: 1200, peak: 0.8 } as const;

/** Ground car paints with their weights: mostly white, silver, grey and black, a few accents. */
export const CAR_PAINT: readonly (readonly [color: number, weight: number])[] = [
  [0xc8cac7, 26], // 흰 도색: 맑은 정오에 블룸 문턱을 넘지 않게 낮춘다
  [0xa7abb0, 20],
  [0x5b5f64, 16],
  [0x141618, 20],
  [0x24324a, 6],
  [0x7a1a1c, 5],
  [0xe2862a, 7],
];

/** Flying car and train bodies, the blue-gray glass of car and flyer cabins, and its faint night cabin light. */
export const VEHICLE_SHELL = {
  flyer: 0x3a3f45,
  train: 0xc4c8cc,
  glass: 0x26363f,
  cabin: 0x9fd8e0,
  trainCabin: 0xffd9a6, // 열차 실내등. 청록인 대교 조명과 구별되는 따뜻한 빛
  patrol: 0x1e2c48, // 순찰차 남색 도색
  sweeper: 0xd29a1e, // 청소차 호박색 도색
  patrolBlue: 0x2a62ff, // 순찰차 경광등 파랑(빨강은 NEON.neonRed)
} as const;

/** Aviation obstruction lights on the far ridges (2.4): neonRed at this HDR multiplier. */
export const RIDGE_BEACON_HDR = 4;

/** Fixed material / prop colors named in ART_DIRECTION (4, 6, 7). */
export const MATERIAL = {
  /** Facade albedo range (4.3 #6). */
  facadeDark: 0x15191c,
  facadeLight: 0x2c3034,
  bracing: 0x1a1e22,
  retainingWall: 0x2a2c2c,
  deckUnderside: 0x050708,
  dongNumber: 0xd8dde0,
  streetLightCore: 0xffd9a0,
  streetLightSodium: 0xffb050,
  headlight: 0xfff4e0,
  taillight: 0xff2030,
  cloudLow: 0x163a38,
  cloudLowLit: 0x2a3a36,
  searchlightWhite: 0xe8fbff,
  searchlightCyan: 0x19f2e6,
  // Infra (highways, bridges): dark, slightly teal-cool so they sink into the night fog (3.5).
  /** Road / deck surface, dry. Wet look comes from roughness, not color. */
  asphalt: 0x101416,
  /** Pillars, parapets, sound walls, deck edges. */
  concrete: 0x3a4142,
  /** Lane markings: dimmed off-white, never emissive. */
  laneWhite: 0xb9c4c2,
  /** Center line / ramp gore: muted amber. */
  laneYellow: 0xb08a3a,
  /** Arch ribs, truss members, hangers. */
  archSteel: 0x2a3538,
} as const;
