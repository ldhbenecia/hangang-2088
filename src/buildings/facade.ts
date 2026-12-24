import { roofCap } from './roofPlan';
import { MATERIAL } from '../core/palette';
import type { Side, Tier } from '../city/types';
import type { GeoBuilder, Style } from './builder';
import {
  FACADE,
  cylinderSegments,
  faceRole,
  fitCells,
  seeded01,
  windowStyle,
  type BaseSpec,
} from './params';
import { SEOUL_COLORS } from './seoul';
import { offsetOutline, perimeter, plain, style, tierOutline, walls, type Outline } from './shapes';
import { type Bld, ALL_SIDES } from './bld';

type Role = ReturnType<typeof faceRole>;

export function roleOf(spec: BaseSpec, side: Side | null, shops: ReadonlySet<Side>): Role {
  const base = side ? faceRole(spec, side) : 'side';
  return side !== null && shops.has(side) && base === 'side' ? 'front' : base;
}

const SHOWROOM = [
  { type: FACADE.punched, cellW: 5, winW: 3.6, winH: 2.2, param: 0.7 },
  { type: FACADE.corrugated, cellW: 4, winW: 3.2, winH: 0.7, param: 0 },
  { type: FACADE.curtain, cellW: 2.4, winW: 2.25, winH: 2.6, param: 0 },
  { type: FACADE.brick, cellW: 4.5, winW: 1.6, winH: 2.2, param: 0.45 },
] as const;

// 건물마다 외장 하나. 1층 진열창은 showroomSlab이 덮는다
function showroomStyle(b: Bld, len: number): Style {
  const k = Math.floor(seeded01(b.spec.seed + 71) * SHOWROOM.length);
  const s = SHOWROOM[k] ?? SHOWROOM[0];
  const { cellW } = fitCells(len, s.cellW);
  return style(s.type, SEOUL_COLORS.showroom[k] ?? SEOUL_COLORS.showroom[0], {
    cellW,
    cellH: b.spec.floorH,
    winW: Math.min(s.winW, cellW - 0.1),
    winH: Math.min(s.winH, b.spec.floorH - 1),
    windowY: b.windowY,
    seed: b.seed01,
    lit: b.lit,
    param: s.param,
  });
}

export function faceStyle(b: Bld, side: Side | null, len: number, tierIdx: number): Style {
  const { spec } = b;
  const shop = side !== null && b.shopSides.has(side);
  const role = roleOf(spec, side, b.shopSides);
  if (spec.archetype === 'showroomBox') return showroomStyle(b, len);
  if (spec.archetype === 'palaceHall' && tierIdx === 0) return plain(SEOUL_COLORS.plinth, 0.9);
  if (side !== null && side === spec.tags.mediaFace) return plain(SEOUL_COLORS.screenOff, 0.25);
  const ws = windowStyle(spec.archetype, role, spec.seed);
  if (ws.type === FACADE.plain || (side === null && len < 4)) {
    return { ...plain(b.wall, 0.85), windowY: b.windowY };
  }
  const fit = fitCells(len, ws.cellW);
  return style(ws.type, b.wall, {
    cellW: fit.cellW,
    cellH: spec.archetype === 'warehouse' ? spec.h : spec.floorH,
    winW: ws.winW,
    winH: ws.winH,
    windowY: b.windowY,
    seed: b.seed01 + tierIdx * 0.013 + (side ? ALL_SIDES.indexOf(side) * 0.1 : 0),
    lit: b.lit,
    param: spec.archetype === 'hillHouse' ? 0.55 : spec.archetype === 'brickWarehouse' ? 0.6 : 0,
    storefront: tierIdx === 0 && (b.tower || shop),
  });
}

// 모든 LOD에서 LOD0 외곽선 기준으로 셀을 맞춰야 LOD가 바뀌어도 켜진 창이 그대로임
function cylStyle(b: Bld, t: Tier, tierIdx: number): Style {
  const fit = fitCells(perimeter(tierOutline(t, b.spec.rotY, cylinderSegments(0))), 1.5);
  return style(FACADE.curtain, b.wall, {
    cellW: fit.cellW,
    cellH: b.spec.floorH,
    winW: fit.cellW - 0.1,
    winH: 2.4,
    windowY: b.windowY,
    seed: b.seed01 + tierIdx * 0.013,
    lit: b.lit,
    storefront: tierIdx === 0,
  });
}

export function shell(
  g: GeoBuilder,
  b: Bld,
  t: Tier,
  o: Outline,
  tierIdx: number,
  plinthTop = t.y0,
): void {
  const cyl = t.shape === 'cylinder';
  const cs = cyl ? cylStyle(b, t, tierIdx) : null;
  const top = t.y1;
  if (plinthTop > t.y0 + 0.05) {
    const wallStyle = plain(MATERIAL.retainingWall, 0.9);
    walls(g, offsetOutline(o, 0.05), t.y0, Math.min(plinthTop, top), () => wallStyle);
  }
  walls(
    g,
    o,
    Math.max(t.y0, Math.min(plinthTop, top - 0.5)),
    top,
    (i, len) => cs ?? faceStyle(b, o.sides[i] ?? null, len, tierIdx),
  );
  roofCap(g, b, t, o.pts);
}

export function lowBox(b: Bld, g: GeoBuilder): void {
  const { spec } = b;
  const t = spec.tiers[0];
  if (!t) return;
  const box: Tier = {
    ...t,
    y1: spec.baseY + spec.h,
    shape: t.shape === 'cylinder' ? 'cylinder' : 'box',
  };
  shell(g, b, box, tierOutline(box, spec.rotY, 8), 0);
}
