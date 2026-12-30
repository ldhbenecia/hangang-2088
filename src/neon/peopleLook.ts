import type { DistrictKind } from '../city/types';
import { MATERIAL, NEON } from '../core/palette';
import { mixHex } from '../core/color';

export const ACCENTS = [
  NEON.neonCyan.hex,
  NEON.neonMagenta.hex,
  NEON.neonAmber.hex,
  NEON.neonRed.hex,
  NEON.neonTeal.hex,
  NEON.neonWhite.hex,
  mixHex(NEON.neonMagenta.hex, NEON.windowTV.hex, 0.5), // 보라
] as const;

// peopleBodies.ts OUTFITS의 순서
export const OUTFIT_NAMES = [
  'longcoat',
  'hoodie',
  'raincoat',
  'poncho',
  'hanbok',
  'durumagi',
  'worker',
  'courier',
  'clubber',
  'punk',
  'trench',
  'suit',
  'vendor',
  'bladerunner',
  'techskirt',
  'cyborg',
  'puffer',
  'elder',
  'student',
] as const;
type OutfitName = (typeof OUTFIT_NAMES)[number];
type Mix = Partial<Record<OutfitName, number>>;

const NIGHT: Mix = {
  clubber: 2,
  punk: 4,
  techskirt: 3,
  hoodie: 4,
  raincoat: 3,
  bladerunner: 3,
  cyborg: 3,
  poncho: 2,
  student: 3,
  puffer: 2,
  courier: 1,
  longcoat: 1,
  hanbok: 1,
};
const OFFICE: Mix = {
  longcoat: 4,
  trench: 5,
  suit: 5,
  durumagi: 2,
  hanbok: 1,
  courier: 2,
  raincoat: 2,
  cyborg: 2,
  hoodie: 1,
  puffer: 1,
  techskirt: 1,
};
const OLD: Mix = {
  worker: 4,
  vendor: 4,
  elder: 4,
  poncho: 3,
  hoodie: 3,
  courier: 3,
  puffer: 2,
  durumagi: 1,
  bladerunner: 1,
  raincoat: 1,
};
const HOME: Mix = {
  student: 4,
  puffer: 4,
  elder: 3,
  hoodie: 3,
  courier: 2,
  trench: 1,
  raincoat: 2,
  worker: 1,
  techskirt: 1,
  bladerunner: 1,
};
const HERITAGE: Mix = {
  hanbok: 5,
  durumagi: 5,
  student: 2,
  trench: 2,
  raincoat: 2,
  longcoat: 1,
  elder: 2,
  poncho: 1,
};
const WORKS: Mix = {
  worker: 7,
  cyborg: 2,
  courier: 3,
  hoodie: 2,
  poncho: 2,
  bladerunner: 1,
  elder: 1,
};
const PARK: Mix = {
  student: 3,
  hoodie: 3,
  bladerunner: 3,
  puffer: 2,
  techskirt: 2,
  hanbok: 1,
  elder: 2,
  raincoat: 2,
  courier: 1,
};
const BY_KIND: Record<DistrictKind, Mix> = {
  core: OFFICE,
  megacore: OFFICE,
  corridor: OFFICE,
  showroom: { ...OFFICE, ...NIGHT },
  midtown: { ...OLD, ...OFFICE },
  nightlife: NIGHT,
  sangga: { ...OLD, ...NIGHT },
  brick: { ...HOME, ...NIGHT },
  campus: { ...HOME, ...NIGHT, student: 7 },
  oldtown: { ...OLD, hanbok: 2, durumagi: 2 },
  hillside: { ...HOME, ...OLD },
  apartment: HOME,
  palace: HERITAGE,
  industrial: WORKS,
  datacenter: { ...WORKS, cyborg: 4, suit: 2 },
  riverside: PARK,
  park: PARK,
};

const COMMON: readonly number[] = [
  MATERIAL.deckUnderside,
  MATERIAL.facadeDark,
  mixHex(MATERIAL.facadeDark, NEON.windowCool.hex, 0.1), // 검푸른 색
  mixHex(MATERIAL.facadeDark, MATERIAL.concrete, 0.5),
  mixHex(MATERIAL.facadeDark, NEON.neonRed.hex, 0.24), // 버건디
  mixHex(MATERIAL.facadeDark, NEON.neonTeal.hex, 0.14), // 짙은 풀색
  mixHex(MATERIAL.concrete, MATERIAL.laneWhite, 0.45), // 뼈 색
  mixHex(MATERIAL.facadeDark, NEON.neonMagenta.hex, 0.2), // 자주
];
const VIVID: readonly number[] = [
  mixHex(MATERIAL.facadeDark, NEON.neonMagenta.hex, 0.42),
  mixHex(MATERIAL.facadeDark, NEON.neonCyan.hex, 0.3),
  mixHex(MATERIAL.facadeDark, NEON.neonOrange.hex, 0.45),
  mixHex(MATERIAL.facadeDark, NEON.windowTV.hex, 0.38),
  mixHex(MATERIAL.facadeLight, NEON.neonWhite.hex, 0.6),
  mixHex(MATERIAL.facadeDark, NEON.neonAmber.hex, 0.42),
];
const SAFETY = mixHex(MATERIAL.facadeDark, NEON.neonOrange.hex, 0.62);
const SHOWY: readonly OutfitName[] = [
  'clubber',
  'punk',
  'hanbok',
  'techskirt',
  'courier',
  'student',
  'puffer',
];

export interface Look {
  outfit: number;
  accent: number;
  top: number;
  trim: number;
  pose: number;
}

const pickBy = <T>(list: readonly T[], r: number): T =>
  list[Math.min(Math.floor(r * list.length), list.length - 1)] as T;

// seed는 사람마다 0..1. 같은 자리의 같은 사람은 늘 같은 차림이다
export function lookOf(kind: DistrictKind, seed: number, standing: boolean, seated: boolean): Look {
  const r = (k: number): number => {
    const v = Math.sin((seed + 0.0137) * k) * 43758.5453;
    return v - Math.floor(v);
  };
  const mix = Object.entries(BY_KIND[kind]) as [OutfitName, number][];
  let left = r(127.1) * mix.reduce((n, [, w]) => n + w, 0);
  const name = mix.find(([, w]) => (left -= w) < 0)?.[0] ?? 'longcoat';
  const showy = SHOWY.includes(name);
  const p = r(74.7);
  const pose = seated
    ? p < 0.45
      ? 1
      : 0
    : standing
      ? p < 0.32
        ? 1
        : p < 0.44
          ? 2
          : p < 0.66
            ? 3
            : p < 0.86
              ? 4
              : 0
      : p < 0.16
        ? 1
        : p < 0.22
          ? 2
          : p < 0.42
            ? 3
            : 0;
  const busy = name === 'trench' && pose > 2; // 왼손에 가방을 들었다
  return {
    outfit: OUTFIT_NAMES.indexOf(name),
    accent: Math.floor(r(311.7) * ACCENTS.length * 0.999),
    top: pickBy(showy && r(19.3) < 0.34 ? VIVID : COMMON, r(53.9)),
    trim:
      name === 'worker'
        ? SAFETY
        : pickBy(r(91.7) < (showy ? 0.42 : 0.12) ? VIVID : COMMON, r(37.1)),
    pose: busy ? 0 : pose,
  };
}
