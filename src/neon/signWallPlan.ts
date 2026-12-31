import type { NeonName } from '../core/palette';
import { createRng, type Rng } from '../core/random';
import { Anim } from './signAnim';
import type { FlatSign, Rect } from './signBase';
import type { SignQuad } from './signPack';
import type { WallCatalog, WallCellKind } from './signWallCatalog';

// 간판을 채울 벽 하나. u는 벽 가운데 기준 m(밖에서 볼 때 오른쪽이 +), y는 벽 아래 기준 m
export interface SignWall {
  x: number; // 벽 아래 가운데
  y: number;
  z: number;
  nx: number; // 바깥 법선
  nz: number;
  w: number;
  h: number;
  floorH: number;
  groundH: number; // 1층 높이, 간판은 그 위부터
  cover: number; // 0..1, 벽을 덮는 정도
  seed: number;
  zone: number; // 점등 지연
  blocked: readonly Rect[];
  fronts?: readonly Rect[]; // 1층 가게 유리 위의 간판 띠
}

// 벽에서 나온 자리까지 넣은 부피의 벽 좌표. 옆 건물이나 전구 줄에 걸리는지 부르는 쪽이 본다
export interface WallReach extends Rect {
  out: number;
}

export interface GlowQuad {
  x: number;
  y: number;
  z: number;
  nx: number;
  nz: number;
  w: number;
  h: number;
  cell: number;
  color: NeonName;
  alpha: number;
  wash: boolean; // 벽에 비친 간판 빛, 아니면 떠 있는 홀로 간판
  zone: number;
}

export interface SignBox {
  x: number;
  y: number; // 상자 가운데
  z: number;
  nx: number;
  nz: number;
  w: number;
  h: number;
  d: number; // 법선 방향 두께
}

export interface WallSigns {
  quads: SignQuad[];
  glows: GlowQuad[];
  boxes: SignBox[];
}

export const emptyWallSigns = (): WallSigns => ({ quads: [], glows: [], boxes: [] });

const EDGE = 0.6;
const PARAPET = 0.7;
const PANEL_OUT = 0.24; // m, 납작한 간판 판의 앞면
export const FRONT_OUT = 0.34; // m, 가게 위에 덧댄 간판 틀보다 앞
const WASH_OUT = 0.17; // m, 창틀과 벽돌 돌출보다 앞
const WASH_SPREAD = 6; // m
const BLADE_GAP = 0.18;
const BLADE_T = 0.16; // m, 돌출 간판 상자 두께
export const HOLO_OUT = 0.5;
const DEAD = 0.04; // 꺼진 간판의 비율
const DIM = 0.14; // 반쯤 나간 간판

const overlaps = (a: Rect, b: Rect): boolean =>
  a.u0 < b.u1 && b.u0 < a.u1 && a.y0 < b.y1 && b.y0 < a.y1;

interface Pen {
  wall: SignWall;
  cat: WallCatalog;
  rng: Rng;
  out: WallSigns;
  taken: Rect[];
  used: Set<number>;
  clear: (r: WallReach) => boolean;
}

function claim(p: Pen, r: Rect, out: number): boolean {
  const { w, h } = p.wall;
  if (r.u0 < -w / 2 + EDGE || r.u1 > w / 2 - EDGE || r.y1 > h - PARAPET) return false;
  if (p.taken.some((o) => overlaps(o, r)) || !p.clear({ ...r, out })) return false;
  p.taken.push(r);
  return true;
}

// 한 벽에서 같은 셀은 다 돌고 나서야 다시 쓴다
function pick(p: Pen, kind: WallCellKind): number {
  const list = p.cat.byKind[kind];
  let i = p.rng.int(0, list.length - 1);
  for (let k = 0; k < list.length && p.used.has(list[i] ?? -1); k++) i = (i + 1) % list.length;
  const cell = list[i] ?? 0;
  p.used.add(cell);
  return cell;
}

function at(wall: SignWall, u: number, y: number, out: number): Pick<SignQuad, 'x' | 'y' | 'z'> {
  return {
    x: wall.x + wall.nz * u + wall.nx * out,
    y: wall.y + y,
    z: wall.z - wall.nx * u + wall.nz * out,
  };
}

function dimOf(rng: Rng): number {
  const r = rng.next();
  return r < DEAD ? 0 : r < DEAD + DIM ? 0.45 : 1;
}

function animOf(rng: Rng, kind: WallCellKind): FlatSign['anim'] {
  if (kind === 'mover') return Anim.frames;
  if (kind === 'ticker') return Anim.ticker;
  const r = rng.next();
  return r < 0.05 ? Anim.flicker : r < 0.07 && kind !== 'poster' ? Anim.broken : Anim.none;
}

// 발광 글자(어두운 판)는 멀리서 밝게, 색 면이 넓은 간판은 하얗게 타지 않게
function glowing(p: Pen, cell: number): FlatSign['kind'] {
  const c = p.cat.cells[cell];
  return c && c.style === 'tube' && c.kind !== 'poster' ? 'band' : 'ad';
}

function wash(p: Pen, r: Rect, color: NeonName, dim: number): void {
  if (dim < 0.4 || !p.rng.chance(0.4)) return; // 겹쳐 쌓이므로 일부만
  const w = r.u1 - r.u0 + WASH_SPREAD;
  const h = r.y1 - r.y0 + WASH_SPREAD;
  p.out.glows.push({
    ...at(p.wall, (r.u0 + r.u1) / 2, (r.y0 + r.y1) / 2, WASH_OUT),
    nx: p.wall.nx,
    nz: p.wall.nz,
    w,
    h,
    cell: p.cat.byKind.blob[0] ?? 0,
    color,
    alpha: 0.4 * dim,
    wash: true,
    zone: p.wall.zone,
  });
}

function flat(p: Pen, kind: WallCellKind, r: Rect, front = PANEL_OUT): boolean {
  if (!claim(p, r, front + 0.02)) return false;
  const { wall, rng } = p;
  const cell = pick(p, kind);
  const color = p.cat.cells[cell]?.color ?? 'neonWhite';
  const dim = dimOf(rng);
  const u = (r.u0 + r.u1) / 2;
  const y = (r.y0 + r.y1) / 2;
  const w = r.u1 - r.u0;
  const h = r.y1 - r.y0;
  p.out.quads.push({
    kind: glowing(p, cell),
    ...at(wall, u, y, front),
    nx: wall.nx,
    nz: wall.nz,
    w,
    h,
    cell,
    color,
    anim: animOf(rng, kind),
    zone: wall.zone,
    seed: rng.int(0, 1e6),
    doubleSided: false,
    dim,
  });
  p.out.boxes.push({
    ...at(wall, u, y, front / 2),
    nx: wall.nx,
    nz: wall.nz,
    w: w + 0.1,
    h: h + 0.1,
    d: front - 0.03,
  });
  wash(p, r, color, dim);
  return true;
}

function strip(p: Pen, r: Rect, color: NeonName, out: number): void {
  p.out.quads.push({
    kind: 'band',
    ...at(p.wall, (r.u0 + r.u1) / 2, (r.y0 + r.y1) / 2, out),
    nx: p.wall.nx,
    nz: p.wall.nz,
    w: r.u1 - r.u0,
    h: r.y1 - r.y0,
    cell: 0,
    color,
    anim: Anim.strip,
    zone: p.wall.zone,
    seed: p.rng.int(0, 1e6),
    doubleSided: false,
    dim: 1,
  });
}

// 벽에 수직인 상자: 양면에 글자, 길 쪽 모서리에 발광 띠
function blade(p: Pen, u: number, y0: number, h: number): boolean {
  const { wall, rng } = p;
  const w = Math.min(1.5, Math.max(0.75, h * 0.25));
  const r: Rect = { u0: u - 0.25, u1: u + 0.25, y0, y1: y0 + h };
  if (!claim(p, r, BLADE_GAP + w + 0.1)) return false;
  const cell = pick(p, 'blade');
  const color = p.cat.cells[cell]?.color ?? 'neonRed';
  const dim = dimOf(rng);
  const anim = animOf(rng, 'blade');
  const seed = rng.int(0, 1e6);
  const tx = wall.nz;
  const tz = -wall.nx;
  const mid = BLADE_GAP + w / 2;
  for (const side of [-1, 1]) {
    p.out.quads.push({
      kind: glowing(p, cell),
      ...at(wall, u + (side * BLADE_T) / 2 + side * 0.01, y0 + h / 2, mid),
      nx: tx * side,
      nz: tz * side,
      w,
      h,
      cell,
      color,
      anim,
      zone: wall.zone,
      seed,
      doubleSided: false,
      dim,
    });
  }
  const edge = BLADE_GAP + w + 0.05;
  if (dim > 0.4)
    strip(p, { u0: u - 0.05, u1: u + 0.05, y0: y0 + 0.06, y1: y0 + h - 0.06 }, color, edge);
  p.out.boxes.push({
    ...at(wall, u, y0 + h / 2, mid),
    nx: wall.nx,
    nz: wall.nz,
    w: BLADE_T,
    h: h + 0.1,
    d: w + 0.08,
  });
  return true;
}

function holo(p: Pen, u: number, y: number, size: number): void {
  const { wall, rng } = p;
  const across = rng.chance(0.65); // 길을 따라 걸을 때 바로 읽히게 벽에 수직으로
  const reach = across ? HOLO_OUT + size : HOLO_OUT + 1.2;
  const half = across ? 0.3 : size / 2;
  if (!p.clear({ u0: u - half, u1: u + half, y0: y - size / 2, y1: y + size / 2, out: reach }))
    return;
  const cell = pick(p, 'holo');
  p.out.glows.push({
    ...at(wall, u, y, across ? HOLO_OUT + size / 2 : reach),
    nx: across ? wall.nz : wall.nx,
    nz: across ? -wall.nx : wall.nz,
    w: size,
    h: size,
    cell,
    color: p.cat.cells[cell]?.color ?? 'neonCyan',
    alpha: rng.range(0.45, 0.6),
    wash: false,
    zone: wall.zone,
  });
}

// 가게 하나에 가로 간판 하나. 좁으면 짧은 간판
function front(p: Pen, f: Rect): void {
  const h = Math.min(1.1, f.y1 - f.y0);
  const room = f.u1 - f.u0;
  if (h < 0.35 || room < h * 1.6 || !p.rng.chance(0.85)) return;
  const kind = room > h * 5 ? 'band' : 'tag';
  const w = Math.min(room, h * (kind === 'band' ? 6.3 : 3.15));
  const u = (f.u0 + f.u1) / 2;
  flat(p, kind, { u0: u - w / 2, u1: u + w / 2, y0: f.y0, y1: f.y0 + h }, FRONT_OUT);
}

// 벽 하나를 간판으로 덮는다. 같은 벽은 언제나 같은 간판이 된다
export function coverWall(
  wall: SignWall,
  cat: WallCatalog,
  out: WallSigns,
  clear: (r: WallReach) => boolean = () => true,
): void {
  const rng = createRng((wall.seed ^ 0x51f15e) >>> 0);
  const half = wall.w / 2 - EDGE;
  const y0 = wall.groundH + 0.25;
  const top = wall.h - PARAPET;
  const c = wall.cover;
  const p: Pen = { wall, cat, rng, out, taken: [...wall.blocked], used: new Set(), clear };
  for (const f of wall.fronts ?? []) front(p, f);
  if (half < 1.5 || top - y0 < 1.6 || c <= 0) return;

  if (rng.chance(0.55 * c)) {
    const color = rng.pick(['neonCyan', 'neonMagenta', 'neonOrange', 'neonRed'] as const);
    for (const s of [-1, 1]) {
      const r = { u0: s * (half - 0.08) - 0.08, u1: s * (half - 0.08) + 0.08, y0, y1: top };
      if (claim(p, r, 0.12)) strip(p, r, color, 0.1);
    }
  }
  if (half > 3 && rng.chance(0.6 * c)) {
    const h = rng.range(0.55, 0.8);
    flat(p, 'ticker', { u0: -half + 0.3, u1: half - 0.3, y0, y1: y0 + h });
  }

  const step = 10 - 3 * c; // 이보다 촘촘하면 사이에 가로 간판이 들어가지 못한다
  for (let u = -half + rng.range(0.3, 1.2); u <= half - 0.3; u += step * rng.range(0.8, 1.25)) {
    let y = y0 + 0.9 + rng.range(0, 0.8);
    while (y < top - 1.5) {
      const h = Math.min(top - y, wall.floorH * rng.pick([0.8, 1.2, 1.2, 1.8, 2.4]));
      if (rng.chance(0.9 * c)) blade(p, u, y, h);
      y += h + rng.range(0.25, 1);
    }
  }

  // 창을 가린 큰 그림. 건물이 넓고 높을수록 여럿
  const tries = Math.round(((wall.w * (top - y0)) / 20) * c);
  for (let i = 0; i < tries; i++) {
    const kind = rng.pick(['poster', 'poster', 'mover', 'roof'] as const);
    const aspect = kind === 'poster' ? 2 / 3 : kind === 'mover' ? 1 : 500 / 256;
    const h = Math.min(
      (top - y0) * 0.9,
      kind === 'poster' ? rng.range(3.2, 7) : rng.range(2.2, 4.4),
      (2 * half) / aspect,
    );
    const w = h * aspect;
    const u = rng.range(-half + w / 2, half - w / 2);
    const y = rng.range(y0, Math.max(y0, top - h));
    flat(p, kind, { u0: u - w / 2, u1: u + w / 2, y0: y, y1: y + h });
  }

  // 남은 자리는 층마다 두 줄씩 가로 간판
  const rows = Math.floor((top - y0) / (wall.floorH / 2));
  for (let k = 0; k < rows; k++) {
    if (!rng.chance(1.2 * c)) continue; // 줄째로 비운다. 자리마다 뽑으면 다시 뽑느라 성긴 벽도 다 찬다
    const y = y0 + (k * wall.floorH) / 2 + 0.08;
    const h = Math.min(wall.floorH / 2 - 0.2, rng.range(1, 1.5));
    for (let u = -half + rng.range(0, 0.8); u < half - 1;) {
      const kind = rng.chance(0.5) ? 'band' : 'tag';
      const w = h * (kind === 'band' ? 6.3 : 3.15);
      const r = { u0: u, u1: u + w, y0: y, y1: y + h };
      const ok = rng.chance(k % 2 ? 0.6 * c : 0.95 * c) && flat(p, kind, r);
      u += ok ? w + rng.range(0.15, 0.5) : 0.9;
    }
  }

  // 그래도 남은 틈은 작은 간판으로
  for (let y = y0 + 0.1; y < top - 1; y += 0.7) {
    for (let u = -half + rng.range(0, 0.6); u < half - 1;) {
      const kind = rng.chance(0.6) ? 'tag' : 'mover';
      const h = kind === 'tag' ? rng.range(0.75, 1.1) : rng.range(1.1, 1.7);
      const w = h * (kind === 'tag' ? 3.15 : 1);
      const ok = rng.chance(0.6 * c * c) && flat(p, kind, { u0: u, u1: u + w, y0: y, y1: y + h });
      u += ok ? w + rng.range(0.1, 0.4) : 0.8;
    }
  }

  const holos = Math.round(c * rng.range(0.4, 1.8));
  for (let i = 0; i < holos; i++)
    holo(p, rng.range(-half, half), wall.groundH + rng.range(1.6, 6), rng.range(2, 3.4));
}

// 옥상 앞쪽에 세우는 큰 입간판과 다리. wall.y + wall.h가 옥상 바닥이다
export function roofBoard(
  wall: SignWall,
  cat: WallCatalog,
  out: WallSigns,
  clear: (r: WallReach) => boolean = () => true,
  room = Infinity, // m, 옥상 위로 세울 수 있는 높이. 정해져 있으면 바로 뒤에 증축 층이 있어 얇게 세운다
): void {
  const rng = createRng((wall.seed ^ 0x2007) >>> 0);
  const thin = room < Infinity;
  const lift = thin ? 0.4 : 1.3;
  const w = Math.min(13, wall.w * 0.85, ((room - lift) * 500) / 256);
  const h = (w * 256) / 500;
  const r = { u0: -w / 2, u1: w / 2, y0: wall.h + lift, y1: wall.h + lift + h };
  if (w < 5 || !rng.chance(wall.cover * 0.8) || !clear({ ...r, y0: wall.h + 0.1, out: 0.3 }))
    return;
  const list = cat.byKind.roof;
  const cell = rng.pick(list);
  const face = { nx: wall.nx, nz: wall.nz };
  out.quads.push({
    kind: 'ad',
    ...at(wall, 0, r.y0 + h / 2, 0),
    ...face,
    w,
    h,
    cell,
    color: cat.cells[cell]?.color ?? 'neonWhite',
    anim: Anim.none,
    zone: wall.zone,
    seed: rng.int(0, 1e6),
    doubleSided: false,
    dim: 1,
  });
  out.boxes.push({
    ...at(wall, 0, r.y0 + h / 2, -0.12),
    ...face,
    w: w + 0.2,
    h: h + 0.2,
    d: 0.2,
  });
  const legs = w > 9 ? 4 : 3;
  for (let i = 0; i < legs; i++) {
    const u = -w / 2 + 0.4 + ((w - 0.8) * i) / (legs - 1);
    for (const d of thin ? [-0.3] : [-0.35, -1.5])
      out.boxes.push({
        ...at(wall, u, wall.h + (lift + h * 0.7) / 2, d),
        ...face,
        w: 0.12,
        h: lift + h * 0.7,
        d: 0.12,
      });
    if (!thin)
      out.boxes.push({ ...at(wall, u, r.y0 + h * 0.55, -0.9), ...face, w: 0.09, h: 0.09, d: 1.2 });
  }
}
