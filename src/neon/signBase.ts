import type { Rng } from '../core/random';
import type { NeonName } from '../core/palette';
import type { BuildingFace, BuildingSpec, Layout } from '../city/layout';
import type { Catalog } from './catalog';
import { firstHit, type Solid } from './solids';

export const Anim = {
  none: 0,
  flicker: 1,
  scroll: 2,
  broken: 3,
  fill: 4,
  frames: 5, // 셀에 나란히 든 그림 두 장을 번갈아
  strip: 6, // 셀 없이 간판 색으로 흐르는 LED 띠
  ticker: 7, // scroll에 LED 점 격자
} as const;
type AnimMode = (typeof Anim)[keyof typeof Anim];

type FlatKind = 'band' | 'blade' | 'vtext' | 'crown' | 'panel' | 'ad' | 'tent';

export interface FlatSign {
  kind: FlatKind;
  building: number;
  face: number;
  x: number;
  y: number;
  z: number;
  nx: number;
  nz: number;
  w: number;
  h: number;
  cell: number;
  color: NeonName;
  anim: AnimMode;
  zone: number;
  seed: number;
  doubleSided: boolean;
  u0: number;
  u1: number;
  y0: number;
  y1: number;
  vol: Solid | null;
  wash?: boolean; // 조명이 비추는 페인트, 자체 발광 아님
  dim?: number; // 밤 밝기 배수: 없으면 1, 0이면 꺼진 간판
}

interface Tube {
  building: number;
  face: number;
  x: number;
  z: number;
  y0: number;
  y1: number;
  radius: number;
  color: NeonName;
  anim: AnimMode;
  zone: number;
  seed: number;
  vol: Solid;
}

interface Cross {
  building: number;
  x: number;
  z: number;
  roofY: number;
  poleH: number;
  h: number;
  rotY: number;
  zone: number;
}

export interface Screen {
  building: number;
  face: number;
  x: number;
  y: number;
  z: number;
  nx: number;
  nz: number;
  w: number;
  h: number;
  hue: number;
  seed: number;
  cell: number;
  logo: number;
  zone: number;
  u0: number;
  u1: number;
  y0: number;
  y1: number;
  vol: Solid;
}

export interface Ring {
  building: number;
  x: number;
  z: number;
  y: number;
  radius: number;
  h: number;
  cell: number;
  color: NeonName;
  rate: number;
  zone: number;
}

export interface Holo {
  x: number;
  y: number;
  z: number;
  size: number;
  cell: number;
  spin: number;
  alpha: number;
  seed: number;
  zone: number;
}

export interface Placement {
  flats: FlatSign[];
  tubes: Tube[];
  crosses: Cross[];
  screens: Screen[];
  rings: Ring[];
  holos: Holo[];
}

// buildings가 주는 면 플래그: 실제 모양이 tier 상자와 다른 면, 창 없는 벽
export type SignFace = BuildingFace & { usable?: boolean; blank?: boolean };

export const WALL_GAP = { band: 0.12, vtext: 0.35, blade: 0.15, screen: 0.4 } as const;
export const EDGE_IN = 1;
export const BLADE_CLEARANCE = 0.03;
export const TIER_MARGIN = 2;

export function insideFace(
  f: BuildingFace,
  u0: number,
  u1: number,
  y0: number,
  y1: number,
  bottom = TIER_MARGIN,
): boolean {
  const half = f.width / 2 - EDGE_IN;
  return (
    u0 >= -half - 1e-6 &&
    u1 <= half + 1e-6 &&
    y0 >= f.y0 + bottom - 1e-6 &&
    y1 <= f.y1 - TIER_MARGIN + 1e-6 &&
    u1 > u0 &&
    y1 > y0
  );
}

export function wallVolume(
  f: BuildingFace,
  b: BuildingSpec,
  u0: number,
  u1: number,
  y0: number,
  y1: number,
  gap0: number,
  gap1: number,
): Solid {
  const uc = (u0 + u1) / 2;
  const gc = (gap0 + gap1) / 2;
  const x = f.center.x + f.tangent.x * uc + f.normal.x * gc;
  const z = f.center.z + f.tangent.z * uc + f.normal.z * gc;
  const alongX = f.side === 'px' || f.side === 'nx';
  const hu = (u1 - u0) / 2;
  const hg = (gap1 - gap0) / 2;
  return signSolid('box', x, z, alongX ? hg : hu, alongX ? hu : hg, b.rotY, y0, y1, b.id);
}

// tier -10으로 건물 solid와 구분
export function signSolid(
  kind: Solid['kind'],
  x: number,
  z: number,
  hw: number,
  hd: number,
  rotY: number,
  y0: number,
  y1: number,
  building = -1,
): Solid {
  return { kind, x, z, hw, hd, rotY, y0, y1, building, tier: -10, stack: 0 };
}

export interface Rect {
  u0: number;
  u1: number;
  y0: number;
  y1: number;
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.u0 < b.u1 && b.u0 < a.u1 && a.y0 < b.y1 && b.y0 < a.y1;
}

export interface Ctx {
  L: Layout;
  faces: readonly (readonly SignFace[])[];
  cat: Catalog;
  out: Placement;
  occupied: Map<string, Rect[]>;
  roadGap: (x: number, z: number) => number;
  bladeCursor: number; // 블레이드 셀을 차례로 돌려 이웃 이름 중복을 피함
  decks: ReadonlyMap<number, readonly (readonly [number, number])[]>;
}

export function reserve(c: Ctx, b: number, fi: number, r: Rect): boolean {
  const key = `${b}:${fi}`;
  const list = c.occupied.get(key) ?? [];
  if (list.some((o) => overlaps(o, r))) return false;
  list.push(r);
  c.occupied.set(key, list);
  return true;
}

export function pickCell(c: Ctx, kind: keyof Catalog['byKind'], rng: Rng): number {
  const list = c.cat.byKind[kind];
  return list.length ? rng.pick(list) : -1;
}

export function cellColor(c: Ctx, cell: number, fallback: NeonName): NeonName {
  return c.cat.cells[cell]?.color ?? fallback;
}

export function usable(f: SignFace): boolean {
  return f.usable !== false;
}

export function tryWallSign(
  c: Ctx,
  b: BuildingSpec,
  fi: number,
  kind: FlatKind,
  r: Rect,
  gap: number,
  depth: number,
  props: Pick<FlatSign, 'cell' | 'color' | 'anim' | 'zone' | 'seed' | 'dim'>,
  bottom = TIER_MARGIN,
): FlatSign | null {
  const f = c.faces[b.id]?.[fi];
  if (!f || !usable(f) || !insideFace(f, r.u0, r.u1, r.y0, r.y1, bottom)) return null;
  const vol = wallVolume(f, b, r.u0, r.u1, r.y0, r.y1, 0.02, gap + depth);
  if (firstHit(c.L, vol)) return null;
  if (!reserve(c, b.id, fi, r)) return null;
  const uc = (r.u0 + r.u1) / 2;
  const s: FlatSign = {
    kind,
    building: b.id,
    face: fi,
    x: f.center.x + f.tangent.x * uc + f.normal.x * gap,
    y: (r.y0 + r.y1) / 2,
    z: f.center.z + f.tangent.z * uc + f.normal.z * gap,
    nx: f.normal.x,
    nz: f.normal.z,
    w: r.u1 - r.u0,
    h: r.y1 - r.y0,
    doubleSided: false,
    ...props,
    ...r,
    vol,
  };
  c.out.flats.push(s);
  return s;
}

export function animFor(rng: Rng, scrollP: number): AnimMode {
  const r = rng.next();
  if (r < 0.04) return Anim.flicker;
  if (r < 0.05) return Anim.broken;
  if (r < 0.05 + scrollP) return Anim.scroll;
  return Anim.none;
}
