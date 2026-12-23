import type { Rng } from '../core/random';
import { topTier, type BuildingFace, type BuildingSpec } from '../city/layout';
import { firstHit, type Solid } from './solids';
import {
  Anim,
  EDGE_IN,
  TIER_MARGIN,
  WALL_GAP,
  cellColor,
  insideFace,
  pickCell,
  reserve,
  signSolid,
  usable,
  wallVolume,
  type Ctx,
  type Rect,
} from './signBase';

export function placeCrown(
  c: Ctx,
  b: BuildingSpec,
  rng: Rng,
  zone: number,
  cell: number,
  faces: number,
): void {
  const t = topTier(b);
  if (!t || t.shape === 'cylinder' || cell < 0) return;
  const tierIdx = b.tiers.length - 1;
  const fs = (c.faces[b.id] ?? [])
    .filter((f) => f.stack === 0 && f.tier === tierIdx && f.width >= 12 && usable(f))
    .sort((a, z) => Number(z.street) - Number(a.street) || z.normal.z - a.normal.z);
  for (const f of fs.slice(0, faces)) {
    const w = Math.min(f.width * 0.7, f.width - 2 * EDGE_IN);
    const h = Math.min(8, Math.max(3, w / 6.5));
    const leg = 0.6;
    const inset = 1.5;
    const x = f.center.x - f.normal.x * inset;
    const z = f.center.z - f.normal.z * inset;
    const y0 = t.y1 + leg;
    const alongX = f.side === 'px' || f.side === 'nx';
    const hw = alongX ? 0.15 : w / 2;
    const hd = alongX ? w / 2 : 0.15;
    const vol = signSolid('box', x, z, hw, hd, b.rotY, t.y1 + 0.05, y0 + h, b.id);
    if (firstHit(c.L, vol)) continue;
    c.out.flats.push({
      kind: 'crown',
      building: b.id,
      face: -1,
      x,
      y: y0 + h / 2,
      z,
      nx: f.normal.x,
      nz: f.normal.z,
      w,
      h,
      cell,
      color: cellColor(c, cell, 'neonWhite'),
      anim: Anim.none,
      zone,
      seed: rng.int(0, 1e6),
      doubleSided: false,
      u0: -w / 2,
      u1: w / 2,
      y0,
      y1: y0 + h,
      vol,
    });
  }
}

export function roofUsable(c: Ctx, b: BuildingSpec): boolean {
  const top = b.tiers.length - 1;
  const fs = (c.faces[b.id] ?? []).filter((f) => f.stack === 0 && f.tier === top);
  return fs.length === 0 || fs.some(usable);
}

export function placeCross(c: Ctx, b: BuildingSpec, rng: Rng, zone: number): void {
  const t = topTier(b);
  if (!t || !roofUsable(c, b)) return;
  const h = rng.range(4, 8);
  const poleH = rng.range(3, 6);
  const rotY = b.rotY + rng.range(-0.3, 0.3);
  const vol = signSolid(
    'box',
    t.x,
    t.z,
    0.55 * h * 0.5,
    0.3,
    rotY,
    t.y1 + 0.05,
    t.y1 + poleH + h,
    b.id,
  );
  if (firstHit(c.L, vol)) return;
  c.out.crosses.push({
    building: b.id,
    x: t.x,
    z: t.z,
    roofY: t.y1,
    poleH,
    h,
    rotY,
    zone,
  });
}

// 화면 내용은 건물 순서(rng 흐름)가 아니라 면 위치에 묶는다. rng는 뒤 배치를 지키려고 그대로 소비한다.
function faceSeed(f: BuildingFace): number {
  const k =
    Math.imul(Math.round(f.center.x * 2), 73856093) ^
    Math.imul(Math.round(f.center.z * 2), 19349663);
  return (k >>> 0) % 1e6;
}

function pushScreen(
  c: Ctx,
  b: BuildingSpec,
  f: BuildingFace,
  fi: number,
  w: number,
  h: number,
  r: Rect,
  vol: Solid,
  rng: Rng,
  zone: number,
): void {
  const hue = rng.int(0, 2);
  rng.int(0, 1e6);
  c.out.screens.push({
    building: b.id,
    face: fi,
    x: f.center.x + f.normal.x * WALL_GAP.screen,
    y: r.y0 + h / 2,
    z: f.center.z + f.normal.z * WALL_GAP.screen,
    nx: f.normal.x,
    nz: f.normal.z,
    w,
    h,
    hue,
    seed: faceSeed(f),
    cell: pickCell(c, 'line', rng),
    logo: pickCell(c, 'logo', rng),
    zone,
    ...r,
    vol,
  });
}

export function placeScreens(
  c: Ctx,
  b: BuildingSpec,
  rng: Rng,
  zone: number,
  maxScreens: number,
): number {
  const lo = b.baseY + b.h * 0.25;
  const hi = b.baseY + b.h * 0.75;
  const cands: { f: BuildingFace; fi: number; h: number; w: number; y0: number; score: number }[] =
    [];
  (c.faces[b.id] ?? []).forEach((f, fi) => {
    if (f.shape === 'cylinder' || !usable(f) || f.side === b.tags.mediaFace) return; // 미디어 면은 면 전체 화면 자리
    const tierH = f.y1 - f.y0;
    const y0 = Math.max(lo, f.y0 + TIER_MARGIN);
    const y1 = Math.min(hi, f.y1 - TIER_MARGIN);
    const h = Math.min(150, tierH * 0.85, y1 - y0);
    const w = Math.min(28, f.width - 2 * EDGE_IN, h / 3);
    if (h < 60 || w < 12) return;
    const score = w * h * (1 + 0.6 * f.normal.z + (f.street ? 0.2 : 0));
    cands.push({ f, fi, h, w, y0, score });
  });
  cands.sort((a, z) => z.score - a.score);
  const usedSides = new Set<string>();
  let placed = 0;
  for (const k of cands) {
    if (placed >= maxScreens) break;
    if (usedSides.has(`${k.f.stack}:${k.f.side}`)) continue;
    const yTop = Math.min(hi, k.f.y1 - TIER_MARGIN);
    const y0 = Math.max(k.y0, yTop - k.h - rng.range(0, Math.max(0, yTop - k.h - k.y0)));
    const r: Rect = { u0: -k.w / 2, u1: k.w / 2, y0, y1: y0 + k.h };
    if (!insideFace(k.f, r.u0, r.u1, r.y0, r.y1)) continue;
    const vol = wallVolume(k.f, b, r.u0, r.u1, r.y0, r.y1, 0.02, WALL_GAP.screen + 0.3);
    if (firstHit(c.L, vol) || !reserve(c, b.id, k.fi, r)) continue;
    usedSides.add(`${k.f.stack}:${k.f.side}`);
    placed++;
    pushScreen(c, b, k.f, k.fi, k.w, k.h, r, vol, rng, zone);
  }
  return placed;
}

export function placeRings(
  c: Ctx,
  b: BuildingSpec,
  rng: Rng,
  zone: number,
  budget: number,
): number {
  const t = b.tiers[0];
  if (!t || t.shape !== 'cylinder' || budget <= 0) return 0;
  const base = (c.faces[b.id] ?? []).filter((f) => f.tier === 0 && f.stack === 0);
  if (!base.every(usable)) return 0;
  const n = Math.min(budget, b.h >= 200 ? 3 : b.h >= 100 ? 2 : 1);
  const lo = b.baseY + b.h * 0.3;
  const hi = b.baseY + b.h * 0.6;
  let placed = 0;
  const ys: number[] = [];
  for (let k = 0; k < n * 3 && placed < n; k++) {
    const h = rng.range(8, 14);
    const y = rng.range(lo + h / 2, hi - h / 2);
    if (y - h / 2 < t.y0 + TIER_MARGIN || y + h / 2 > t.y1 - TIER_MARGIN) continue;
    if (ys.some((o) => Math.abs(o - y) < 25)) continue;
    if (c.decks.get(b.id)?.some(([y0, y1]) => y + h / 2 > y0 - 2 && y - h / 2 < y1 + 2)) continue;
    const radius = t.w / 2 + 3;
    const r = radius + 0.3;
    const vol = signSolid('cyl', t.x, t.z, r, r, 0, y - h / 2, y + h / 2, b.id);
    if (firstHit(c.L, vol, (s) => s.building === b.id && s.tier === 0 && s.stack === 0)) continue; // 자기 tier-0 원통은 감싸므로 충돌이 아님
    ys.push(y);
    placed++;
    const cell = pickCell(c, 'ring', rng);
    c.out.rings.push({
      building: b.id,
      x: t.x,
      z: t.z,
      y,
      radius,
      h,
      cell,
      color: placed % 2 ? 'neonCyan' : 'neonOrange',
      rate: rng.range(0.02, 0.05) * (rng.chance(0.5) ? 1 : -1),
      zone,
    });
  }
  return placed;
}

export function placeHolo(
  c: Ctx,
  x: number,
  z: number,
  roofY: number,
  rng: Rng,
  zone: number,
  cell: number,
): boolean {
  const size = rng.range(10, 40);
  const y = roofY + rng.range(20, 60) + size / 2;
  const vol = signSolid('cyl', x, z, size / 2, size / 2, 0, y - size / 2, y + size / 2);
  if (firstHit(c.L, vol)) return false;
  c.out.holos.push({
    x,
    y,
    z,
    size,
    cell,
    spin: rng.range(0.05, 0.15) * (rng.chance(0.5) ? 1 : -1),
    alpha: rng.range(0.35, 0.55),
    seed: rng.int(0, 1e6),
    zone,
  });
  return true;
}

export const MEDIA_MAX = 24;
export const MEDIA_MAIN_GAP = 40;

// 테헤란로: 중층 타워마다 거리 쪽 스크린 하나, mediaFace는 면 전체(SEOUL.md 4.3)
export function placeMediaScreen(
  c: Ctx,
  b: BuildingSpec,
  rng: Rng,
  zone: number,
  mainGap: (x: number, z: number) => number,
  only?: number, // 이 면에만 면 전체 화면(테헤란로 고정 자리, mediaAnchors.ts)
): boolean {
  const media = only === undefined ? b.tags.mediaFace : c.faces[b.id]?.[only]?.side;
  const toMain = (f: BuildingFace): number =>
    Math.min(MEDIA_MAIN_GAP, mainGap(f.center.x + f.normal.x * 8, f.center.z + f.normal.z * 8));
  const cands = (c.faces[b.id] ?? [])
    .map((f, fi) => ({ f, fi, main: toMain(f) }))
    .filter(
      ({ f, fi }) =>
        (only === undefined || fi === only) &&
        f.shape !== 'cylinder' &&
        f.stack === 0 &&
        usable(f) &&
        (media ? f.side === media : f.street),
    )
    .sort(
      (a, z) => a.main - z.main || z.f.width * (z.f.y1 - z.f.y0) - a.f.width * (a.f.y1 - a.f.y0),
    );
  for (const { f, fi } of cands) {
    const tierH = f.y1 - f.y0 - 2 * TIER_MARGIN;
    const full = f.side === b.tags.mediaFace; // buildings가 면 전체를 꺼진 화면으로 칠해, 덜 덮으면 검은 벽이 남는다
    const h = full ? tierH : media ? Math.min(150, tierH) : Math.min(90, tierH * 0.6);
    const w = media
      ? Math.min(70, f.width - 2 * EDGE_IN)
      : Math.min(28, f.width - 2 * EDGE_IN, h / 1.6);
    if (h < 25 || w < (media ? 4 : 10)) continue;
    const y0 = f.y0 + TIER_MARGIN + (media ? 0 : (tierH - h) * rng.range(0.3, 0.9));
    const r: Rect = { u0: -w / 2, u1: w / 2, y0, y1: y0 + h };
    if (!insideFace(f, r.u0, r.u1, r.y0, r.y1)) continue;
    const vol = wallVolume(f, b, r.u0, r.u1, r.y0, r.y1, 0.02, WALL_GAP.screen + 0.3);
    if (firstHit(c.L, vol) || !reserve(c, b.id, fi, r)) continue;
    pushScreen(c, b, f, fi, w, h, r, vol, rng, zone);
    return true;
  }
  return false;
}
