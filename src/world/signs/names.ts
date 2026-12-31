import type { NeonName } from '../../core/palette';
import { createRng } from '../../core/random';
import type { BandStyle } from '../../neon/signWallCopy';
import { PointKind, UNIT, type WorldTile } from '../format';
import type { SignWall, TilePart, WallRect } from '../buildings/types';

export interface Shop {
  text: string;
  x: number; // 타일 원점 기준 m
  z: number;
  level: number; // 0이 1층
  building: number; // OSM id, 건물 밖이면 0
  seed: number;
}

export interface NameSign {
  text: string;
  style: BandStyle;
  color: NeonName;
  wall: number; // walls의 순번
  rect: WallRect;
  seed: number;
}

const SIGNED = new Set<number>([
  PointKind.shop,
  PointKind.food,
  PointKind.cafe,
  PointKind.bar,
  PointKind.convenience,
  PointKind.bank,
  PointKind.pharmacy,
  PointKind.medical,
  PointKind.hotel,
  PointKind.office,
  PointKind.service,
]);
const MAX_CHARS = 11;
const REACH = 12; // m, 건물에 묶이지 않은 가게가 벽을 찾는 거리
const CLIMB = 6; // 제 층이 다 찼으면 위로 이만큼까지 찾는다
const STYLES: readonly BandStyle[] = ['tube', 'tube', 'box', 'led', 'cloth', 'acryl'];
const COLORS: readonly NeonName[] = [
  'neonCyan',
  'neonMagenta',
  'neonRed',
  'neonOrange',
  'neonAmber',
  'neonTeal',
];

// 상호를 간판에 들어갈 길이로 다듬는다. 간판으로 쓸 수 없으면 빈 글
export function signText(name: string): string {
  let s = name
    .replace(/[([].*$/, '')
    .replace(
      /[^\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}A-Za-z0-9&'.,!?+\- ]/gu,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim();
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(s)) return '';
  if (/[릳숖슌싵웻읿]/.test(s)) return ''; // 글꼴 원본에 없는 글자
  if (/^[a-z]{8,}$/.test(s)) return ''; // 자판을 잘못 두고 친 이름
  while (s.length > MAX_CHARS && s.includes(' ')) s = s.slice(0, s.lastIndexOf(' '));
  return s.length > MAX_CHARS || s.length < 1 ? '' : s;
}

export function shopsOf(tile: WorldTile): Shop[] {
  const P = tile.points;
  const out: Shop[] = [];
  for (let i = 0; i < P.count; i++) {
    if (!SIGNED.has(P.kind[i] ?? 0)) continue;
    const text = signText(tile.strings[P.name[i] ?? 0] ?? '');
    if (!text) continue;
    const row = P.building[i] ?? 0;
    out.push({
      text,
      x: (P.x[i] ?? 0) * UNIT,
      z: (P.z[i] ?? 0) * UNIT,
      level: Math.max(0, P.level[i] ?? 0),
      building: row > 0 ? (tile.buildings.id[row - 1] ?? 0) : 0,
      seed: P.seed[i] ?? 0,
    });
  }
  return out;
}

// 조각이 맡는 가게. 제 건물이 있으면 그 건물이 든 조각, 없으면 가게가 선 조각이라 이웃 조각과 겹치지 않는다.
// 헐린 건물의 가게는 어느 조각에도 들지 않는다
export function shopsIn(shops: readonly Shop[], ids: ArrayLike<number>, part?: TilePart): Shop[] {
  const mine = new Set(Array.from(ids));
  return shops.filter((s) =>
    s.building > 0
      ? mine.has(s.building)
      : !part || (s.x >= part.x0 && s.x < part.x1 && s.z >= part.z0 && s.z < part.z1),
  );
}

// 글자 높이에 대한 간판의 폭. 한글은 네모, 영문은 반쯤
export function signAspect(text: string): number {
  let units = 0;
  for (const c of text) units += c === ' ' ? 0.35 : /[\u3131-\uD79D]/.test(c) ? 1 : 0.62;
  return Math.min(9, Math.max(1.8, units * 0.76 + 0.7));
}

const hit = (a: WallRect, b: WallRect): boolean =>
  a.u0 < b.u1 && b.u0 < a.u1 && a.y0 < b.y1 && b.y0 < a.y1;

// 가게마다 제 건물의 가까운 벽, 제 층에 상호 간판을 단다. 자리가 없으면 건너뛴다
export function placeNames(
  shops: readonly Shop[],
  walls: readonly SignWall[],
  ids: ArrayLike<number>,
): NameSign[] {
  const taken = new Map<number, WallRect[]>();
  const out: NameSign[] = [];
  const project = (w: SignWall, s: Shop): { u: number; d: number } => {
    const dx = s.x - w.x;
    const dz = s.z - w.z;
    const u = dx * w.nz - dz * w.nx;
    const over = Math.max(0, Math.abs(u) - w.w / 2);
    return { u, d: Math.hypot(over, dx * w.nx + dz * w.nz) };
  };
  for (const s of shops) {
    const near = walls
      .map((w, i) => ({
        w,
        i,
        ...project(w, s),
        own: s.building > 0 && ids[w.building] === s.building,
      }))
      .filter((q) => !q.w.roof && (q.own || q.d < REACH))
      .sort((a, b) => Number(b.own) - Number(a.own) || a.d - b.d)
      .slice(0, 3);
    const rng = createRng(s.seed >>> 0);
    const aspect = signAspect(s.text);
    for (const { w, i, u } of near) {
      const used = taken.get(i) ?? [];
      const rect = seat(w, used, u, s.level, aspect, rng.range(0.75, 1.15));
      if (!rect) continue;
      used.push(rect);
      taken.set(i, used);
      out.push({
        text: s.text,
        style: rng.pick(STYLES),
        color: rng.pick(COLORS),
        wall: i,
        rect,
        seed: s.seed,
      });
      break;
    }
  }
  return out;
}

function seat(
  w: SignWall,
  used: readonly WallRect[],
  u: number,
  level: number,
  aspect: number,
  size: number,
): WallRect | null {
  const free = (r: WallRect): boolean =>
    r.u0 >= -w.w / 2 + 0.2 &&
    r.u1 <= w.w / 2 - 0.2 &&
    r.y1 <= w.h - 0.3 &&
    !used.some((o) => hit(o, r)) &&
    !w.blocked.some((o) => hit(o, r));
  if (level === 0) {
    const fronts = [...w.shops].sort(
      (a, b) => Math.abs((a.u0 + a.u1) / 2 - u) - Math.abs((b.u0 + b.u1) / 2 - u),
    );
    for (const f of fronts.slice(0, 3)) {
      const width = Math.min(f.u1 - f.u0, aspect * Math.min(size, f.y1 - f.y0));
      const h = width / aspect;
      if (h < 0.35) continue;
      const c = (f.u0 + f.u1) / 2;
      const r = { u0: c - width / 2, u1: c + width / 2, y0: f.y0, y1: f.y0 + h };
      if (free(r)) return r;
    }
  }
  const h = Math.min(size, w.floorH / 2 - 0.2, (w.w - 0.5) / aspect);
  const half = (h * aspect) / 2;
  if (h < 0.4) return null;
  const lim = w.w / 2 - 0.25 - half;
  for (let k = 0; k <= CLIMB; k++) {
    const y0 = w.groundH + Math.max(0, level - 1) * w.floorH + (k * w.floorH) / 2 + 0.15;
    for (const du of [0, 2, -2, 4.5, -4.5]) {
      const c = Math.min(lim, Math.max(-lim, u + du));
      const r = { u0: c - half, u1: c + half, y0, y1: y0 + h };
      if (free(r)) return r;
    }
  }
  return null;
}
