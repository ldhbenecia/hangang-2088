import type { Rng } from '../core/random';
import type { NeonName } from '../core/palette';
import {
  buildingContaining,
  surfaceHeight,
  type BuildingFace,
  type BuildingSpec,
} from '../city/layout';
import {
  FACADE,
  OPPOSITE,
  baseArchetype,
  faceRole,
  windowStyle,
  type BaseArchetype,
} from '../buildings/params';
import { signForm } from './districtRules';
import { firstHit, type Solid } from './solids';
import {
  Anim,
  BLADE_CLEARANCE,
  EDGE_IN,
  TIER_MARGIN,
  WALL_GAP,
  animFor,
  cellColor,
  insideFace,
  pickCell,
  reserve,
  tryWallSign,
  usable,
  wallVolume,
  type Ctx,
  type FlatSign,
  type Rect,
  type SignFace,
} from './signBase';

export const ALLEY_BLADE_MAX = 600; // 도시 전체 상한

export const ALLEY_BLADE_STEP: readonly [number, number] = [3, 4];
const ALLEY_BLADE_COLORS: readonly NeonName[] = [
  'neonCyan',
  'neonMagenta',
  'neonOrange',
  'neonWhite',
];

// 홍대: 3~4 m 간격, 이웃 열은 층 슬롯을 번갈아 써 글자가 겹치지 않음
const ALLEY_SLOTS = 4;
export function placeAlleyBlades(
  c: Ctx,
  b: BuildingSpec,
  rng: Rng,
  zone: number,
  fi: number,
): void {
  const f = c.faces[b.id]?.[fi];
  if (!f || f.width < 6 || !usable(f)) return;
  const base = b.baseY + b.groundFloorH;
  const span = f.width / 2 - EDGE_IN - 0.8;
  let k = rng.int(0, 1);
  for (
    let uc = -span + rng.range(0, 1);
    uc <= span;
    uc += rng.range(ALLEY_BLADE_STEP[0], ALLEY_BLADE_STEP[1]), k++
  ) {
    for (let slot = k % 2; slot < ALLEY_SLOTS; slot += 2) {
      if (c.bladeCursor >= ALLEY_BLADE_MAX) return;
      placeAlleyBlade(c, b, rng, zone, fi, f, uc, base + slot * 2 * b.floorH);
    }
  }
}

function claimBlade(
  c: Ctx,
  b: BuildingSpec,
  fi: number,
  f: BuildingFace,
  uc: number,
  y0: number,
  h: number,
  w: number,
): { r: Rect; vol: Solid } | null {
  const r: Rect = { u0: uc - 0.1, u1: uc + 0.1, y0, y1: y0 + h };
  if (!insideFace(f, r.u0, r.u1, r.y0, r.y1)) return null;
  const g0 = WALL_GAP.blade;
  const vol = wallVolume(f, b, r.u0, r.u1, r.y0, r.y1, 0.02, g0 + w);
  if (firstHit(c.L, wallVolume(f, b, r.u0, r.u1, r.y0, r.y1, 0.02, g0 + w + BLADE_CLEARANCE)))
    // 끝이 옆 벽에 닿기만 해도 실패
    return null;
  if (!reserve(c, b.id, fi, r)) return null;
  return { r, vol };
}

function pushBlade(
  c: Ctx,
  b: BuildingSpec,
  fi: number,
  f: BuildingFace,
  uc: number,
  w: number,
  h: number,
  claim: { r: Rect; vol: Solid },
  props: Pick<FlatSign, 'cell' | 'color' | 'anim' | 'zone' | 'seed' | 'dim'>,
): void {
  const { r, vol } = claim;
  const out = WALL_GAP.blade + w / 2;
  c.out.flats.push({
    kind: 'blade',
    building: b.id,
    face: fi,
    x: f.center.x + f.tangent.x * uc + f.normal.x * out,
    y: r.y0 + h / 2,
    z: f.center.z + f.tangent.z * uc + f.normal.z * out,
    nx: f.tangent.x,
    nz: f.tangent.z,
    w,
    h,
    ...props,
    doubleSided: true,
    ...r,
    vol,
  });
}

function placeAlleyBlade(
  c: Ctx,
  b: BuildingSpec,
  rng: Rng,
  zone: number,
  fi: number,
  f: BuildingFace,
  uc: number,
  slotY: number,
): void {
  const y0 = slotY + 0.5;
  const h = Math.min(rng.range(2, 6), b.floorH * 2 - 0.9, f.y1 - TIER_MARGIN - y0);
  if (h < 2) return;
  const w = rng.range(0.6, 1);
  const claim = claimBlade(c, b, fi, f, uc, y0, h, w);
  if (!claim) return;
  const blades = c.cat.byKind.blade;
  const cell = blades.length
    ? (blades[(c.bladeCursor * coprimeStride(blades.length)) % blades.length] ?? -1)
    : -1;
  c.bladeCursor++;
  pushBlade(c, b, fi, f, uc, w, h, claim, {
    cell,
    color: rng.pick(ALLEY_BLADE_COLORS),
    anim: animFor(rng, 0.04),
    zone,
    seed: rng.int(0, 1e6),
  });
}

// 이웃을 건너뛰며 모든 인덱스를 한 번씩 도는 보폭
export function coprimeStride(n: number): number {
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  return [7, 5, 3, 2].find((k) => k < n && gcd(k, n) === 1) ?? 1;
}

export function shopFaces(c: Pick<Ctx, 'faces' | 'roadGap'>, b: BuildingSpec): number[] {
  const faces = c.faces[b.id] ?? [];
  const front = faces.findIndex((f) => f.street && f.tier === 0 && f.stack === 0);
  const fr = faces[front];
  if (!fr) return [];
  const out = [front];
  faces.forEach((f, fi) => {
    if (fi === front || f.tier !== 0 || f.stack !== 0) return;
    const near = c.roadGap(f.center.x + f.normal.x * 2, f.center.z + f.normal.z * 2) < 6;
    if (near || f.side === OPPOSITE[fr.side]) out.push(fi);
  });
  return out;
}

// 이미 쓴 셀이면 풀에서 다음 셀로 넘긴다(rng를 더 부르지 않아 뒤 배치가 그대로다)
function distinctCell(pool: readonly number[], cell: number, used: Set<number>): number {
  let i = pool.indexOf(cell);
  for (let k = 0; i >= 0 && k < pool.length && used.has(pool[i] ?? -1); k++)
    i = (i + 1) % pool.length;
  const out = i >= 0 ? (pool[i] ?? cell) : cell;
  used.add(out);
  return out;
}

export function placeBands(
  c: Ctx,
  b: BuildingSpec,
  rng: Rng,
  zone: number,
  fi: number,
  pScale: number,
): void {
  const f = c.faces[b.id]?.[fi];
  if (!f) return;
  const isSangga = signForm(b) === 'sangga';
  const top = Math.min(6, b.floors);
  const p = (isSangga ? 0.3 : 0.15) * pScale;
  const used = new Set<number>(); // 한 벽에 같은 가게가 두 번 붙지 않게
  for (let floor = 2; floor <= top; floor++) {
    if (!rng.chance(p)) continue;
    const h = rng.range(1.0, 1.6);
    const fy0 = b.baseY + b.groundFloorH + (floor - 2) * b.floorH;
    const y0 = fy0 + 0.25;
    const span = f.width - 2 * EDGE_IN;
    const w = Math.min(span, f.width * rng.range(0.6, 0.95));
    const pair = rng.chance(0.3) && w > 8;
    const uStart = rng.range(-span / 2, span / 2 - w);
    const parts: [number, number][] = pair
      ? [
          [uStart, uStart + w / 2 - 0.15],
          [uStart + w / 2 + 0.15, uStart + w],
        ]
      : [[uStart, uStart + w]];
    for (const [u0, u1] of parts) {
      const cell = distinctCell(c.cat.byKind.band, pickCell(c, 'band', rng), used);
      tryWallSign(c, b, fi, 'band', { u0, u1, y0, y1: y0 + h }, WALL_GAP.band, 0.15, {
        cell,
        color: cellColor(c, cell, 'neonOrange'),
        anim: animFor(rng, 0.045),
        zone,
        seed: rng.int(0, 1e6),
      });
    }
  }
}

export function placeBlades(
  c: Ctx,
  b: BuildingSpec,
  rng: Rng,
  zone: number,
  p: number,
  fi: number,
): void {
  const f = c.faces[b.id]?.[fi];
  if (!f || f.width < 6 || !usable(f)) return;
  for (const end of [-1, 1]) {
    if (!rng.chance(p)) continue;
    const w = rng.range(0.9, 1.6);
    const y0 = b.baseY + b.groundFloorH + 0.4;
    const h = Math.min(rng.range(4, 14), f.y1 - TIER_MARGIN - y0);
    if (h < 4) continue;
    const uc = end * (f.width / 2 - EDGE_IN - 0.1);
    const claim = claimBlade(c, b, fi, f, uc, y0, h, w);
    if (!claim) continue;
    const cell = pickCell(c, 'blade', rng);
    pushBlade(c, b, fi, f, uc, w, h, claim, {
      cell,
      color: cellColor(c, cell, 'neonRed'),
      anim: animFor(rng, 0),
      zone,
      seed: rng.int(0, 1e6),
    });
  }
}

const TUBE_COLORS: readonly NeonName[] = [
  'neonRed',
  'neonOrange',
  'neonRed',
  'neonOrange',
  'neonAmber',
];

export function placeTubes(c: Ctx, b: BuildingSpec, rng: Rng, zone: number): void {
  const faces = c.faces[b.id] ?? [];
  let placed = 0;
  const maxTubes = b.h > 150 ? 4 : 2;
  faces.forEach((f, fi) => {
    if (placed >= maxTubes || f.shape === 'cylinder' || !usable(f)) return;
    const tierH = f.y1 - f.y0;
    if (tierH < 14 + 2 * TIER_MARGIN || f.width < 8) return;
    if (!rng.chance(f.street ? 0.75 : 0.3)) return;
    const len = Math.min(60, tierH - 2 * TIER_MARGIN) * rng.range(0.55, 1);
    if (len < 10) return;
    const radius = rng.range(0.075, 0.15);
    const end = rng.chance(0.5) ? -1 : 1;
    const uc = end * (f.width / 2 - EDGE_IN - radius);
    const y0 = f.y0 + TIER_MARGIN + rng.range(0, tierH - 2 * TIER_MARGIN - len);
    const r: Rect = { u0: uc - radius, u1: uc + radius, y0, y1: y0 + len };
    if (!insideFace(f, r.u0, r.u1, r.y0, r.y1)) return;
    const gap = 0.15 + radius;
    const vol = wallVolume(f, b, r.u0, r.u1, r.y0, r.y1, 0.02, gap + radius);
    if (firstHit(c.L, vol) || !reserve(c, b.id, fi, r)) return;
    placed++;
    c.out.tubes.push({
      building: b.id,
      face: fi,
      x: f.center.x + f.tangent.x * uc + f.normal.x * gap,
      z: f.center.z + f.tangent.z * uc + f.normal.z * gap,
      y0: r.y0,
      y1: r.y1,
      radius,
      color: rng.pick(TUBE_COLORS),
      anim: rng.chance(0.15) ? Anim.fill : rng.chance(0.03) ? Anim.flicker : Anim.none,
      zone,
      seed: rng.int(0, 1e6),
      vol,
    });
  });
}

export function placeVText(c: Ctx, b: BuildingSpec, rng: Rng, zone: number, minH = 18): void {
  const faces = c.faces[b.id] ?? [];
  const front = faces.find((f) => f.street && f.tier === 0 && f.stack === 0);
  if (!front) return;
  const sides = faces
    .map((f, fi) => ({ f, fi }))
    .filter(
      ({ f }) =>
        f.tier === 0 &&
        f.stack === 0 &&
        Math.abs(f.normal.x * front.normal.x + f.normal.z * front.normal.z) < 0.5,
    );
  if (!sides.length) return;
  const { f, fi } = rng.pick(sides);
  const cell = pickCell(c, 'vtext', rng);
  const n = Math.max(3, c.cat.cells[cell]?.chars ?? 4);
  let w = rng.range(3, 6);
  let h = w * n * 1.08;
  if (h < minH) {
    w = minH / (n * 1.08);
    h = minH;
  }
  if (w > 6 || h > 45) return;
  const top = f.y1 - TIER_MARGIN;
  const y0 = Math.max(f.y0 + TIER_MARGIN, b.baseY + 6, top - h - rng.range(0, 4));
  if (y0 + h > top) return;
  const toward = Math.sign(f.tangent.x * front.normal.x + f.tangent.z * front.normal.z) || 1;
  const uc = toward * (f.width / 2 - EDGE_IN - w / 2 - rng.range(0, 1.5));
  tryWallSign(
    c,
    b,
    fi,
    'vtext',
    { u0: uc - w / 2, u1: uc + w / 2, y0, y1: y0 + h },
    WALL_GAP.vtext,
    0.2,
    {
      cell,
      color: cellColor(c, cell, 'neonRed'),
      anim: rng.chance(0.04) ? Anim.flicker : Anim.none,
      zone,
      seed: rng.int(0, 1e6),
    },
  );
}

const PAINT_CHANCE = 0.85;
export const PAINT_PAD_X = 1.15;
export const PAINT_RISE = 2.0;
export const PAINT_BELOW = 0.2;
export const PAINT_ROAD_GAP = 14;

// 성수: 창고 벽 큰 페인트 글씨. buildings의 blank가 없으면 같은 규칙으로 계산
function isBlank(f: SignFace, b: BuildingSpec, base: BaseArchetype): boolean {
  return f.blank ?? windowStyle(base, faceRole(b, f.side), b.seed).type === FACADE.plain;
}

export function placePaint(c: Ctx, b: BuildingSpec, rng: Rng, zone: number): void {
  if (!rng.chance(PAINT_CHANCE)) return;
  const base = baseArchetype(b);
  const blank = (c.faces[b.id] ?? [])
    .map((f, fi) => ({ f, fi }))
    .filter(
      ({ f }) =>
        f.tier === 0 &&
        f.stack === 0 &&
        f.shape !== 'cylinder' &&
        isBlank(f, b, base) &&
        f.side !== b.tags.mediaFace &&
        c.roadGap(f.center.x + f.normal.x * 2, f.center.z + f.normal.z * 2) < PAINT_ROAD_GAP,
    )
    .sort((p, q) => q.f.width - p.f.width);
  const pick = blank[0];
  if (!pick) return;
  const { f, fi } = pick;
  const span = f.width - 2 * EDGE_IN; // SEOUL.md 4.3 brick
  const w = Math.min(18, span * 0.8);
  if (w < 5) return;
  const y0 = b.baseY + b.groundFloorH + rng.range(0.6, 1.4);
  const room = (f.y1 - TIER_MARGIN - y0) / (PAINT_RISE - PAINT_BELOW); // 낮은 창고에서도 위 조명이 벽에 남게
  const h = Math.min(3, Math.max(1.4, w / 5), room);
  if (h < 1.2) return;
  const uc = rng.range(-(span - w) / 2, (span - w) / 2);
  const cell = pickCell(c, 'paint', rng);
  if (cell < 0) return;
  // 조명과 여백까지 포함한 셰이더 쿼드 전체를 검사하고 예약한다
  const pw = (w * PAINT_PAD_X) / 2;
  const s = tryWallSign(
    c,
    b,
    fi,
    'band',
    { u0: uc - pw, u1: uc + pw, y0: y0 - PAINT_BELOW * h, y1: y0 + (PAINT_RISE - PAINT_BELOW) * h },
    WALL_GAP.band,
    0.15,
    { cell, color: 'neonAmber', anim: Anim.none, zone, seed: rng.int(0, 1e6) },
  );
  if (!s) return;
  // 필드는 글씨 자체 기준으로 되돌린다(buildPaint가 읽음)
  Object.assign(s, {
    wash: true,
    w,
    h,
    u0: uc - w / 2,
    u1: uc + w / 2,
    y0,
    y1: y0 + h,
    y: y0 + h / 2,
  });
}

// 줄지은 간판은 다 켜 두면 벽이 하얗게 뜬다: 켜짐, 반쯤 나감, 꺼짐. seed로 정해 rng 흐름을 바꾸지 않는다
export function rowDim(seed: number): number {
  const r = seed % 100;
  return r < 60 ? 1 : r < 82 ? 0.4 : 0;
}

// 상권(districtSigns.rows): 층 띠마다 가로 간판이 줄지어 붙는다. 한 건물에 같은 가게는 한 번
export function placeRowBands(
  c: Ctx,
  b: BuildingSpec,
  rng: Rng,
  zone: number,
  fi: number,
  used: Set<number>,
  p: number,
  from: number,
): void {
  const f = c.faces[b.id]?.[fi];
  if (!f || !usable(f)) return;
  const span = f.width - 2 * EDGE_IN;
  if (span < 4) return;
  const top = Math.min(5, b.floors);
  const h = Math.min(1.3, b.floorH * 0.42);
  for (let floor = from; floor <= top; floor++) {
    if (!rng.chance(0.85 * p)) continue;
    const y0 = b.baseY + b.groundFloorH + (floor - 2) * b.floorH + 0.2;
    const n = span > 14 ? rng.int(2, 3) : span > 8 ? rng.int(1, 2) : 1;
    const gap = 0.4;
    const seg = (span - (n - 1) * gap) / n;
    for (let k = 0; k < n; k++) {
      const u0 = -span / 2 + k * (seg + gap);
      const cell = distinctCell(c.cat.byKind.band, pickCell(c, 'band', rng), used);
      const seed = rng.int(0, 1e6);
      tryWallSign(c, b, fi, 'band', { u0, u1: u0 + seg, y0, y1: y0 + h }, WALL_GAP.band, 0.15, {
        cell,
        color: cellColor(c, cell, 'neonOrange'),
        anim: animFor(rng, 0.03),
        zone,
        seed,
        dim: rowDim(seed),
      });
    }
  }
}

// 상권: 모서리에 층마다 짧은 돌출 간판이 층층이 달린다
export function placeStackedBlades(
  c: Ctx,
  b: BuildingSpec,
  rng: Rng,
  zone: number,
  fi: number,
  used: Set<number>,
  p: number,
): void {
  const f = c.faces[b.id]?.[fi];
  if (!f || f.width < 6 || !usable(f)) return;
  const top = Math.min(5, b.floors);
  for (const end of [-1, 1]) {
    const uc = end * (f.width / 2 - EDGE_IN - 0.1);
    for (let floor = 2; floor <= top; floor++) {
      if (!rng.chance(0.55 * p)) continue;
      const w = 0.8;
      const h = b.floorH * 0.85;
      const y0 = b.baseY + b.groundFloorH + (floor - 2) * b.floorH + 0.1;
      const claim = claimBlade(c, b, fi, f, uc, y0, h, w);
      if (!claim) continue;
      const cell = distinctCell(c.cat.byKind.blade, pickCell(c, 'blade', rng), used);
      const seed = rng.int(0, 1e6);
      pushBlade(c, b, fi, f, uc, w, h, claim, {
        cell,
        color: cellColor(c, cell, 'neonRed'),
        anim: animFor(rng, 0),
        zone,
        seed,
        dim: rowDim(seed),
      });
    }
  }
}

// 상권: 입구 옆 층별 안내판. buildings의 상가 차양(1층 위 0.85 m에서 1.7 m 내려옴) 밑에 들어간다
export const DIRECTORY_FOOT = 0.9;
const AWNING_CLEAR = 1.75;
export function placeDirectory(c: Ctx, b: BuildingSpec, rng: Rng, zone: number, fi: number): void {
  const f = c.faces[b.id]?.[fi];
  const pool = c.cat.byKind.floors;
  if (!f || f.width < 8 || !usable(f) || pool.length === 0 || b.floors < 3) return;
  const end = rng.chance(0.5) ? -1 : 1;
  const uc = end * (f.width / 2 - EDGE_IN - 0.6);
  const y0 = f.y0 + DIRECTORY_FOOT;
  const y1 = Math.min(y0 + 1.7, f.y0 + b.groundFloorH - AWNING_CLEAR);
  const cell = rng.pick(pool);
  const seed = rng.int(0, 1e6);
  if (y1 - y0 < 1.1) return;
  tryWallSign(
    c,
    b,
    fi,
    'panel',
    { u0: uc - (y1 - y0) * 0.2, u1: uc + (y1 - y0) * 0.2, y0, y1 },
    WALL_GAP.band,
    0.05,
    { cell, color: cellColor(c, cell, 'neonWhite'), anim: Anim.none, zone, seed },
    DIRECTORY_FOOT,
  );
}

// 2~4층 유리창 시트 글자. 밤에는 안쪽 불빛에 비쳐 흐리게 보인다
const SHEET_DIM = 0.3;
const MENU_DIM = 0.5;
export function placeSheets(
  c: Ctx,
  b: BuildingSpec,
  rng: Rng,
  zone: number,
  fi: number,
  p: number,
): void {
  const f = c.faces[b.id]?.[fi];
  const pool = c.cat.byKind.sheet;
  if (!f || !usable(f) || pool.length === 0) return;
  const span = f.width - 2 * EDGE_IN;
  if (span < 3) return;
  const top = Math.min(4, b.floors);
  for (let floor = 2; floor <= top; floor++) {
    if (!rng.chance(0.4 * p)) continue;
    const w = Math.min(span, rng.range(2.2, 3.4));
    const h = Math.min(0.95, b.floorH * 0.3);
    const y0 = b.baseY + b.groundFloorH + (floor - 2) * b.floorH + b.floorH * 0.48;
    const u0 = rng.range(-span / 2, span / 2 - w);
    const cell = rng.pick(pool);
    const seed = rng.int(0, 1e6);
    tryWallSign(c, b, fi, 'panel', { u0, u1: u0 + w, y0, y1: y0 + h }, 0.03, 0.02, {
      cell,
      color: cellColor(c, cell, 'neonWhite'),
      anim: Anim.none,
      zone,
      seed,
      dim: SHEET_DIM,
    });
  }
}

export const MENU_W = 0.7;
const MENU_H = 1.1;
const MENU_OUT = 1.1; // 벽에서 보도 쪽으로
const MENU_CLEAR = 1.4; // 가로등, 나무, 간판 기둥과 띄울 거리
export function placeMenuBoard(
  c: Ctx,
  b: BuildingSpec,
  rng: Rng,
  zone: number,
  fi: number,
  sidewalkH: number,
  p: number,
): void {
  const f = c.faces[b.id]?.[fi];
  const pool = c.cat.byKind.menu;
  if (!f || f.width < 6 || pool.length === 0 || !rng.chance(0.45 * p)) return;
  const uc = rng.range(-f.width / 2 + 1.5, f.width / 2 - 1.5);
  const x = f.center.x + f.tangent.x * uc + f.normal.x * MENU_OUT;
  const z = f.center.z + f.tangent.z * uc + f.normal.z * MENU_OUT;
  const cell = rng.pick(pool);
  const seed = rng.int(0, 1e6);
  if (c.roadGap(x, z) < 0.6) return;
  if (c.L.slots.some((s) => Math.abs(s.x - x) < MENU_CLEAR && Math.abs(s.z - z) < MENU_CLEAR))
    return;
  const y0 = surfaceHeight(x, z) + sidewalkH + 0.05;
  for (const a of [-0.5, 0.5])
    for (const v of [0, 1]) {
      const px = x - f.tangent.z * a * MENU_W; // 판은 벽에 수직이라 가로축이 벽의 법선 방향
      const pz = z + f.tangent.x * a * MENU_W;
      if (buildingContaining(c.L, px, y0 + v * MENU_H, pz) !== null) return;
    }
  c.out.flats.push({
    kind: 'panel',
    building: b.id,
    face: -1,
    x,
    y: y0 + MENU_H / 2,
    z,
    nx: f.tangent.x,
    nz: f.tangent.z,
    w: MENU_W,
    h: MENU_H,
    cell,
    color: cellColor(c, cell, 'neonWhite'),
    anim: Anim.none,
    zone,
    seed,
    doubleSided: true,
    u0: -MENU_W / 2,
    u1: MENU_W / 2,
    y0,
    y1: y0 + MENU_H,
    vol: null,
    dim: MENU_DIM,
  });
}
