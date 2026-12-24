import {
  roadSurfaceY,
  surfaceHeight,
  type BuildingFace,
  type BuildingSpec,
  type Layout,
  type Vec3,
} from '../city/layout';
import { MATERIAL, NEON, type NeonName } from '../core/palette';
import { linearRgb } from '../core/color';
import type { ParkItem } from '../infra/riverPark';
import type { LightCandidate } from './lights';
import type { nearestRoadIndex } from './roadIndex';
import type { FlatSign, Placement } from './signBase';
import { signColor, type DecalInstance, type HaloInstance } from './signs';
import { poolColor } from './street';
import type { StreetPlan } from './streetPlan';
import { stringPoint, wallHit, type BulbString } from './strings';

const MAX_DECALS = 1500;
export const DECAL_ROAD_GAP = 0.5; // 차도 가장자리에서 이 거리(m)까지는 도로면 높이
const SCREEN_REACH = 24; // 벽에서 차도까지 이보다 멀면 반사가 보도에 묻힌다
const SHOP_POOL_MAX = 400;
const SHOP_POOL_R = 3.5;
const shopPool = linearRgb(NEON.windowWarm.hex, 0.8);

const lampPool = linearRgb(MATERIAL.streetLightCore, 0.24);
const kioskPool = linearRgb(NEON.windowWarm.hex, 0.4);
const PARK_POOL_LIFT = 0.07; // m, 둔치 길과 매점 마당보다 위

const SCREEN_HUES: readonly NeonName[] = ['neonCyan', 'neonOrange', 'neonMagenta'];

export function haloList(P: Placement): HaloInstance[] {
  const out: HaloInstance[] = [];
  for (const s of P.screens) {
    out.push({
      x: s.x,
      y: s.y,
      z: s.z,
      size: Math.sqrt(s.w * s.h) * 0.3,
      color: signColor(SCREEN_HUES[s.hue] ?? 'neonCyan', 0.9),
      zone: s.zone,
    });
  }
  for (const r of P.rings) {
    out.push({
      x: r.x,
      y: r.y,
      z: r.z,
      size: r.radius * 0.9,
      color: signColor(r.color, 0.8),
      zone: r.zone,
    });
  }
  for (const f of P.flats) {
    if (f.kind !== 'vtext') continue;
    out.push({
      x: f.x,
      y: f.y,
      z: f.z,
      size: Math.sqrt(f.w * f.h) * 0.45,
      color: signColor(f.color, 0.7),
      zone: f.zone,
    });
  }
  for (const c of P.crosses) {
    out.push({
      x: c.x,
      y: c.roofY + c.poleH + c.h * 0.6,
      z: c.z,
      size: c.h * 0.35,
      color: signColor('neonRed', 0.7),
      zone: c.zone,
    });
  }
  for (const t of P.tubes) {
    out.push({
      x: t.x,
      y: (t.y0 + t.y1) / 2,
      z: t.z,
      size: Math.sqrt(t.y1 - t.y0) * 0.9,
      color: signColor(t.color, 0.6),
      zone: t.zone,
    });
  }
  return out;
}

export function decalList(
  P: Placement,
  street: StreetPlan,
  faces: readonly (readonly BuildingFace[])[],
  roadY: number,
  nearestRoad: ReturnType<typeof nearestRoadIndex>,
  buildings: readonly BuildingSpec[],
): DecalInstance[] {
  const out: (DecalInstance & { h: number })[] = [];
  const pools: DecalInstance[] = [];
  const roadGap = (x: number, z: number): number => nearestRoad(x, z).gap;
  // 차도 위는 도로면, 밖은 맨 지면(강변 도로는 둘이 수 m 다름)
  const ground = (x: number, z: number): number => {
    const { road, gap } = nearestRoad(x, z);
    return (
      (road && gap < DECAL_ROAD_GAP ? roadSurfaceY(x, z, road) : surfaceHeight(x, z) + roadY) + 0.04
    );
  };
  // 보도 위 반사는 가려지므로 차도 가장자리부터
  const outFromWall = (x: number, z: number, max = 8): number => {
    const gap = roadGap(x, z);
    return Number.isFinite(gap) ? Math.min(max, Math.max(3, gap + 0.3)) : 3;
  };
  for (const s of [...P.flats, ...street.flats]) {
    if (s.kind === 'crown' || s.wash || (s.dim ?? 1) < 0.5) continue; // 페인트 벽과 꺼진 간판은 반사 없음
    const f = s.face >= 0 ? faces[s.building]?.[s.face] : undefined;
    const nx = f ? f.normal.x : s.nx;
    const nz = f ? f.normal.z : s.nz;
    const out3 = f ? outFromWall(s.x, s.z) : 0.5;
    const x = s.x + nx * out3;
    const z = s.z + nz * out3;
    const y = ground(x, z);
    const baseAbove = s.y0 - y;
    if (baseAbove > 30) continue;
    const hAbove = Math.max(0, s.y - y);
    out.push({
      x,
      y,
      z,
      width: Math.max(0.5, Math.min(s.kind === 'blade' ? s.h * 0.15 : s.w, 14) * 0.6),
      length: Math.min(25, 6 + hAbove * 0.9),
      color: signColor(s.color, s.kind === 'panel' ? 0.6 : 1.1),
      h: baseAbove,
    });
  }
  for (const s of P.screens) {
    const off = outFromWall(s.x, s.z, SCREEN_REACH);
    const x = s.x + s.nx * off;
    const z = s.z + s.nz * off;
    // 길에서 보이는 아래 칸은 둘째 색이 주를 이룬다(screens.ts의 hue2)
    const a = signColor(SCREEN_HUES[s.hue] ?? 'neonCyan', 0.3);
    const b = signColor(SCREEN_HUES[(s.hue + 2) % 3] ?? 'neonMagenta', 1.4);
    out.push({
      x,
      y: ground(x, z),
      z,
      width: s.w * 0.6,
      length: 25,
      color: [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
      h: 0,
    });
  }
  for (const s of P.flats) {
    if (s.kind !== 'band' || s.building < 0) continue;
    const b = buildings[s.building];
    if (!b || b.district !== 'nightlife' || s.y0 > b.baseY + b.groundFloorH + 1) continue;
    const f = faces[s.building]?.[s.face];
    if (!f) continue;
    const off = outFromWall(s.x, s.z) + SHOP_POOL_R * 0.5;
    const x = s.x + f.normal.x * off;
    const z = s.z + f.normal.z * off;
    if (pools.length < SHOP_POOL_MAX) {
      pools.push({ x, y: ground(x, z), z, width: SHOP_POOL_R, length: -1, color: shopPool });
    }
  }
  for (const p of street.pools) {
    out.push({ x: p.x, y: p.y, z: p.z, width: p.radius, length: -1, color: poolColor(p), h: 0 });
  }
  for (const st of street.stalls) {
    out.push({
      x: st.x,
      y: st.y + 0.04,
      z: st.z,
      width: 2.4,
      length: 10,
      color: signColor('neonOrange', 1),
      h: 0,
    });
  }
  out.sort((a, b) => a.h - b.h);
  return [...out.slice(0, MAX_DECALS), ...pools]; // 상점 웅덩이는 별도 상한
}

// 산책로 가로등과 매점 앞 바닥의 빛. PointLight 없이 밤의 둔치가 읽히게 한다(250 m 밖에서는 사라진다)
export function parkPools(items: readonly ParkItem[]): DecalInstance[] {
  const out: DecalInstance[] = [];
  const add = (i: ParkItem, reach: number, width: number, color: DecalInstance['color']): void => {
    const [x, y, z] = i.p;
    out.push({
      x: x + i.out[0] * reach,
      y: y + PARK_POOL_LIFT,
      z: z + i.out[2] * reach,
      width,
      length: -1,
      color,
    });
  };
  for (const i of items) {
    if (i.kind === 'lamp') add(i, 0.75, 7.5, lampPool);
    else if (i.kind === 'kiosk') add(i, 3.6, 6.5, kioskPool);
  }
  return out;
}

export function lightCandidates(P: Placement, street: StreetPlan): LightCandidate[] {
  const out: LightCandidate[] = [];
  for (const l of street.lamps) {
    if (l.scale < 1) continue;
    out.push({
      group: 'street',
      x: l.hx,
      y: l.hy - 0.5,
      z: l.hz,
      color: linearRgb(
        l.kind === 'core' ? MATERIAL.streetLightCore : MATERIAL.streetLightSodium,
        1,
      ),
      intensity: 120,
      distance: 38,
    });
  }
  for (const s of P.screens) {
    out.push({
      group: 'screen',
      x: s.x + s.nx * 18,
      y: s.y - s.h * 0.25,
      z: s.z + s.nz * 18,
      color: screenLightColor(NEON[SCREEN_HUES[s.hue] ?? 'neonCyan'].hex),
      intensity: SCREEN_LIGHT_INTENSITY,
      distance: 140,
    });
  }
  for (const st of street.stalls) {
    out.push({
      group: st.river ? 'river' : 'stall',
      x: st.x - Math.sin(st.yaw) * 4, // 천막 안에 두면 가까운 조리대가 하얗게 탄다
      y: st.y + 2.4,
      z: st.z - Math.cos(st.yaw) * 4,
      color: linearRgb(NEON.neonOrange.hex, 1),
      intensity: 70,
      distance: 18,
    });
  }
  return out;
}

const CABLE_MAX_REACH = 8;
const CABLE_STEP = 0.25;
const CABLE_RISE = 1;

export function stringWires(strings: readonly BulbString[]): { a: Vec3; b: Vec3 }[] {
  const out: { a: Vec3; b: Vec3 }[] = [];
  for (const st of strings) {
    for (let i = 0; i < STRING_PIECES; i++) {
      out.push({
        a: stringPoint(st, i / STRING_PIECES),
        b: stringPoint(st, (i + 1) / STRING_PIECES),
      });
    }
  }
  return out;
}

const STRING_PIECES = 4;

// 벽에 닿지 않으면 케이블 없음
export function bannerWires(flats: readonly FlatSign[], L: Layout): { a: Vec3; b: Vec3 }[] {
  const out: { a: Vec3; b: Vec3 }[] = [];
  for (const s of flats) {
    if (s.building >= 0) continue;
    const tx = -s.nz;
    const tz = s.nx;
    const y = s.y1 + CABLE_RISE;
    for (const side of [-1, 1]) {
      const ex = s.x + (tx * side * s.w) / 2;
      const ez = s.z + (tz * side * s.w) / 2;
      const d = wallHit(L, ex, y, ez, tx * side, tz * side, CABLE_MAX_REACH, CABLE_STEP);
      if (d === null) continue;
      const x = ex + tx * side * d;
      const z = ez + tz * side * d;
      const anchor = { x: x - tx * side * CABLE_STEP, y, z: z - tz * side * CABLE_STEP };
      out.push({ a: { x: ex, y: s.y1, z: ez }, b: anchor });
    }
  }
  return out;
}

// 흰색을 반 섞어 노면 표시가 스크린 색으로 물들지 않게
const SCREEN_LIGHT_INTENSITY = 3500;
const SCREEN_LIGHT_WHITE = 0.5;

function screenLightColor(hex: number): [number, number, number] {
  const [r, g, b] = linearRgb(hex, 1);
  const w = SCREEN_LIGHT_WHITE;
  return [r + (1 - r) * w, g + (1 - g) * w, b + (1 - b) * w];
}
