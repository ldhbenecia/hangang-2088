// 정점 색은 linear RGB. HDR 배수는 ART_DIRECTION 2.3 / 3.2, 런타임 밝기(neonGain × powerOn)는 재질이 곱한다.
import { linearRgb } from '../core/color';
import { MATERIAL, NEON } from '../core/palette';
import type { RGB } from './mesh';

export const lin = linearRgb;

export interface InfraColors {
  asphalt: RGB;
  concrete: RGB;
  underside: RGB;
  steel: RGB;
  archSteel: RGB;
  paintWhite: RGB;
  paintYellow: RGB;
  wallBand: RGB;
  archPoint: RGB;
  hanger: RGB;
  trussLine: RGB;
  railDot: RGB;
  lowerDeckBand: RGB;
  uplight: RGB;
  uplightStrip: RGB;
  lamp: RGB;
  archWhite: RGB;
  archRed: RGB;
  islandPoint: RGB;
  chordCyan: RGB;
  trussRed: RGB;
  diamondPoint: RGB;
  pylonRing: RGB;
  pylonBand: RGB;
  laneLamp: RGB;
  deckBand: RGB;
  islandWash: RGB;
  islandStrip: RGB;
  tunnelLamp: RGB;
  guideway: RGB;
  guideLine: RGB;
  tubeGlass: RGB;
  tubeRing: RGB;
  tubeRingFine: RGB;
  platformEdge: RGB;
  canopy: RGB;
  canopyLine: RGB;
  skylight: RGB;
  coreGlass: RGB;
  coreLine: RGB;
  collarCyan: RGB;
  collarAmber: RGB;
  collarMagenta: RGB;
  collarWhite: RGB;
  podCyan: RGB;
  podAmber: RGB;
  podMagenta: RGB;
  podWhite: RGB;
  jacket: RGB;
  gantry: RGB;
  gantryLine: RGB;
  workLamp: RGB;
  pylonEdge: RGB;
  cableLine: RGB;
  freightEdge: RGB;
  freightLane: RGB;
  deckWood: RGB;
  pontoon: RGB;
  riverRail: RGB;
  canopyDark: RGB;
  pierLine: RGB;
  pierSign: RGB;
  hull: RGB;
  cabin: RGB;
  cabinGlass: RGB;
  hullLine: RGB;
  stageRing: RGB;
  stageFloor: RGB;
  stageLine: RGB;
  poolWater: RGB;
  poolLane: RGB;
  bikePath: RGB;
  bikeCenter: RGB;
  bikeEdge: RGB;
  walkPath: RGB;
  parkMat: readonly RGB[];
  parkTent: readonly RGB[];
  parkLeaf: readonly RGB[];
  parkTrunk: RGB;
  parkLantern: RGB;
  parkLamp: RGB;
  kioskBody: RGB;
  kioskWindow: RGB;
  kioskShelf: RGB;
  kioskGoods: readonly RGB[];
  kioskSign: RGB;
  kioskTable: RGB;
  gymFrame: RGB;
  gymAccent: RGB;
}

const GUIDEWAY = 0x9fabb2;
const CORE_GLASS = 0x0d171c;
const JACKET = 0x5a6468; // 풍화한 재킷 강재
const GANTRY = 0xb89a2a; // 안전 노랑
const DECK_WOOD = 0x4a3c2e;
const PONTOON = 0x5c6266;
const HULL = 0xc8ccce;
const BIKE_PATH = 0x1c2224;
const WALK_PATH = 0x4a3a34; // 우레탄 산책로
const KIOSK = 0xd6dcdc;
const GYM = 0x2f6f8a;

function mix(a: RGB, b: RGB): RGB {
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
}

export function infraColors(): InfraColors {
  return {
    asphalt: lin(MATERIAL.asphalt),
    concrete: lin(MATERIAL.concrete),
    underside: lin(MATERIAL.deckUnderside),
    steel: lin(MATERIAL.bracing),
    archSteel: lin(MATERIAL.archSteel),
    paintWhite: lin(MATERIAL.laneWhite),
    paintYellow: lin(MATERIAL.laneYellow),
    wallBand: lin(NEON.neonTeal.hex, 1.8),
    archPoint: lin(NEON.neonCyan.hex, 3),
    hanger: lin(NEON.neonWhite.hex, 0.9),
    trussLine: lin(NEON.neonOrange.hex, 3.5),
    railDot: lin(NEON.neonWhite.hex, 2.5),
    lowerDeckBand: lin(NEON.neonRed.hex, 3.5),
    uplight: lin(NEON.neonCyan.hex, 0.7),
    uplightStrip: lin(NEON.neonCyan.hex, 4),
    lamp: lin(MATERIAL.streetLightSodium, 3),
    archWhite: lin(NEON.neonWhite.hex, 2.2),
    archRed: mix(lin(NEON.neonRed.hex, 5), lin(NEON.neonOrange.hex, 5)),
    islandPoint: lin(NEON.neonOrange.hex, 3),
    chordCyan: lin(NEON.neonCyan.hex, 1.8),
    trussRed: lin(NEON.neonRed.hex, 0.3), // 발광 아닌 도장 강재
    diamondPoint: lin(NEON.neonOrange.hex, 4),
    pylonRing: lin(NEON.neonCyan.hex, 4),
    pylonBand: lin(NEON.neonOrange.hex, 4),
    laneLamp: lin(NEON.neonAmber.hex, 1.5),
    deckBand: lin(NEON.neonWhite.hex, 2),
    islandWash: lin(NEON.neonTeal.hex, 0.7),
    islandStrip: lin(NEON.neonTeal.hex, 4),
    tunnelLamp: lin(NEON.neonOrange.hex, 3),
    guideway: lin(GUIDEWAY),
    guideLine: lin(NEON.neonCyan.hex, 1.9),
    tubeGlass: lin(NEON.neonCyan.hex, 0.35),
    tubeRing: lin(NEON.neonCyan.hex, 2.5),
    tubeRingFine: lin(NEON.neonCyan.hex, 1.2),
    platformEdge: lin(NEON.neonAmber.hex, 2),
    canopy: lin(GUIDEWAY),
    canopyLine: lin(NEON.neonCyan.hex, 1.6),
    skylight: lin(NEON.neonCyan.hex, 1.4),
    coreGlass: lin(CORE_GLASS),
    coreLine: lin(NEON.neonCyan.hex, 2.2),
    collarCyan: lin(NEON.neonCyan.hex, 2.2),
    collarAmber: lin(NEON.neonAmber.hex, 2),
    collarMagenta: lin(NEON.neonMagenta.hex, 2),
    collarWhite: lin(NEON.neonWhite.hex, 1.6),
    podCyan: lin(NEON.neonCyan.hex, 2.5),
    podAmber: lin(NEON.neonAmber.hex, 2.5),
    podMagenta: lin(NEON.neonMagenta.hex, 2.5),
    podWhite: lin(NEON.neonWhite.hex, 2),
    jacket: lin(JACKET),
    gantry: lin(GANTRY),
    gantryLine: lin(NEON.neonAmber.hex, 1.8),
    workLamp: lin(NEON.neonWhite.hex, 2.4),
    pylonEdge: lin(NEON.neonCyan.hex, 2),
    cableLine: lin(NEON.neonWhite.hex, 1.2),
    freightEdge: lin(NEON.neonTeal.hex, 1.3), // 가려지는 아래층 방음벽 띠를 잇는다
    freightLane: lin(NEON.neonAmber.hex, 1.8),
    deckWood: lin(DECK_WOOD),
    pontoon: lin(PONTOON),
    riverRail: lin(NEON.neonTeal.hex, 1.6),
    canopyDark: lin(MATERIAL.bracing),
    pierLine: lin(NEON.neonCyan.hex, 2.4),
    pierSign: lin(NEON.neonAmber.hex, 2.2),
    hull: lin(HULL),
    cabin: lin(CORE_GLASS),
    cabinGlass: lin(NEON.windowWarm.hex, 1.1),
    hullLine: lin(NEON.neonCyan.hex, 1.8),
    stageRing: lin(NEON.neonMagenta.hex, 2.2),
    stageFloor: lin(MATERIAL.deckUnderside),
    stageLine: lin(NEON.neonMagenta.hex, 2.8),
    poolWater: lin(NEON.neonCyan.hex, 0.45), // 수영장 바닥 조명, 면이 넓어 낮게
    poolLane: lin(NEON.neonWhite.hex, 0.9),
    bikePath: lin(BIKE_PATH),
    bikeCenter: lin(MATERIAL.laneYellow),
    bikeEdge: lin(NEON.neonCyan.hex, 0.7),
    walkPath: lin(WALK_PATH),
    parkMat: [
      lin(NEON.neonCyan.hex, 0.35),
      lin(NEON.neonAmber.hex, 0.4),
      lin(NEON.neonMagenta.hex, 0.3),
      lin(MATERIAL.laneWhite, 0.7),
    ],
    parkLeaf: [lin(0x35502c), lin(0x41602f), lin(0x2e4a30), lin(0x4f6434)],
    parkTrunk: lin(0x4a3d32),
    parkTent: [
      lin(NEON.neonOrange.hex, 0.45),
      lin(NEON.neonTeal.hex, 0.4),
      lin(MATERIAL.laneYellow),
      lin(MATERIAL.concrete),
    ],
    parkLantern: lin(NEON.windowWarm.hex, 1.6),
    parkLamp: lin(MATERIAL.streetLightCore, 2.4),
    kioskBody: lin(KIOSK),
    kioskWindow: lin(NEON.windowWarm.hex, 0.5), // 따뜻한 실내 불빛
    kioskShelf: lin(MATERIAL.facadeDark, 0.6), // 진열대 실루엣
    kioskGoods: [
      lin(NEON.neonAmber.hex, 0.35),
      lin(NEON.neonRed.hex, 0.3),
      lin(NEON.neonTeal.hex, 0.3),
      lin(NEON.windowWarm.hex, 0.25),
      lin(NEON.neonMagenta.hex, 0.25),
    ],
    kioskSign: lin(NEON.neonCyan.hex, 1.4),
    kioskTable: lin(MATERIAL.concrete),
    gymFrame: lin(GYM),
    gymAccent: lin(MATERIAL.laneYellow),
  };
}
