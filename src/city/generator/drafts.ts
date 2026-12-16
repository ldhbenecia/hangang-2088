import type { Rng } from '../../core/random';
import { megaName, weighted } from '../archetypes';
import { EDGE_ZONE_IDS, TEHERAN, edgeHalfX } from '../districts';
import { HALF_X, MEGA_MIN_H } from '../constants';
import { clamp, pointSegmentDistance } from '../math';
import { TALL_GROUND, TALL_H, terrainHeight } from '../river';
import type { Archetype, DistrictZone, Landmark, LandmarkId, Vec2 } from '../types';
import { MAX_SLENDER, MEGA } from './megaPlan';
import type { Lot } from './lotBook';

const HILL_OCCUPANCY_LOW = 0.8;
const HILL_OCCUPANCY_TOP = 0.05;

export interface Draft {
  lot: Lot;
  archetype: Archetype;
  w: number;
  d: number;
  h: number;
  ox: number;
  oz: number;
  jitter: number;
  corp?: string; // 실제 주인(랜드마크 정의)
  mega?: { name: string; en: string }; // 메가타워 이름과 옥상 크라운 영어 표기
  landmark?: Landmark['id'];
}

const LANDMARK_ARCHETYPE: Partial<Record<LandmarkId, Archetype>> = {
  'yongsan-apex': 'setbackTower',
  'jamsil-blade': 'taperTower',
  'yeouido-parc1': 'setbackTower',
  'namsan-mast': 'cylinderTower',
  palace: 'palaceHall',
};

export function slenderCap(w: number, d: number): number {
  return MAX_SLENDER * 0.98 * Math.sqrt(w * d);
}

const AVENUE_REACH = 110;
const HILL_TOP = 120;

const HIGHRISE_MIX: readonly (readonly [Archetype, number])[] = [
  ['setbackTower', 30],
  ['officeSlab', 20],
  ['bracedTower', 15],
  ['cantileverTower', 10],
  ['cylinderTower', 15],
  ['taperTower', 10],
];

const PODIUM_MIX: readonly (readonly [Archetype, number])[] = [
  ['officeSlab', 40],
  ['setbackTower', 25],
  ['bracedTower', 15],
  ['cantileverTower', 10],
  ['twinTower', 5],
  ['cylinderTower', 5],
];

const MEGA_BAG: Archetype[] = [
  'setbackTower',
  'setbackTower',
  'setbackTower',
  'cylinderTower',
  'cylinderTower',
  'cylinderTower',
  'bracedTower',
  'bracedTower',
  'cantileverTower',
  'taperTower',
];

function shuffle<T>(rng: Rng, arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    const t = arr[i] as T;
    arr[i] = arr[j] as T;
    arr[j] = t;
  }
  return arr;
}

function footprint(rng: Rng, a: Archetype, lw: number, ld: number): { w: number; d: number } {
  const f = rng.range(0.78, 0.92);
  switch (a) {
    case 'cylinderTower': {
      const dia = Math.min(lw, ld) * f;
      return { w: dia, d: dia };
    }
    case 'officeSlab': {
      const ratio = rng.range(2, 3);
      if (lw >= ld) {
        const w = lw * f;
        return { w, d: Math.min(w / ratio, ld * f) };
      }
      const d = ld * f;
      return { w: Math.min(d / ratio, lw * f), d };
    }
    case 'sangga':
      return { w: clamp(lw * 0.92, 8, 25), d: clamp(ld * 0.92, 8, 25) };
    case 'gosiwon':
      return { w: clamp(lw * 0.85, 8, 14), d: clamp(ld * 0.9, 8, 20) };
    case 'marketHall':
      return { w: lw * 0.98, d: ld * 0.98 };
    case 'hillHouse': {
      const s = rng.range(6, 10);
      return { w: Math.min(s * rng.range(0.9, 1.1), lw * 0.8), d: Math.min(s, ld * 0.8) }; // 필지 약 11 m: 이웃 사이 2~3 m 골목
    }
    case 'warehouse':
      return { w: lw * rng.range(0.6, 0.9), d: ld * rng.range(0.6, 0.9) };
    case 'apartmentSlab':
      return { w: Math.min(rng.range(55, 90), lw * 0.95), d: rng.range(12, 14) };
    case 'pavilion':
      return { w: lw, d: ld };
    case 'hanokRow':
      return { w: lw * 0.9, d: clamp(ld * 0.55, 6, 14) };
    case 'palaceHall':
      return { w: lw * rng.range(0.4, 0.6), d: ld * rng.range(0.3, 0.45) };
    case 'brickWarehouse':
      return { w: lw * rng.range(0.7, 0.92), d: ld * rng.range(0.7, 0.92) };
    case 'showroomBox':
      return { w: lw * rng.range(0.6, 0.85), d: ld * rng.range(0.6, 0.85) };
    default:
      return { w: lw * f, d: ld * f };
  }
}

const LOT_MARGIN = 0.05;

export function fitScale(
  w: number,
  d: number,
  rot: number,
  ox: number,
  oz: number,
  lw: number,
  ld: number,
): number {
  const c = Math.abs(Math.cos(rot));
  const sn = Math.abs(Math.sin(rot));
  const ex = w * c + d * sn;
  const ez = w * sn + d * c;
  const ax = lw - 2 * Math.abs(ox) - 2 * LOT_MARGIN;
  const az = ld - 2 * Math.abs(oz) - 2 * LOT_MARGIN;
  return Math.max(0, Math.min(1, ax / ex, az / ez));
}

export function draftsFor(zone: DistrictZone, zoneLots: Lot[], rng: Rng): Draft[] {
  const drafts: Draft[] = [];
  for (const lot of zoneLots) {
    const def = lot.landmark;
    if (!def?.fallback) continue;
    drafts.push({
      lot,
      archetype: def.fallback,
      w: def.w * 0.98,
      d: def.d * 0.98,
      h: def.h,
      ox: 0,
      oz: 0,
      jitter: 0,
      landmark: def.id,
      ...(def.corp ? { corp: def.corp } : {}),
    });
  }
  zoneLots.forEach((lot, i) => {
    if (!lot.plazaWall) return;
    // 난수를 쓰지 않아 종로의 다른 필지 높이가 그대로다. 궁(6~18 m)보다 높지만 광장을 누르지 않는 중층
    drafts.push({
      lot,
      archetype: 'lowOffice',
      w: lot.obb.hw * 2 - 1,
      d: lot.obb.hd * 2 - 1,
      h: [26, 32, 34, 30][i % 4] as number,
      ox: 0,
      oz: 0,
      jitter: 0,
    });
  });
  const lots = zoneLots.filter((l) => !l.landmark && !l.plazaWall);
  const H = zone.heights;
  const jitterable =
    zone.kind === 'sangga' ||
    zone.kind === 'hillside' ||
    zone.kind === 'nightlife' ||
    zone.kind === 'oldtown';
  const make = (lot: Lot, archetype: Archetype, h: number, extra: Partial<Draft> = {}): Draft => {
    const lw = lot.obb.hw * 2;
    const ld = lot.obb.hd * 2;
    let { w, d } = footprint(rng, archetype, lw, ld);
    const ox = jitterable ? rng.range(-1, 1) * Math.max(0, (lw - w) / 2 - 1) * 0.6 : 0;
    const oz = jitterable ? rng.range(-1, 1) * Math.max(0, (ld - d) / 2 - 1) * 0.6 : 0;
    const jitter = jitterable ? rng.range(-4, 4) * (Math.PI / 180) : 0;
    const s = fitScale(w, d, jitter, ox, oz, lw, ld);
    w *= s;
    d *= s;
    let hh = extra.mega ? h : Math.min(h, slenderCap(w, d));
    if (hh > TALL_H && terrainHeight(lot.obb.x, lot.obb.z) > TALL_GROUND) hh = TALL_H; // 높은 건물은 낮은 땅에만
    return { lot, archetype, w, d, h: hh, ox, oz, jitter, ...extra };
  };

  const drafter = ZONE_DRAFTERS[zone.id] ?? DRAFTERS[zone.kind];
  if (!drafter) throw new Error(`layout generator does not support zone kind ${zone.kind}`);
  drafter({ zone, lots, rng, H, drafts, make });
  return EDGE_ZONE_IDS.has(zone.id) ? edgeFade(drafts, zone, rng) : drafts;
}

// 0이면 지도 끝 60 m 밖, 1이면 그보다 EDGE_FADE m 안쪽
export const EDGE_FADE = 240;
export function edgeFactor(x: number, half: number = HALF_X): number {
  return clamp((half + 60 - Math.abs(x)) / EDGE_FADE, 0, 1);
}

// 확장한 끝 구역: 단지(블록)마다 층수 띠와 방향을 달리하고, 지도 끝으로 갈수록 낮추고 비워 안개에 묻히게 한다
function edgeFade(drafts: Draft[], zone: DistrictZone, rng: Rng): Draft[] {
  const apt = zone.kind === 'apartment';
  const band = new Map<number, { s: number; yaw: number }>();
  const out: Draft[] = [];
  const half = edgeHalfX(zone.id);
  const ragged = half > HALF_X; // 지도 끝 너머 줄은 블록마다 끝을 0/40/80 m 당겨 자로 자른 듯 끊기지 않게 한다
  for (const d of drafts) {
    let b = band.get(d.lot.blockId);
    if (!b) {
      b = {
        s: apt ? rng.pick([0.6, 0.8, 1, 1]) : 1,
        yaw: apt ? rng.range(-14, 14) * (Math.PI / 180) : 0,
      };
      band.set(d.lot.blockId, b);
    }
    const f = edgeFactor(d.lot.obb.x, half);
    const cut = ragged ? ((d.lot.blockId * 7) % 3) * 40 : 0;
    if (Math.abs(d.lot.obb.x) > half - 10 - cut) continue; // 경계 밖 필지는 비워 블록 판도 남기지 않는다
    const lw = d.lot.obb.hw * 2;
    const ld = d.lot.obb.hd * 2;
    const s = fitScale(d.w, d.d, d.jitter + b.yaw, d.ox, d.oz, lw, ld);
    const h = Math.max(zone.heights.min, d.h * b.s * (0.5 + 0.5 * f));
    const slab = d.archetype === 'apartmentSlab';
    out.push({
      ...d,
      w: d.w * s,
      d: d.d * s,
      jitter: d.jitter + b.yaw,
      h: slab ? Math.round(h / 2.8) * 2.8 : h, // 판상형은 층수(2.8 m)에 맞춘다
    });
  }
  return out;
}

function sanggaHeight(rng: Rng): number {
  return 4.2 + 3.3 * (rng.int(4, 9) - 1);
}

interface DraftCtx {
  zone: DistrictZone;
  lots: Lot[];
  rng: Rng;
  H: DistrictZone['heights'];
  drafts: Draft[];
  make: (lot: Lot, archetype: Archetype, h: number, extra?: Partial<Draft>) => Draft;
}

function megacoreDrafts({ zone, lots, rng, drafts, make }: DraftCtx): void {
  const plan = MEGA[zone.id];
  const peak = plan?.peak ?? zone.origin;
  const bag = shuffle(rng, [...MEGA_BAG]);
  let megaNo = 0;
  for (const lot of lots) {
    const tw = lot.tower;
    if (!tw) continue;
    const mega = tw.h >= MEGA_MIN_H;
    const a: Archetype =
      tw.tier === 0 && plan
        ? (LANDMARK_ARCHETYPE[plan.landmark] ?? 'setbackTower')
        : mega
          ? (bag[megaNo % bag.length] as Archetype)
          : tw.h < 120
            ? weighted<Archetype>(rng, PODIUM_MIX)
            : weighted<Archetype>(rng, HIGHRISE_MIX);
    const extra: Partial<Draft> = {};
    if (mega) extra.mega = megaName(zone, megaNo++);
    if (tw.tier === 0 && plan) extra.landmark = plan.landmark;
    const w = lot.obb.hw * 2 * 0.96;
    const d = lot.obb.hd * 2 * 0.96;
    drafts.push({ lot, archetype: a, w, d, h: tw.h, ox: 0, oz: 0, jitter: 0, ...extra });
  }
  for (const lot of lots) {
    if (lot.tower) continue;
    if (rng.chance(0.3)) continue;
    const a = weighted<Archetype>(rng, PODIUM_MIX);
    const dist = Math.hypot(lot.obb.x - peak.x, lot.obb.z - peak.z);
    const fall = 1 - 0.5 * clamp(dist / 700, 0, 1);
    drafts.push(make(lot, a, rng.range(40, 110) * fall));
  }
}

function corridorDrafts({ lots, rng, H, drafts, make }: DraftCtx): void {
  const [ta, tb] = TEHERAN;
  const onAvenue = (l: Lot): boolean => pointSegmentDistance(l.obb, ta, tb) < AVENUE_REACH;
  for (const lot of lots) {
    if (lot.media) {
      const h = Math.min(rng.range(120, H.tallMax), slenderCap(lot.obb.hw * 2, lot.obb.hd * 2));
      drafts.push({
        lot,
        archetype: 'mediaSlab',
        w: lot.obb.hw * 1.96,
        d: lot.obb.hd * 1.96,
        h,
        ox: 0,
        oz: 0,
        jitter: 0,
      });
      continue;
    }
    if (rng.chance(0.06)) continue;
    if (onAvenue(lot)) {
      const a = weighted<Archetype>(rng, [
        ['officeSlab', 40],
        ['setbackTower', 30],
        ['bracedTower', 15],
        ['cantileverTower', 15],
      ]);
      drafts.push(make(lot, a, rng.range(120, H.tallMax)));
    } else {
      const a = weighted<Archetype>(rng, [
        ['sangga', 70],
        ['officeSlab', 30],
      ]);
      drafts.push(make(lot, a, a === 'sangga' ? sanggaHeight(rng) : rng.range(H.min, H.max)));
    }
  }
}

function oldtownDrafts({ lots, rng, H, drafts, make }: DraftCtx): void {
  const tallBlocks = new Set<number>();
  for (const lot of lots) {
    if (rng.chance(0.1)) continue;
    const a = weighted<Archetype>(rng, [
      ['lowOffice', 50],
      ['sangga', 30],
      ['hanokRow', 20],
    ]);
    let h =
      a === 'hanokRow'
        ? rng.range(4, 8)
        : a === 'sangga'
          ? Math.min(H.max, sanggaHeight(rng))
          : rng.range(18, H.max);
    if (a === 'lowOffice' && !tallBlocks.has(lot.blockId) && rng.chance(H.tallShare)) {
      tallBlocks.add(lot.blockId);
      h = rng.range(40, H.tallMax);
    }
    drafts.push(make(lot, a, h));
  }
}

function palaceDrafts({ lots, H, drafts }: DraftCtx): void {
  for (const lot of lots) {
    const w = lot.obb.hw * 2 * 0.98;
    const d = lot.obb.hd * 2 * 0.98;
    const h = lot.tower?.h ?? H.min;
    drafts.push({ lot, archetype: 'palaceHall', w, d, h, ox: 0, oz: 0, jitter: 0 });
  }
}

function brickDrafts({ lots, rng, H, drafts, make }: DraftCtx): void {
  for (const lot of lots) {
    if (rng.chance(0.1)) continue;
    const a = weighted<Archetype>(rng, [
      ['brickWarehouse', 70],
      ['sangga', 15],
      ['officeSlab', 15],
    ]);
    const h =
      a === 'brickWarehouse'
        ? rng.range(H.min, H.max)
        : a === 'sangga'
          ? Math.min(H.max, sanggaHeight(rng))
          : rng.range(40, H.tallMax);
    drafts.push(make(lot, a, h));
  }
}

function showroomDrafts({ lots, rng, H, drafts, make }: DraftCtx): void {
  for (const lot of lots) {
    if (rng.chance(0.1)) continue;
    const a = weighted<Archetype>(rng, [
      ['showroomBox', 50],
      ['officeSlab', 30],
      ['setbackTower', 20],
    ]);
    drafts.push(
      make(lot, a, a === 'showroomBox' ? rng.range(H.min, H.max) : rng.range(30, H.tallMax)),
    );
  }
}

// 고른 격자에 비슷한 높이가 늘어서지 않게: 봉우리 한두 곳에서 가장 높고 바깥으로 낮아지며, 블록 단위로 저층과 빈터를 섞는다
const MIDTOWN_OPEN = 0.04; // 빈 블록(광장, 공원) 비율, 필지가 MIDTOWN_OPEN_MIN개 넘는 구역만
const MIDTOWN_OPEN_MIN = 120;
const MIDTOWN_LOW = 0.22; // 봉우리에서 먼 블록 중 저층 블록 비율

function midtownPeaks(lots: readonly Lot[], rng: Rng): { c: Vec2; r: number }[] {
  if (lots.length === 0) return [];
  const xs = lots.map((l) => l.obb.x);
  const zs = lots.map((l) => l.obb.z);
  const span = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs));
  const r = clamp(span * 0.28, 160, 520); // m
  const first = rng.pick(lots).obb;
  const peaks = [{ c: { x: first.x, z: first.z }, r }];
  if (span > 900) {
    const far = lots.filter((l) => Math.hypot(l.obb.x - first.x, l.obb.z - first.z) > span * 0.45);
    if (far.length > 0) {
      const o = rng.pick(far).obb;
      peaks.push({ c: { x: o.x, z: o.z }, r: r * 0.75 });
    }
  }
  return peaks;
}

function midtownDrafts({ lots, rng, H, drafts, make }: DraftCtx): void {
  const peaks = midtownPeaks(lots, rng);
  const near = (l: Lot): number =>
    peaks.reduce((m, p) => {
      const d = Math.hypot(l.obb.x - p.c.x, l.obb.z - p.c.z) / p.r;
      return Math.max(m, Math.exp(-d * d));
    }, 0);
  const open = lots.length > MIDTOWN_OPEN_MIN ? MIDTOWN_OPEN : 0;
  const blockMode = new Map<number, number>(); // 0 빈터, 1 저층, 2 보통
  for (const lot of lots) {
    const f = near(lot);
    let mode = blockMode.get(lot.blockId);
    if (mode === undefined) {
      const u = rng.next();
      mode = u < open ? 0 : f < 0.5 && u < open + MIDTOWN_LOW ? 1 : 2;
      blockMode.set(lot.blockId, mode);
    }
    if (mode === 0 || rng.chance(0.08)) continue;
    if (mode === 1) {
      const a = weighted<Archetype>(rng, [
        ['sangga', 50],
        ['lowOffice', 40],
        ['showroomBox', 10],
      ]);
      drafts.push(make(lot, a, a === 'sangga' ? sanggaHeight(rng) : rng.range(9, 22)));
      continue;
    }
    const a = weighted<Archetype>(rng, [
      ['officeSlab', 45 - 20 * f],
      ['setbackTower', 25 + 20 * f],
      ['bracedTower', 8 + 10 * f],
      ['sangga', 14 * (1 - f)],
      ['lowOffice', 8 * (1 - f)],
    ]);
    if (a === 'sangga') {
      drafts.push(make(lot, a, sanggaHeight(rng)));
      continue;
    }
    const base = H.min + (H.max - H.min) * (0.1 + 0.9 * f);
    let h = clamp(base * rng.range(0.75, 1.25), Math.min(H.min, 14), H.max);
    if (f > 0.6 && rng.chance(H.tallShare * 2)) h = Math.min(h * 1.5, H.tallMax);
    if (a === 'lowOffice') h = Math.min(h, 24);
    drafts.push(make(lot, a, h));
  }
}

function sanggaDrafts({ zone, lots, rng, H, drafts, make }: DraftCtx): void {
  for (const lot of lots) {
    if (rng.chance(zone.kind === 'nightlife' ? 0.05 : 0.15)) continue;
    const a = weighted<Archetype>(rng, [
      ['sangga', 85],
      ['officeSlab', 10],
      ['cylinderTower', 5],
    ]);
    const h =
      a === 'officeSlab'
        ? rng.range(Math.max(40, H.max), H.tallMax)
        : a === 'cylinderTower'
          ? rng.range(15, 30)
          : Math.min(H.max, sanggaHeight(rng));
    drafts.push(make(lot, a, h));
  }
}

// 노량진 고시촌: 상가 골목 사이로 작은 창이 촘촘한 좁고 높은 고시원 빌딩
function gosichonDrafts({ lots, rng, H, drafts, make }: DraftCtx): void {
  for (const lot of lots) {
    if (rng.chance(0.1)) continue;
    const a = rng.chance(H.tallShare) ? 'gosiwon' : rng.chance(0.12) ? 'officeSlab' : 'sangga';
    const h =
      a === 'gosiwon'
        ? rng.range(H.max * 0.55, H.max)
        : a === 'officeSlab'
          ? rng.range(H.max, H.tallMax)
          : Math.min(H.max, sanggaHeight(rng));
    drafts.push(make(lot, a, h));
  }
}

function apartmentDrafts({ lots, rng, H, drafts, make }: DraftCtx): void {
  const fMin = Math.ceil(H.min / 2.8);
  const fMax = Math.floor(H.max / 2.8);
  for (const lot of lots) {
    if (rng.chance(0.1)) {
      drafts.push(make(lot, 'sangga', 4.2 + 3.3 * rng.int(1, 2)));
      continue;
    }
    const gap = lot.rowGap ?? lot.obb.hd * 2 - 13; // 다음 줄까지 간격. 줄 간격 ≥ 0.8 × 높이(SEOUL.md 4.2)
    const fGap = Math.floor(gap / 0.8 / 2.8);
    const fTop = Math.min(Math.floor(H.tallMax / 2.8), fGap);
    const want = rng.chance(H.tallShare)
      ? Math.round(rng.int(fMin, fMax) * 1.2)
      : rng.int(fMin, fMax);
    if (fTop < 5) {
      drafts.push(make(lot, 'sangga', 4.2 + 3.3 * rng.int(1, 2)));
      continue;
    }
    const floors = Math.min(fTop, want);
    drafts.push(make(lot, 'apartmentSlab', floors * 2.8));
  }
}

function campusDrafts({ lots, rng, H, drafts, make }: DraftCtx): void {
  for (const lot of lots) {
    if (rng.chance(0.3)) continue;
    drafts.push(
      make(
        lot,
        'lowOffice',
        rng.chance(H.tallShare) ? rng.range(H.max, H.tallMax) : rng.range(H.min, H.max),
      ),
    );
  }
}

// 쇠락한 공업 지대: 블록마다 공터(고물 야적장), 저층 무허가 상가, 철공소·창고 중 하나. 구역 가운데 큰 필지 몇 곳에 짓다 만 골조
const SKELETONS = 2;
const SKELETON_GAP = 300; // m, 골조끼리 떨어진 거리
const SKELETON_REACH = 550; // m, 구역 원점에서. 지도 끝이 아니라 조감 가운데에 서게
const YARD_BLOCKS = 0.08;
const SHACK_BLOCKS = 0.25;

function industrialDrafts({ zone, lots, rng, H, drafts, make }: DraftCtx): void {
  const frames: Lot[] = [];
  const near = (l: Lot): number => Math.hypot(l.obb.x - zone.origin.x, l.obb.z - zone.origin.z);
  const big = lots
    .filter((l) => Math.min(l.obb.hw, l.obb.hd) >= 11 && near(l) < SKELETON_REACH)
    .sort((a, b) => b.obb.hw * b.obb.hd - a.obb.hw * a.obb.hd);
  for (const l of big) {
    if (frames.length >= SKELETONS) break;
    const far = frames.every(
      (f) => Math.hypot(f.obb.x - l.obb.x, f.obb.z - l.obb.z) > SKELETON_GAP,
    );
    if (far) frames.push(l);
  }
  const blockMode = new Map<number, number>(); // 0 공터, 1 저층 상가, 2 철공소·창고
  for (const lot of lots) {
    if (frames.includes(lot)) {
      drafts.push(make(lot, 'skeleton', rng.range(H.tallMax * 0.7, H.tallMax)));
      continue;
    }
    let mode = blockMode.get(lot.blockId);
    if (mode === undefined) {
      const u = rng.next();
      mode = u < YARD_BLOCKS ? 0 : u < YARD_BLOCKS + SHACK_BLOCKS ? 1 : 2;
      blockMode.set(lot.blockId, mode);
    }
    if (mode === 0 || rng.chance(0.05)) continue;
    if (mode === 1) drafts.push(make(lot, 'sangga', 4.2 + 3.3 * rng.int(1, 3)));
    else drafts.push(make(lot, 'warehouse', rng.range(H.min, H.max)));
  }
}

// 데이터센터 벨트: 큰 필지마다 창 없는 서버 블록, 몇 블록은 낮은 변전 설비
const SUBSTATION_BLOCKS = 0.12;

function datacenterDrafts({ lots, rng, H, drafts, make }: DraftCtx): void {
  const substation = new Map<number, boolean>();
  for (const lot of lots) {
    let sub = substation.get(lot.blockId);
    if (sub === undefined) substation.set(lot.blockId, (sub = rng.chance(SUBSTATION_BLOCKS)));
    if (rng.chance(0.05)) continue;
    drafts.push(make(lot, 'serverBlock', sub ? rng.range(5, 8) : rng.range(H.min, H.max)));
  }
}

// tallShare가 있는 산동네(관악)는 비탈 위까지 빽빽하게, 일부는 5층 캡슐 더미로 쌓는다(산동네는 5층까지). 없으면(이태원) 난수 소비가 예전과 같다
function hillsideDrafts({ lots, rng, H, drafts, make }: DraftCtx): void {
  const stacked = H.tallShare > 0;
  for (const lot of lots) {
    const up = clamp(terrainHeight(lot.obb.x, lot.obb.z) / HILL_TOP, 0, 1);
    const occupancy = stacked
      ? 0.92 - 0.5 * up
      : HILL_OCCUPANCY_LOW * Math.pow(1 - up, 2.2) + HILL_OCCUPANCY_TOP;
    if (!rng.chance(occupancy)) continue;
    const pile = stacked && rng.chance(H.tallShare);
    drafts.push(make(lot, 'hillHouse', 2.7 * (pile ? 5 : rng.int(2, 4))));
  }
}

function riversideDrafts({ lots, rng, drafts, make }: DraftCtx): void {
  for (const lot of lots) drafts.push(make(lot, 'pavilion', rng.range(3, 8)));
}

const ZONE_DRAFTERS: Readonly<Record<string, (c: DraftCtx) => void>> = { dongjak: gosichonDrafts };

const DRAFTERS: Partial<Record<DistrictZone['kind'], (c: DraftCtx) => void>> = {
  megacore: megacoreDrafts,
  corridor: corridorDrafts,
  oldtown: oldtownDrafts,
  palace: palaceDrafts,
  brick: brickDrafts,
  showroom: showroomDrafts,
  midtown: midtownDrafts,
  sangga: sanggaDrafts,
  nightlife: sanggaDrafts,
  apartment: apartmentDrafts,
  campus: campusDrafts,
  industrial: industrialDrafts,
  datacenter: datacenterDrafts,
  hillside: hillsideDrafts,
  riverside: riversideDrafts,
  park: () => {},
};
