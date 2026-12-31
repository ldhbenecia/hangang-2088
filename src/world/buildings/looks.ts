import { FACADE, type FacadeType } from '../../buildings/facadeTypes';
import { scaleHex } from '../../core/color';
import type { Rng } from '../../core/random';
import { WALL } from '../../materials/layers';
import type { BuildingInput, BuildingUse } from './types';
import { NO_LAYER } from './writer';

export type Use = Exclude<BuildingUse, 'unknown' | 'mast'>;

export function resolveUse(b: BuildingInput, area: number, rank: number, rng: Rng): Use {
  const r = rng.next(); // 갈래와 상관없이 난수를 하나 쓴다
  if (b.use === 'canopy') return 'canopy';
  if (area < 22 && b.height < 6 && b.use !== 'heritage') return 'shed';
  if (b.use !== 'unknown' && b.use !== 'mast') return b.use;
  if (b.height > 34 || area > 1400) return 'office';
  if (rank >= 2) return b.height > 20 && r < 0.6 ? 'office' : 'shop';
  if (rank === 1) return r < 0.75 ? 'shop' : 'house';
  if (area > 260) return r < 0.5 ? 'shop' : 'office';
  return r < 0.3 ? 'shop' : 'house';
}

const BRICK = [0x7a4a38, 0x6a3c30, 0x86583f, 0x8a6a50, 0x5e4438];
const TILE = [0x8e877a, 0x9a958a, 0x7c7a74, 0x6e7678, 0x9c9084];
const PLASTER = [0xa09a8c, 0x8c8878, 0x9a9e9c, 0x86807a, 0xa89a84];
const CONCRETE = [0x74746f, 0x666a6a, 0x82807a];
const PANEL = [0x4a5054, 0x5c6266, 0x3a4248, 0x747a7c, 0x54504a];
const GLASS = [0x2c3a40, 0x34424a, 0x283238, 0x3c4444];
const LIME = [0x8f887a, 0x989080, 0x868072]; // 전각과 회랑의 회벽. 지도의 색은 단청을 뭉뚱그린 분홍이라 쓰지 않는다
const STONE = [0x8a8478, 0x9a948a, 0x76726a];
const ROOFS = [0x34363a, 0x3c3c38, 0x2a3630, 0x333d36, 0x403c36, 0x2a2e30]; // 콘크리트와 바랜 녹색 방수

const MATERIALS: Record<string, readonly number[]> = {
  brick: BRICK,
  tile: TILE,
  tiles: TILE,
  plaster: PLASTER,
  stucco: PLASTER,
  concrete: CONCRETE,
  cement_block: CONCRETE,
  metal: PANEL,
  metal_plates: PANEL,
  steel: PANEL,
  glass: GLASS,
  mirror: GLASS,
  stone: STONE,
  granite: STONE,
  marble: STONE,
  wood: [0x5a4030, 0x6a4a34],
};

const NAMED: Record<string, number> = {
  white: 0xffffff,
  black: 0x000000,
  gray: 0x808080,
  grey: 0x808080,
  lightgray: 0xd3d3d3,
  lightgrey: 0xd3d3d3,
  darkgray: 0x606060,
  darkgrey: 0x606060,
  silver: 0xc0c0c0,
  red: 0xa03028,
  brown: 0x7a4a2c,
  beige: 0xe0d8c0,
  yellow: 0xd0b050,
  orange: 0xc87838,
  green: 0x4a7a50,
  blue: 0x3c5c8a,
};

// OSM 색은 채도와 밝기를 외벽 범위로 눌러 쓴다. 흰색 그대로면 낮에 번지고 밤에 떠 보인다
export function tagColour(v: string | undefined): number | null {
  if (!v) return null;
  const s = v.trim().toLowerCase();
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/.exec(s)?.[1];
  const hex =
    m === undefined
      ? NAMED[s.replace(/[\s_-]/g, '')]
      : parseInt(m.length === 3 ? m.replace(/./g, '$&$&') : m, 16);
  if (hex === undefined) return null;
  const c = [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
  const mean = ((c[0] as number) + (c[1] as number) + (c[2] as number)) / 3;
  const [r, g, b] = c.map((x) => Math.round(42 + (mean + (x - mean) * 0.7) * 0.5)) as [
    number,
    number,
    number,
  ];
  return (r << 16) | (g << 8) | b;
}

export interface Look {
  wall: number;
  layer: number;
  roof: number;
  trim: number;
  type: FacadeType;
  bay: number; // m, 창 한 칸의 목표 너비
  winW: number;
  winH: number;
  floorH: number;
  groundH: number;
  present: number; // 창이 있는 칸의 비율. 0이면 전부
}

function layerOf(hexes: readonly number[], wall: number): number {
  if (hexes === BRICK) return ((wall >> 16) & 255) > 0x6e ? WALL.oldBrick : WALL.brownBrick;
  if (hexes === PLASTER) return WALL.plaster;
  if (hexes === TILE) return WALL.tile;
  if (hexes === CONCRETE) return WALL.concrete;
  if (hexes === PANEL) return WALL.metalPanel;
  if (hexes === STONE) return WALL.concrete;
  return NO_LAYER;
}

type Skin = 'brick' | 'tile' | 'plaster' | 'concrete' | 'panel' | 'glass' | 'stone';
const SKIN_HEX: Record<Skin, readonly number[]> = {
  brick: BRICK,
  tile: TILE,
  plaster: PLASTER,
  concrete: CONCRETE,
  panel: PANEL,
  glass: GLASS,
  stone: STONE,
};

const SKINS: Record<Use, readonly Skin[]> = {
  office: ['glass', 'glass', 'panel', 'stone', 'tile', 'concrete'],
  shop: ['brick', 'tile', 'tile', 'plaster', 'panel', 'concrete', 'glass'],
  apartment: ['plaster', 'plaster', 'concrete'],
  house: ['brick', 'brick', 'brick', 'tile', 'plaster'],
  hotel: ['glass', 'stone', 'tile', 'panel'],
  civic: ['stone', 'concrete', 'brick', 'tile'],
  religious: ['brick', 'stone', 'plaster'],
  heritage: ['plaster'],
  warehouse: ['panel', 'concrete'],
  station: ['glass', 'panel', 'stone'],
  parking: ['concrete', 'panel'],
  shed: ['concrete', 'panel', 'brick'],
  canopy: ['panel'],
};

const FLOOR: Record<Use, readonly [number, number]> = {
  // 층고, 1층 높이(m)
  office: [3.8, 5],
  shop: [3.3, 4],
  apartment: [2.8, 3.4],
  house: [2.8, 2.9],
  hotel: [3.2, 5],
  civic: [3.6, 4.2],
  religious: [4.5, 4.5],
  heritage: [3, 3],
  warehouse: [5, 4.5],
  station: [4.5, 5],
  parking: [3, 3.4],
  shed: [2.6, 2.6],
  canopy: [3, 3],
};

export function lookOf(b: BuildingInput, use: Use, rng: Rng): Look {
  const skin = rng.pick(SKINS[use]);
  const tagged = b.material ? MATERIALS[b.material.toLowerCase()] : undefined;
  const clean =
    use === 'heritage'
      ? rng.pick(LIME)
      : (tagColour(b.colour) ?? rng.pick(tagged ?? SKIN_HEX[skin]));
  const wall =
    b.role === 'keep' || use === 'heritage' ? clean : scaleHex(clean, 0.62 + 0.24 * rng.next()); // 60년 묵은 때
  const glassy = tagged ? tagged === GLASS : skin === 'glass';
  const bricky = (tagged ? tagged === BRICK : skin === 'brick') && b.height < 24;
  const [floorH, groundH] = FLOOR[use];
  const wide = rng.next();
  const roof = rng.pick(ROOFS);
  const base = {
    wall,
    layer: layerOf(tagged ?? SKIN_HEX[skin], clean),
    roof,
    trim: rng.pick([0x1e2224, 0x3a3e40, 0x54504a]),
    floorH,
    groundH: use === 'office' && b.height > 60 ? 6.5 : groundH,
    present: 0,
  };
  const punched = (bay: number, winW: number, winH: number, present = 0): Look => ({
    ...base,
    type: FACADE.punched,
    bay,
    winW,
    winH,
    present,
  });
  if (glassy) return { ...base, type: FACADE.curtain, bay: 1.5, winW: 1.4, winH: floorH - 1.2 };
  switch (use) {
    case 'office':
    case 'hotel':
    case 'station':
      return wide < 0.5 ? punched(2.4, 1.8, 1.7) : punched(3.4, 2.8, 1.6);
    case 'shop':
      return wide < 0.4
        ? punched(2.6, 1.7, 1.6)
        : wide < 0.75
          ? punched(3.6, 2.9, 1.5)
          : punched(1.9, 1.1, 1.5);
    case 'apartment':
      return { ...base, type: FACADE.aptSouth, bay: 6, winW: 2.6, winH: 2 };
    case 'house':
      return bricky ? punched(2.9, 1.3, 1.2, 0.75) : punched(2.7, 1.4, 1.2, 0.7);
    case 'civic':
      return punched(3, 2, 1.8);
    case 'religious':
      return bricky
        ? { ...base, type: FACADE.brick, bay: 3.6, winW: 1.2, winH: 2.6, present: 0.8 }
        : punched(3.6, 1, 2.4, 0.8);
    case 'parking':
      return punched(4, 3.6, 1.4);
    case 'warehouse':
      return { ...base, type: FACADE.corrugated, bay: 4, winW: 2.6, winH: 0.8 };
    case 'shed':
    case 'canopy':
    case 'heritage':
      return { ...base, type: FACADE.plain, bay: 3, winW: 0, winH: 0 };
  }
}
