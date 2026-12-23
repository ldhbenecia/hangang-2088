import { createRng, type Rng } from '../core/random';
import { MATERIAL, NEON } from '../core/palette';
import { buildingFaces } from '../city/layout';
import type { BuildingFace, BuildingSpec, Side, Tier } from '../city/types';
import type { GeoBuilder, Style } from './builder';
import {
  bandLevels,
  cylinderSegments,
  districtLitFactor,
  seeded01,
  keepInLod2,
  mixHex,
  scaleHex,
  isBlankStyle,
  windowStyle,
  withBaseArchetype,
  zoneLitScale,
  type BaseSpec,
} from './params';
import { emitLandmark } from './landmarks';
import { emitPalaceCustom, isCustomForm, palaceBody, palaceForm } from './gyeongbok';
import {
  SEOUL_COLORS,
  brickProps,
  brickWarehouseRoof,
  cornice,
  hanokRoof,
  showroomSlab,
  taperSeams,
} from './seoul';
import {
  band,
  glow,
  parapet,
  plain,
  rectOutline,
  tierOutline,
  toWorldP,
  type Outline,
} from './shapes';
import { FACADE_TINT, PROP } from './colors';
import { NullBuilder } from './lod';
import { type Targets, type Bld, type StreetTest, ALL_SIDES, tierStacks, discards } from './bld';
import { roleOf, faceStyle, shell, lowBox } from './facade';
import { spire, bracing, cantilever, skybridge, fins } from './towerProps';
import { hillHouse } from './lowRise';
import { skeletonFrame, warehouseRoof } from './industrial';
import { serverBands } from './datacenter';
import { marketRoof } from './market';
import { roofTopKind, wedgeRoof, latticeCrown } from './roofs';
import { formSpec, futureKind } from './futureForm';

export { industrialStacks } from './industrial';
export { roofTopKind, type RoofKind } from './roofs';
export type { StreetTest, Targets } from './bld';

const NULL = new NullBuilder(0, 0);

const TOWERS = new Set([
  'setbackTower',
  'cylinderTower',
  'bracedTower',
  'cantileverTower',
  'twinTower',
  'taperTower',
]);

const SHOP_ARCHETYPES = new Set([
  'sangga',
  'officeSlab',
  'pavilion',
  'mediaSlab',
  'lowOffice',
  'hanokRow',
  'brickWarehouse',
]);

// raw는 레이아웃 원래 아키타입: 대체 형태가 pavilion의 강제 상점 전면을 물려받으면 안 됨
function shopSides(spec: BaseSpec, raw: string, onStreet?: StreetTest): Set<Side> {
  const out = new Set<Side>();
  if (!spec.tags.storefront && raw !== 'pavilion') return out;
  out.add(spec.front);
  if (!onStreet || !SHOP_ARCHETYPES.has(spec.archetype)) return out;
  for (const side of ALL_SIDES) {
    const alongX = side === 'px' || side === 'nx';
    const sgn = side === 'px' || side === 'pz' ? 1 : -1;
    const off = (alongX ? spec.w : spec.d) / 2 + 3;
    const p = alongX
      ? toWorldP(spec.x, spec.z, spec.rotY, sgn * off, 0)
      : toWorldP(spec.x, spec.z, spec.rotY, 0, sgn * off);
    if (onStreet(p.x, p.z)) out.add(side);
  }
  return out;
}

const byBlock = (list: readonly number[], spec: BuildingSpec): number =>
  list[Math.floor(seeded01(spec.blockId * 53 + list.length) * list.length)] ?? 0;

function facadeHex(spec: BuildingSpec, rng: Rng): number {
  const t = rng.next();
  switch (spec.archetype) {
    case 'apartmentSlab':
      return mixHex(MATERIAL.facadeLight, FACADE_TINT.apartment, 0.35 + 0.3 * t);
    case 'hillHouse':
      return mixHex(MATERIAL.facadeLight, rng.pick(FACADE_TINT.hillHouse), 0.4 + 0.4 * t);
    case 'sangga':
      return mixHex(MATERIAL.facadeDark, rng.pick(FACADE_TINT.sangga), 0.4 + 0.6 * t);
    case 'warehouse':
      if (spec.district === 'industrial')
        return mixHex(rng.pick(PROP.rust), PROP.rustShade, 0.2 + 0.3 * t); // 녹슨 골함석
      return mixHex(MATERIAL.facadeLight, rng.pick(FACADE_TINT.warehouse), 0.5 * t + 0.3);
    case 'brickWarehouse':
      return mixHex(rng.pick(SEOUL_COLORS.brick), 0x2a1a16, 0.15 * t);
    case 'lowOffice':
      return mixHex(rng.pick(SEOUL_COLORS.stone), MATERIAL.facadeDark, 0.2 + 0.3 * t);
    case 'hanokRow':
      return mixHex(rng.pick(SEOUL_COLORS.plaster), MATERIAL.facadeDark, 0.3 * t);
    case 'palaceHall':
      return SEOUL_COLORS.wood;
    case 'serverBlock':
      return mixHex(byBlock(PROP.serverWalls, spec), MATERIAL.facadeDark, 0.5 * t);
    default:
      return mixHex(MATERIAL.facadeDark, MATERIAL.facadeLight, t);
  }
}

// blank는 파사드 렌더러(faceStyle)와 같은 규칙이어야 함: neon이 이걸로 간판 벽을 고름
export function apiFaces(
  spec: BuildingSpec,
  onStreet?: StreetTest,
): (BuildingFace & { blank: boolean; usable: boolean })[] {
  const formed = formSpec(spec);
  const base = withBaseArchetype(formed);
  const shops = shopSides(base, spec.archetype, onStreet);
  return buildingFaces(formed).map((f) => ({
    ...f,
    blank: blankFace(base, shops, f.side),
    usable: !spec.tags.landmark, // 랜드마크는 landmarks.ts가 따로 그려 tier 상자 면과 다름
  }));
}

export function faceBlank(raw: BuildingSpec, side: Side, onStreet?: StreetTest): boolean {
  const spec = withBaseArchetype(formSpec(raw));
  return blankFace(spec, shopSides(spec, raw.archetype, onStreet), side);
}

function blankFace(spec: BaseSpec, shops: ReadonlySet<Side>, side: Side): boolean {
  if (side === spec.tags.mediaFace) return false; // neon이 거대 스크린을 다는 면
  if (spec.archetype === 'showroomBox' || shops.has(side)) return false;
  return isBlankStyle(windowStyle(spec.archetype, roleOf(spec, side, shops), spec.seed));
}

// 흰 크라운은 스카이라인을 태워 버려서 블룸 문턱 바로 위의 유색으로 둠
function crownStyle(b: Bld): Style {
  const pick = seeded01(b.spec.seed + 7);
  const hex =
    pick < 0.5 ? NEON.neonCyan.hex : pick < 0.8 ? NEON.neonAmber.hex : NEON.neonOrange.hex;
  return glow(hex, 1.3 + 0.3 * seeded01(b.spec.seed + 8));
}

// 늦게 붙는 디테일(storefronts, sanggaProps)도 같은 색과 rng 흐름에서 시작한다
export function bldOf(raw: BuildingSpec, onStreet?: StreetTest): Bld {
  const spec = withBaseArchetype(formSpec(raw));
  const rng = createRng(spec.seed);
  const wall = facadeHex(spec, rng);
  return {
    spec,
    rng,
    seed01: seeded01(spec.seed),
    lit: districtLitFactor(spec.district) * zoneLitScale(spec.zoneId),
    wall,
    roof:
      spec.archetype === 'serverBlock'
        ? byBlock(PROP.serverRoofs, spec)
        : scaleHex(wall, spec.archetype === 'apartmentSlab' ? 0.7 : 0.9),
    windowY: spec.baseY + spec.groundFloorH,
    inL2: keepInLod2(spec) || spec.tags.landmark !== undefined,
    tower: TOWERS.has(spec.archetype),
    mega: spec.h >= 200,
    shopSides: shopSides(spec, raw.archetype, onStreet),
  };
}

function ownForm(b: Bld, g: GeoBuilder, lv: 0 | 1 | 2): boolean {
  const { landmark } = b.spec.tags;
  const wallFor = (len: number, tier: number): Style => faceStyle(b, null, len, tier);
  return !!landmark && emitLandmark(landmark, g, b.spec, wallFor, plain(b.roof, 0.92), lv);
}

export const drawnAsLandmark = (b: Bld): boolean =>
  b.spec.archetype === 'palaceHall' || ownForm(b, NULL, 0);

export function emitBuilding(raw: BuildingSpec, T: Targets, onStreet?: StreetTest): void {
  const future = futureKind(raw);
  const b = bldOf(raw, onStreet);
  const { spec } = b;
  // facadeHex 뒤로는 LOD0 디테일만 rng를 써야 먼 패스와 가까운 패스의 rng 소비가 같음
  const levels: [GeoBuilder, 0 | 1 | 2][] = [
    [T.l0, 0],
    [T.l1, 1],
  ];
  if (spec.archetype === 'hillHouse') return hillHouse(b, T);
  if (spec.archetype === 'skeleton') return skeletonFrame(b, T);
  if (b.inL2) levels.push([T.l2, 2]);
  else if (!discards(T.l2)) {
    lowBox(b, T.l2);
    if (spec.archetype === 'serverBlock') serverBands(T.l2, b, 2);
  }

  if (spec.archetype === 'palaceHall') {
    const form = palaceForm(spec.tags.palaceId, spec.tags.palacePart);
    if (isCustomForm(form)) {
      for (const [g, lv] of levels) if (!discards(g)) emitPalaceCustom(g, spec, form, lv);
      return;
    }
  }

  if (spec.tags.landmark && levels.every(([g, lv]) => ownForm(b, g, lv))) return;

  const roofKind = roofTopKind(spec);

  const stacks = tierStacks(spec);
  for (const [g, lv] of levels) {
    if (discards(g)) continue;
    for (const tiers of stacks) {
      tiers.forEach((t, i) => {
        const o = shellOutline(t, spec.rotY, lv);
        shell(g, b, t, o, i);
        if (future && i > 0) futureSoffit(g, b, o, t, tiers[i - 1] as Tier, future, lv);
      });
      const topTier = tiers[tiers.length - 1];
      if (topTier && b.mega) {
        const o = shellOutline(topTier, spec.rotY, lv);
        band(g, o, topTier.y1 - 2.6, 1.2, 0.35, crownStyle(b));
      }
    }
    if (spec.spireH > 0) spire(g, b);
    if (roofKind === 'wedge') wedgeRoof(g, b);
    if (roofKind === 'lattice' && (lv !== 2 || b.mega)) latticeCrown(g, b, lv);
    if (lv !== 2) {
      if (spec.archetype === 'bracedTower') bracing(g, b, lv);
      if (spec.cantilever) cantilever(g, b);
      if (spec.skybridge && spec.twin) skybridge(g, b);
    }
    if (lv === 1 && spec.archetype === 'warehouse') warehouseRoof(g, b);
    seoulExtras(g, b, lv);
  }
  if (!discards(T.l0)) detail(b, T.l0);
}

// 위 모듈이 아래보다 튀어나오면 밑면이 뚫려 보이므로 덮고, 모듈 이음매(하늘 정원, 캔틸레버 밑)에 빛 띠를 두른다
function futureSoffit(
  g: GeoBuilder,
  b: Bld,
  o: Outline,
  t: Tier,
  below: Tier,
  kind: NonNullable<ReturnType<typeof futureKind>>,
  lv: 0 | 1 | 2,
): void {
  g.cap(o.pts, t.y0, plain(scaleHex(b.wall, 0.8), 0.6), true);
  if (lv === 2) return;
  const seam = seeded01(b.spec.seed + 79);
  const lit =
    kind === 'void'
      ? below.w < t.w * 0.6
      : kind === 'overhang'
        ? below.w * below.d < t.w * t.d * 0.8
        : seam < (kind === 'stack' ? 0.5 : 0.35);
  if (!lit) return;
  const hex = seeded01(b.spec.seed + 77) < 0.6 ? NEON.neonCyan.hex : NEON.neonAmber.hex;
  band(g, o, t.y0 - 0.02, 0.35, 0.12, glow(hex, 1.25));
}

function shellOutline(t: Tier, rotY: number, lv: 0 | 1 | 2): Outline {
  if (lv === 2 && t.shape === 'chamfer') return rectOutline(t.x, t.z, t.w, t.d, rotY);
  return tierOutline(t, rotY, cylinderSegments(lv));
}

function seoulExtras(g: GeoBuilder, b: Bld, lv: 0 | 1 | 2): void {
  const { spec } = b;
  switch (spec.archetype) {
    case 'brickWarehouse':
      brickWarehouseRoof(g, spec, seeded01(spec.seed + 31), lv);
      break;
    case 'palaceHall':
      palaceBody(g, spec, palaceForm(spec.tags.palaceId, spec.tags.palacePart), lv);
      break;
    case 'hanokRow':
      hanokRoof(g, spec, spec.front, lv);
      break;
    case 'showroomBox':
      showroomSlab(g, spec);
      break;
    case 'serverBlock':
      serverBands(g, b, lv);
      break;
    case 'marketHall':
      marketRoof(g, b, lv);
      break;
    case 'taperTower':
      if (lv < 2) {
        const hex = seeded01(spec.seed + 41) < 0.6 ? NEON.neonCyan.hex : NEON.neonAmber.hex;
        taperSeams(g, spec, hex, spec.tiers);
      }
      break;
    default:
      break;
  }
}

const NO_PARAPET = new Set([
  'warehouse',
  'pavilion',
  'hanokRow',
  'palaceHall',
  'showroomBox',
  'marketHall',
]);

function detail(b: Bld, g: GeoBuilder): void {
  const { spec, rng } = b;
  const stacks = tierStacks(spec);
  const parapetH =
    spec.archetype === 'sangga' ? 1.0 : spec.archetype === 'apartmentSlab' ? 1.5 : 1.2;
  const bandStyle = plain(scaleHex(b.wall, 1.35), 0.7);
  for (const tiers of stacks) {
    tiers.forEach((t, i) => {
      const o = tierOutline(t, spec.rotY, cylinderSegments(0));
      if (!NO_PARAPET.has(spec.archetype)) {
        parapet(g, o, t.y1, parapetH, plain(scaleHex(b.wall, 1.15), 0.85));
      }
      if (b.tower || spec.archetype === 'officeSlab') {
        const every = 4 + Math.floor(seeded01(spec.seed + i) * 5);
        for (const y of bandLevels(t.y0, t.y1, b.windowY, spec.floorH, every)) {
          band(g, o, y - 0.25, 0.5, 0.4, bandStyle);
        }
      }
      if (i === 0 && b.tower && t.shape !== 'cylinder') {
        band(g, o, t.y0 + spec.groundFloorH - 0.6, 0.6, 0.6, bandStyle);
      }
    });
  }
  const arch = spec.archetype;
  if (arch === 'officeSlab') fins(g, b);
  switch (arch) {
    case 'warehouse':
      warehouseRoof(g, b);
      break;
    case 'brickWarehouse':
      brickProps(g, spec, rng);
      break;
    case 'lowOffice': {
      const t = spec.tiers[spec.tiers.length - 1];
      if (t) cornice(g, tierOutline(t, spec.rotY, 8), t.y1, plain(scaleHex(b.wall, 1.2), 0.8));
      break;
    }
    default:
      break;
  }
}
