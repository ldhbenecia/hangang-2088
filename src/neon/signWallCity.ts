import {
  isUnbuilt,
  topTier,
  type BuildingFace,
  type BuildingSpec,
  type Layout,
} from '../city/layout';
import { districtSigns, signForm, zoneDelay } from './districtRules';
import { createRng } from '../core/random';
import { roadGapIndex } from './roadIndex';
import {
  signSolid,
  usable,
  wallVolume,
  type FlatSign,
  type Placement,
  type Rect,
  type SignFace,
} from './signBase';
import { firstHit } from './solids';
import { stringBlocked, type BulbString } from './strings';
import { shopFaces } from './wallSigns';
import type { WallCatalog } from './signWallCatalog';
import {
  coverWall,
  emptyWallSigns,
  roofBoard,
  type SignBox,
  type SignWall,
  type WallReach,
  type WallSigns,
} from './signWallPlan';

// 구역마다 벽을 덮는 정도. 적히지 않은 상가 구역은 QUIET
const COVER: ReadonlyMap<string, number> = new Map([
  ['hongdae', 1],
  ['gangnam', 1],
  ['jongno', 0.85],
  ['dongdaemun', 0.85],
  ['dongjak', 0.7],
  ['seodaemun', 0.5],
  ['cheongdam', 0.4],
  ['wangsimni', 0.3],
  ['seongsu', 0.2],
  ['yeongdeungpo', 0.2],
]);
const QUIET = 0.15;
const SIDE = 0.8; // 뒷길 쪽 벽
const MAX_H = 45; // m, 이 위는 미디어 스크린의 몫
const CHUNK = 400; // m
const ROAD_REACH = 6;

export interface WallChunk extends WallSigns {
  x: number;
  y: number;
  z: number;
  r: number; // 모든 간판을 감싸는 구
}

const alignU = (f: BuildingFace): number =>
  Math.sign(f.tangent.x * f.normal.z - f.tangent.z * f.normal.x) || 1;

function blockedRects(P: Placement): Map<string, Rect[]> {
  const out = new Map<string, Rect[]>();
  const add = (b: number, f: number, r: Rect): void => {
    const k = `${b}:${f}`;
    const list = out.get(k);
    if (list) list.push(r);
    else out.set(k, [r]);
  };
  for (const s of [...P.flats, ...P.screens]) if (s.face >= 0) add(s.building, s.face, s);
  return out;
}

// 두께 없는 옛 돌출 간판이 옆에서도 상자로 읽히게 두르는 틀
export function bladeFrame(
  s: Pick<FlatSign, 'x' | 'y' | 'z' | 'nx' | 'nz' | 'w' | 'h'>,
): SignBox[] {
  const bar = 0.07;
  const base = { nx: s.nx, nz: s.nz, d: 0.16 };
  return [-1, 1].flatMap((k) => [
    { ...base, x: s.x, y: s.y + (k * s.h) / 2, z: s.z, w: s.w + bar, h: bar },
    {
      ...base,
      x: s.x + (s.nz * k * s.w) / 2,
      y: s.y,
      z: s.z - (s.nx * k * s.w) / 2,
      w: bar,
      h: s.h,
    },
  ]);
}

export function faceWall(
  b: BuildingSpec,
  f: BuildingFace,
  fi: number,
  cover: number,
  zone: number,
  rects: readonly Rect[],
): SignWall {
  const s = alignU(f);
  return {
    x: f.center.x,
    y: f.y0,
    z: f.center.z,
    nx: f.normal.x,
    nz: f.normal.z,
    w: f.width,
    h: Math.min(MAX_H, f.y1 - f.y0),
    floorH: b.floorH,
    groundH: b.groundFloorH,
    cover,
    zone,
    seed: (Math.imul(b.seed | 0, 31) + fi * 7919) >>> 0,
    blocked: rects.map((r) => ({
      u0: Math.min(r.u0 * s, r.u1 * s) - 0.1,
      u1: Math.max(r.u0 * s, r.u1 * s) + 0.1,
      y0: r.y0 - f.y0 - 0.1,
      y1: r.y1 - f.y0 + 0.1,
    })),
  };
}

export function* cityWallSteps(
  L: Layout,
  faces: readonly (readonly SignFace[])[],
  P: Placement,
  strings: readonly BulbString[],
  cat: WallCatalog,
): Generator<void, WallChunk[]> {
  const ctx = { faces, roadGap: roadGapIndex(L, ROAD_REACH) };
  const taken = blockedRects(P);
  const banners = P.flats.filter((s) => s.building < 0);
  const crowned = new Set(P.flats.filter((s) => s.kind === 'crown').map((s) => s.building));
  const chunks = new Map<string, WallSigns>();
  const chunkAt = (x: number, z: number): WallSigns => {
    const key = `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`;
    const c = chunks.get(key) ?? emptyWallSigns();
    chunks.set(key, c);
    return c;
  };
  for (const s of P.flats) if (s.kind === 'blade') chunkAt(s.x, s.z).boxes.push(...bladeFrame(s));
  for (const b of L.buildings) {
    const d = districtSigns(b.district, b.zoneId);
    const form = signForm(b);
    if (isUnbuilt(b.district) || b.tags.landmark || !d.street) continue;
    if (form !== 'sangga' && !(form === 'officeSlab' && d.shops)) continue;
    const cover = COVER.get(b.zoneId) ?? QUIET;
    const out = chunkAt(b.x, b.z);
    const zone = zoneDelay(b.district, createRng(b.seed));
    const nearStrings = strings.filter(
      (s) => Math.hypot((s.a.x + s.b.x) / 2 - b.x, (s.a.z + s.b.z) / 2 - b.z) < b.w + b.d + 12,
    );
    const nearBanners = banners.filter((s) => Math.hypot(s.x - b.x, s.z - b.z) < b.w + b.d + 12);
    const walls = shopFaces(ctx, b);
    if (cover < 0.4) walls.length = Math.min(walls.length, 1); // 조용한 구역은 큰길 쪽만
    walls.forEach((fi, k) => {
      const f = faces[b.id]?.[fi];
      if (!f || !usable(f) || f.shape === 'cylinder') return;
      const wall = faceWall(
        b,
        f,
        fi,
        k ? cover * SIDE : cover,
        zone,
        taken.get(`${b.id}:${fi}`) ?? [],
      );
      const s = alignU(f);
      const clear = (r: WallReach): boolean => {
        const u0 = Math.min(r.u0 * s, r.u1 * s);
        const u1 = Math.max(r.u0 * s, r.u1 * s);
        const y0 = f.y0 + r.y0;
        const y1 = f.y0 + r.y1;
        if (firstHit(L, wallVolume(f, b, u0, u1, y0, y1, 0.02, r.out))) return false;
        if (r.out < 0.4) return true; // 납작한 간판은 줄과 현수막에 닿지 않는다
        const uc = (u0 + u1) / 2;
        const ob = {
          x: f.center.x + f.tangent.x * uc + (f.normal.x * r.out) / 2,
          z: f.center.z + f.tangent.z * uc + (f.normal.z * r.out) / 2,
          y0,
          y1,
          r: r.out / 2,
        };
        return (
          !nearStrings.some((q) => stringBlocked(q, [ob])) &&
          !nearBanners.some(
            (q) =>
              q.y0 < y1 + 0.5 &&
              q.y1 > y0 - 0.5 &&
              Math.hypot(q.x - ob.x, q.z - ob.z) < q.w / 2 + r.out / 2 + 0.5,
          )
        );
      };
      coverWall(wall, cat, out, clear);
      const t = topTier(b);
      if (k > 0 || b.tags.cross || crowned.has(b.id) || b.tiers.length > 1 || !t || b.h > 40)
        return;
      const roof = {
        ...wall,
        x: f.center.x - f.normal.x * 0.8,
        z: f.center.z - f.normal.z * 0.8,
        h: t.y1 - f.y0,
      };
      roofBoard(roof, cat, out, (r) => {
        const alongX = f.side === 'px' || f.side === 'nx';
        const hu = (r.u1 - r.u0) / 2;
        const x = roof.x - f.normal.x * 0.7; // 간판과 뒤쪽 다리까지
        const z = roof.z - f.normal.z * 0.7;
        return !firstHit(
          L,
          signSolid(
            'box',
            x,
            z,
            alongX ? 1 : hu,
            alongX ? hu : 1,
            b.rotY,
            f.y0 + r.y0,
            f.y0 + r.y1,
            b.id,
          ),
        );
      });
    });
    yield;
  }
  return [...chunks.values()].filter((c) => c.quads.length > 0).map(bound);
}

function bound(c: WallSigns): WallChunk {
  let half = 0;
  let [x0, y0, z0] = [Infinity, Infinity, Infinity];
  let [x1, y1, z1] = [-Infinity, -Infinity, -Infinity];
  for (const q of [...c.quads, ...c.glows]) {
    x0 = Math.min(x0, q.x);
    x1 = Math.max(x1, q.x);
    y0 = Math.min(y0, q.y);
    y1 = Math.max(y1, q.y);
    z0 = Math.min(z0, q.z);
    z1 = Math.max(z1, q.z);
    half = Math.max(half, Math.hypot(q.w, q.h) / 2);
  }
  return {
    ...c,
    x: (x0 + x1) / 2,
    y: (y0 + y1) / 2,
    z: (z0 + z1) / 2,
    r: Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 + half,
  };
}
