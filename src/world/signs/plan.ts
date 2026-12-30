import {
  linearHue,
  packBoxes,
  packFlat,
  packGlow,
  type BoxPack,
  type FlatPack,
  type GlowPack,
  type SignQuad,
} from '../../neon/signPack';
import type { NeonName } from '../../core/palette';
import type { WallCatalog } from '../../neon/signWallCatalog';
import {
  coverWall,
  emptyWallSigns,
  FRONT_OUT,
  roofBoard,
  type WallSigns,
} from '../../neon/signWallPlan';
import type { SignWall, TilePart } from '../buildings/types';
import { TILE_SIZE } from '../format';
import { placeNames, shopsIn, type NameSign, type Shop } from './names';

export interface Sphere {
  x: number; // 타일 원점 기준 m
  y: number;
  z: number;
  r: number;
}

export interface SignChunk extends Sphere {
  flat: FlatPack; // 넓은 것부터. 멀면 앞쪽만 그린다
  glow: GlowPack;
  boxes: BoxPack;
}

export interface PlacedName extends Pick<NameSign, 'text' | 'style' | 'color' | 'seed'> {
  x: number;
  y: number;
  z: number;
  nx: number;
  nz: number;
  w: number;
  h: number;
}

export interface NameChunk extends Sphere {
  names: PlacedName[];
}

// 벽 하나의 비슷한 색 간판을 합친 빛(src/lighting/spillField.ts의 SpillSource와 같다)
export interface SignLight {
  x: number; // 타일 원점 기준 m
  y: number;
  z: number;
  nx: number;
  nz: number;
  r: number; // 선형 색 × 세기
  g: number;
  b: number;
  reach: number;
}

export interface TileSigns {
  lights: SignLight[];
  chunks: SignChunk[];
  names: NameChunk[];
}

export interface SignJob {
  walls: readonly SignWall[];
  ids: ArrayLike<number>;
  shops: readonly Shop[]; // 타일 전체. 조각 가장자리에서도 둘레의 가게를 센다
  part?: TilePart;
}

const CHUNK = TILE_SIZE / 2;
const NAME_CHUNK = TILE_SIZE / 4;
const MAX_H = 45; // m, 이 위는 큰 화면의 몫
const COVER = { alley: 0.8, avenue: 0.75, quiet: 0.12 } as const;
const SHOP_REACH = 45; // m
const LIT_AREA = 4; // m², 이보다 좁은 색은 둘레를 밝히지 못한다
const NAME_OUT = 0.27; // m, 뒤에 받친 판(signWallPlan의 PANEL_OUT)보다 앞

// 둘레의 가게가 많을수록 더 덮는다. 가게가 없는 업무 지구와 주택가는 성기다
export function coverOf(w: SignWall, shops: readonly Shop[]): number {
  let n = 0;
  for (const s of shops) if (Math.hypot(s.x - w.x, s.z - w.z) < SHOP_REACH) n++;
  return COVER[w.mood] * (0.35 + 0.65 * Math.min(1, n / 5));
}

export function planTileSigns(job: SignJob, cat: WallCatalog): TileSigns {
  const names = placeNames(shopsIn(job.shops, job.ids, job.part), job.walls, job.ids);
  const byWall = new Map<number, NameSign[]>();
  for (const n of names) byWall.set(n.wall, [...(byWall.get(n.wall) ?? []), n]);
  const chunks = new Map<string, WallSigns>();
  const placed = new Map<string, PlacedName[]>();
  const lights: SignLight[] = [];
  job.walls.forEach((w, i) => {
    const key = `${Math.floor(w.x / CHUNK)}_${Math.floor(w.z / CHUNK)}`;
    const out = chunks.get(key) ?? emptyWallSigns();
    chunks.set(key, out);
    const cover = coverOf(w, job.shops);
    const base = { ...w, cover, seed: Math.floor(w.seed * 0x7fffffff), zone: 0.3 + 0.4 * w.seed };
    if (w.roof) {
      roofBoard({ ...base, h: 0, cover: cover * 0.6 }, cat, out, undefined, w.h);
      return;
    }
    const own = byWall.get(i) ?? [];
    const from = out.quads.length;
    const pad = own.map((n) => ({
      u0: n.rect.u0 - 0.1,
      u1: n.rect.u1 + 0.1,
      y0: n.rect.y0 - 0.1,
      y1: n.rect.y1 + 0.1,
    }));
    coverWall(
      {
        ...base,
        h: Math.min(MAX_H, w.h),
        blocked: [...w.blocked, ...pad],
        ...(w.mood === 'quiet' ? {} : { fronts: w.shops }),
      },
      cat,
      out,
    );
    for (const n of own) placeName(w, n, cat, out, placed);
    lights.push(...wallLights(w, out.quads.slice(from)));
  });
  return {
    lights,
    chunks: [...chunks.values()].filter((c) => c.quads.length > 0).map((c) => pack(c, cat)),
    names: [...placed.values()].map((list) => ({ ...sphereOf(list), names: list })),
  };
}

function wallLights(w: SignWall, quads: readonly SignQuad[]): SignLight[] {
  const sums = new Map<NeonName, { x: number; y: number; z: number; area: number }>();
  for (const q of quads) {
    const area = q.w * q.h * (q.dim ?? 1);
    const s = sums.get(q.color) ?? { x: 0, y: 0, z: 0, area: 0 };
    s.x += q.x * area;
    s.y += q.y * area;
    s.z += q.z * area;
    s.area += area;
    sums.set(q.color, s);
  }
  return [...sums]
    .filter(([, s]) => s.area > LIT_AREA)
    .map(([color, s]) => {
      const k = Math.min(1, s.area / 40);
      const [r, g, b] = linearHue(color);
      return {
        x: s.x / s.area,
        y: s.y / s.area,
        z: s.z / s.area,
        nx: w.nx,
        nz: w.nz,
        r: r * k,
        g: g * k,
        b: b * k,
        reach: 10 + 6 * k,
      };
    });
}

function placeName(
  w: SignWall,
  n: NameSign,
  cat: WallCatalog,
  out: WallSigns,
  placed: Map<string, PlacedName[]>,
): void {
  const u = (n.rect.u0 + n.rect.u1) / 2;
  const front = n.rect.y0 < w.groundH ? FRONT_OUT + 0.03 : NAME_OUT;
  const y = w.y + (n.rect.y0 + n.rect.y1) / 2;
  const width = n.rect.u1 - n.rect.u0;
  const height = n.rect.y1 - n.rect.y0;
  const at = (d: number): { x: number; y: number; z: number } => ({
    x: w.x + w.nz * u + w.nx * d,
    y,
    z: w.z - w.nx * u + w.nz * d,
  });
  const face = { nx: w.nx, nz: w.nz, w: width, h: height };
  // 상호 글자는 가까이에서만 굽는다. 그때까지는 뒤에 받친 보통 간판이 보인다
  const tags = cat.byKind.tag;
  const cell = tags[n.seed % tags.length] ?? 0;
  out.quads.push({
    kind: 'ad',
    ...at(front - 0.04),
    ...face,
    cell,
    color: cat.cells[cell]?.color ?? 'neonWhite',
    anim: 0,
    zone: 0.4,
    seed: n.seed,
    doubleSided: false,
    dim: 1,
  });
  out.boxes.push({
    ...at(front / 2 - 0.035),
    ...face,
    w: width + 0.1,
    h: height + 0.1,
    d: front - 0.07,
  });
  const p: PlacedName = { ...n, ...at(front), ...face };
  const key = `${Math.floor(p.x / NAME_CHUNK)}_${Math.floor(p.z / NAME_CHUNK)}`;
  const list = placed.get(key);
  if (list) list.push(p);
  else placed.set(key, [p]);
}

function sphereOf(
  list: readonly { x: number; y: number; z: number; w: number; h: number }[],
): Sphere {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  let half = 0;
  for (const q of list) {
    [q.x, q.y, q.z].forEach((v, i) => {
      lo[i] = Math.min(lo[i] ?? v, v);
      hi[i] = Math.max(hi[i] ?? v, v);
    });
    half = Math.max(half, Math.hypot(q.w, q.h) / 2);
  }
  const mid = (i: number): number => ((lo[i] ?? 0) + (hi[i] ?? 0)) / 2;
  const [x, y, z] = [mid(0), mid(1), mid(2)];
  return { x, y, z, r: Math.hypot((hi[0] ?? 0) - x, (hi[1] ?? 0) - y, (hi[2] ?? 0) - z) + half };
}

const wide = (a: { w: number; h: number }, b: { w: number; h: number }): number =>
  b.w * b.h - a.w * a.h;

function pack(c: WallSigns, cat: WallCatalog): SignChunk {
  return {
    ...sphereOf([...c.quads, ...c.glows]),
    flat: packFlat(cat.cells, c.quads.sort(wide)),
    glow: packGlow(cat.cells, c.glows),
    boxes: packBoxes(c.boxes.sort(wide)),
  };
}

export const signBuffers = (t: TileSigns): ArrayBuffer[] =>
  t.chunks.flatMap(({ flat: f, glow: g, boxes: b }) =>
    [
      f.iPos,
      f.iDir,
      f.iSize,
      f.iRect,
      f.iAnim,
      f.iHue,
      g.iPos,
      g.iColor,
      g.iRect,
      g.iParam,
      g.iSize,
      b.matrix,
    ].map((a) => a.buffer as ArrayBuffer),
  );
