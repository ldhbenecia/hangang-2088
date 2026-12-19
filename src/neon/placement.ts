import { createRng } from '../core/random';
import { baseKind, isUnbuilt, topTier, type Layout } from '../city/layout';
import type { Catalog } from './catalog';
import { CARGO_CROWN, MAGOK_CAMPUS, campusKey } from './content';
import { placeBanners } from './banners';
import { signBudget, thinToBudget } from './budget';
import { TOWERS, districtSigns, signForm, zoneDelay } from './districtRules';
import { roadGapIndex } from './roadIndex';
import { placeStreetHolos } from './streetHolos';
import { placeCoexMedia, placeTeheranMedia } from './mediaAnchors';
import { pickCell, type Ctx, type Placement, type SignFace } from './signBase';
import {
  MEDIA_MAIN_GAP,
  MEDIA_MAX,
  placeCrown,
  placeCross,
  placeHolo,
  placeMediaScreen,
  placeRings,
  placeScreens,
  roofUsable,
} from './towerSigns';
import {
  ALLEY_BLADE_MAX,
  placeAlleyBlades,
  placeBands,
  placeDirectory,
  placeMenuBoard,
  placeSheets,
  placeRowBands,
  placeStackedBlades,
  placeBlades,
  placePaint,
  placeTubes,
  placeVText,
  PAINT_ROAD_GAP,
  shopFaces,
} from './wallSigns';

export * from './signBase';
export { districtSigns, zoneDelay } from './districtRules';
export { nearestRoadIndex, roadGapIndex } from './roadIndex';
export {
  ALLEY_BLADE_MAX,
  ALLEY_BLADE_STEP,
  PAINT_BELOW,
  PAINT_PAD_X,
  PAINT_RISE,
  coprimeStride,
} from './wallSigns';
export { BANNER_BLADE_CLEAR, BANNER_BLADE_REACH, BANNER_MAX_W } from './banners';
export { SIGN_CAP, signBudget, signCount } from './budget';

export interface PlacementOptions {
  seed?: number;
  reserved?: number; // 거리 패널과 광고 몫
  maxScreens?: number;
  maxRings?: number;
  maxHolos?: number;
  sidewalkH?: number;
  decks?: ReadonlyMap<number, readonly (readonly [number, number])[]>; // 건물 id -> 그 건물을 꿰는 공중 기단의 y 범위
}

// `faces[id]`는 buildingFaces(L.buildings[id])와 같아야 한다
// 색인은 자기 칸만 본다: pad가 호출부가 묻는 가장 먼 거리(페인트 14 m, 상점면 6 m)보다 작으면 칸 경계 너머 도로를 놓친다
export const SIGN_ROAD_REACH = PAINT_ROAD_GAP;

export function placeSigns(
  L: Layout,
  faces: readonly (readonly SignFace[])[],
  cat: Catalog,
  opts: PlacementOptions = {},
): Placement {
  const seed = opts.seed ?? 0x5eed;
  const c: Ctx = {
    L,
    faces,
    cat,
    out: { flats: [], tubes: [], crosses: [], screens: [], rings: [], holos: [] },
    occupied: new Map(),
    roadGap: roadGapIndex(L, SIGN_ROAD_REACH),
    bladeCursor: 0,
    decks: opts.decks ?? new Map(),
  };
  const maxScreens = opts.maxScreens ?? 20;
  let ringBudget = opts.maxRings ?? 14;
  let mediaCount = 0;
  let giantCount = 0;
  let mainGapIndex: ((x: number, z: number) => number) | undefined; // MAIN_ROAD_GAP 검사도 덮음
  const mainGap = (): ((x: number, z: number) => number) =>
    (mainGapIndex ??= roadGapIndex(
      { roads: L.roads.filter((r) => r.kind === 'arterial') },
      MEDIA_MAIN_GAP,
    ));
  const maxHolos = opts.maxHolos ?? 36;

  // 미건설 구역은 간판 없음. 랜드마크는 buildings가 usable을 표시한 뒤에만
  const flagged = (id: number): boolean => (faces[id] ?? []).some((f) => f.usable !== undefined);
  const crowns = new Map<string, number>();
  cat.cells.forEach((k, i) => {
    if (k.kind === 'crown' && !crowns.has(k.key)) crowns.set(k.key, i);
  });
  const crownCell = (key: string): number => crowns.get(key) ?? -1;
  const lit = L.buildings.filter(
    (b) => !isUnbuilt(b.district) && (!b.tags.landmark || flagged(b.id)),
  );
  const byHeight = [...lit].sort((a, z) => z.h - a.h);
  const anchorRng = createRng((seed ^ 0x7e4e2a11) >>> 0); // 고정 미디어 벽은 따로 된 흐름이라 뒤 배치의 rng를 밀지 않는다
  const anchorZone = (b: (typeof lit)[number]): number => zoneDelay(b.district, anchorRng);
  const anchored = placeTeheranMedia(c, lit, anchorRng, anchorZone, mainGap());
  placeCoexMedia(c, lit, anchorRng, anchorZone);
  for (const b of byHeight) {
    const rng = createRng((seed ^ Math.imul(b.seed | 0, 0x9e3779b1)) >>> 0);
    const zone = zoneDelay(b.district, rng);
    if (b.h >= 160 && giantCount < maxScreens) {
      // 대형 스크린 개수는 따로 셈(ART_DIRECTION 5.1)
      giantCount += placeScreens(
        c,
        b,
        rng,
        zone,
        Math.min(b.h >= 250 ? 2 : 1, maxScreens - giantCount),
      );
    }
    if (signForm(b) === 'cylinderTower' && b.h >= 60) {
      ringBudget -= placeRings(c, b, rng, zone, ringBudget);
    }
    const tagged = !!b.tags.mediaFace;
    if (
      !anchored.has(b.id) &&
      (tagged || mediaCount < MEDIA_MAX) &&
      b.h >= 50 &&
      districtSigns(b.district, b.zoneId).media
    ) {
      const a = signForm(b);
      if (TOWERS.has(a) || a === 'officeSlab') {
        const ok = placeMediaScreen(c, b, rng, zone, mainGap());
        if (ok && !tagged) mediaCount++;
      }
    }
  }

  for (const b of lit) {
    const rng = createRng((seed ^ Math.imul((b.seed | 0) + 17, 0x85ebca6b)) >>> 0);
    const zone = zoneDelay(b.district, rng);
    const a = signForm(b);
    const d = districtSigns(b.district, b.zoneId);
    const tower = TOWERS.has(a);
    if (d.street && (a === 'sangga' || (a === 'officeSlab' && d.shops))) {
      const sc = d.shopScale;
      const used = new Set<number>();
      shopFaces(c, b).forEach((fi, k) => {
        if (d.rows && b.h < 40) {
          const p = d.rows * (k === 0 ? 1 : 0.5);
          placeRowBands(c, b, rng, zone, fi, used, p, d.banners ? 3 : 2); // 2층 높이는 전구 줄 자리
          if (k === 0) placeDirectory(c, b, rng, zone, fi);
          if (d.alleyBlades && c.bladeCursor < ALLEY_BLADE_MAX)
            placeAlleyBlades(c, b, rng, zone, fi);
          else placeStackedBlades(c, b, rng, zone, fi, used, p);
          return;
        }
        placeBands(c, b, rng, zone, fi, (k === 0 ? 1.6 : 0.7) * sc);
        const bp = (a === 'sangga' ? 0.5 : 0.3) * (k === 0 ? 1.3 : 0.6) * sc;
        // 골목 블레이드가 양끝 블레이드를 대신하고, 상한을 넘으면 양끝 블레이드로 돌아감
        if (d.alleyBlades && c.bladeCursor < ALLEY_BLADE_MAX) placeAlleyBlades(c, b, rng, zone, fi);
        else placeBlades(c, b, rng, zone, d.bladeScale === undefined ? bp : bp * d.bladeScale, fi);
      });
      if (d.sheets && b.h < 40) {
        const srng = createRng((seed ^ Math.imul((b.seed | 0) + 29, 0x27d4eb2d)) >>> 0); // 따로 된 흐름이라 다른 간판 배치가 그대로다
        shopFaces(c, b).forEach((fi, k) => {
          placeSheets(c, b, srng, zone, fi, (d.sheets ?? 0) * (k === 0 ? 1 : 0.5));
          if (k === 0) placeMenuBoard(c, b, srng, zone, fi, opts.sidewalkH ?? 0.15, d.sheets ?? 0);
        });
      }
    } else if (d.street && a === 'officeSlab' && b.h < 40) {
      const fi = shopFaces(c, b)[0];
      if (fi !== undefined) placeBlades(c, b, rng, zone, 0.15, fi);
    }
    if (
      d.tubes &&
      (tower || a === 'officeSlab') &&
      (d.tubeScale === undefined || rng.chance(d.tubeScale)) // 기본 구역은 rng 흐름을 바꾸지 않게
    ) {
      placeTubes(c, b, rng, zone);
    }
    if (d.paint && (a === 'sangga' || b.archetype === 'brickWarehouse')) {
      placePaint(c, b, rng, zone);
    }
    if (b.h >= (d.vtextFromH ?? 20) && b.h <= 80 && d.vtext && rng.chance(0.6)) {
      for (let k = 0; k < (d.vtextCount ?? 1); k++) placeVText(c, b, rng, zone, d.vtextMinH);
    }
    if (b.tags.corp || b.tags.crown) {
      placeCrown(c, b, rng, zone, crownCell(b.tags.corp ?? b.tags.crown ?? ''), 2);
    } else if (a === 'apartmentSlab' && b.tags.complex) {
      placeCrown(c, b, rng, zone, crownCell(b.tags.complex), 1);
    } else if (d.campus && (tower || a === 'officeSlab') && b.h >= 12 && rng.chance(0.35)) {
      placeCrown(c, b, rng, zone, crownCell(campusKey(rng.pick(MAGOK_CAMPUS).name)), 1);
    } else if ((tower || a === 'officeSlab') && b.h >= 40 && rng.chance(0.3)) {
      placeCrown(c, b, rng, zone, pickCell(c, 'crown', rng), 1);
    } else if (a === 'warehouse' && rng.chance(0.25)) {
      placeCrown(c, b, rng, zone, crownCell(CARGO_CROWN.name), 1);
    }
    if (b.tags.cross)
      placeCross(c, b, rng, baseKind(b.district) === 'hillside' ? rng.range(0.62, 0.8) : zone);
  }

  const hrng = createRng(seed + 77);
  const koi = cat.byKind.koi[0] ?? -1;
  const logos = cat.byKind.logo;
  const roofs = lit
    .filter((b) => districtSigns(b.district, b.zoneId).holos && b.h >= 60 && b.h <= 220)
    .sort((a, z) => a.seed - z.seed);
  for (const b of roofs) {
    if (c.out.holos.length >= maxHolos - 3) break;
    if (!roofUsable(c, b)) continue;
    if (!hrng.chance(0.35) || logos.length === 0) continue;
    const t = topTier(b);
    if (!t) continue;
    placeHolo(c, t.x, t.z, t.y1 + b.spireH, hrng, zoneDelay(b.district, hrng), hrng.pick(logos));
  }
  if (koi >= 0) {
    const cl = L.river.centerline;
    for (const f of [0.3, 0.55, 0.8]) {
      const p = cl[Math.round(f * (cl.length - 1))];
      if (p) placeHolo(c, p.x, p.z, L.river.waterY + 14, hrng, 0.02, koi);
    }
  }
  placeStreetHolos(c, createRng(seed + 88), opts.sidewalkH ?? 0.15, cat.byKind.holo);
  placeBanners(c, createRng(seed + 99));
  thinToBudget(c, signBudget(L) - (opts.reserved ?? 0), mainGap);
  return c.out;
}

export function podiumDecks(
  pods: readonly { members: readonly number[]; y0: number; y1: number }[],
): Map<number, [number, number][]> {
  const out = new Map<number, [number, number][]>();
  for (const p of pods)
    for (const id of p.members) out.set(id, [...(out.get(id) ?? []), [p.y0, p.y1]]);
  return out;
}
