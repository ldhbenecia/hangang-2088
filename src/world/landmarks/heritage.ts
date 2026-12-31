import {
  UNIT_CYL12,
  UNIT_CYL8,
  type GeoBuilder,
  type Style,
  type V3,
} from '../../buildings/builder';
import { FACADE } from '../../buildings/facadeTypes';
import { SEOUL_COLORS, face, hipRoof } from '../../buildings/seoul';
import { glow, plain, style, wash } from '../../buildings/shapes';
import { NEON } from '../../core/palette';
import { WALL } from '../../materials/layers';

// 옛 도시에 없던 이름난 건물. 원점에 짓고 정면은 +z, w는 정면의 폭이다
export type HeritageKind =
  | 'wallGate' // 돌 기단에 무지개문 하나, 단층 문루
  | 'shrine' // 종묘의 긴 신실
  | 'stoneHall' // 석조전
  | 'gothic' // 명동대성당
  | 'romanesque' // 성공회 서울대성당
  | 'arch' // 독립문
  | 'artsHall'; // 세종문화회관

const GRANITE = 0x7e7a70;
const PALE = 0x928c7e;
const BRICK = 0x5f3e33;
const DARK_BRICK = 0x4c3a34;
const COPPER = 0x3a5e54;
const ROOF_TILE = 0x6e3626;
const DOOR = 0x4a1c16;
const VOID = 0x0a0b0c;

// 벽 질감을 입힐 색. 나머지 색은 질감 없이 그린다
export const LAYER_OF: ReadonlyMap<number, number> = new Map([
  [GRANITE, WALL.concrete],
  [PALE, WALL.concrete],
  [BRICK, WALL.oldBrick],
  [DARK_BRICK, WALL.brownBrick],
  [COPPER, WALL.metalPanel],
]);

const P = (x: number, y: number, z: number): V3 => [x, y, z];
const Q = (a: number, y: number, b: number): V3 => [b, y, a]; // 용마루가 z를 따라간다

type Axis = typeof P;

// 용마루가 a축을 따라가는 맞배지붕
function gable(
  g: GeoBuilder,
  at: Axis,
  half: number, // 용마루 길이의 절반
  span: number, // 처마까지의 폭의 절반
  y: number,
  rise: number,
  roof: Style,
  end: Style,
  a0 = 0,
  b0 = 0,
): void {
  const p = (a: number, h: number, b: number): V3 => at(a0 + a, y + h, b0 + b);
  const inside = p(0, rise * 0.3, 0);
  for (const k of [-1, 1]) {
    face(
      g,
      [p(-half, 0, k * span), p(half, 0, k * span), p(half, rise, 0), p(-half, rise, 0)],
      roof,
      inside,
    );
    face(g, [p(k * half, 0, -span), p(k * half, 0, span), p(k * half, rise, 0)], end, inside);
  }
}

function pyramid(
  g: GeoBuilder,
  x: number,
  z: number,
  r: number,
  sides: number,
  y: number,
  rise: number,
  s: Style,
): void {
  const at = (i: number): V3 => {
    const a = ((i + 0.5) / sides) * Math.PI * 2;
    return [x + r * Math.cos(a), y, z + r * Math.sin(a)];
  };
  for (let i = 0; i < sides; i++)
    face(g, [at(i), at(i + 1), [x, y + rise, z]], s, [x, y + rise * 0.2, z]);
}

// 앞뒤로 뚫린 무지개문처럼 보이는 어두운 면
function archway(g: GeoBuilder, half: number, top: number, z: number, s: Style): void {
  const spring = top - half;
  const pts = [P(-half, 0, z), P(half, 0, z)];
  for (let i = 0; i <= 6; i++) {
    const a = (i / 6) * Math.PI;
    pts.push(P(Math.cos(a) * half, spring + Math.sin(a) * half, z));
  }
  face(g, pts, s, P(0, spring, z - Math.sign(z)));
}

const windows = (
  hex: number,
  cellW: number,
  cellH: number,
  winW: number,
  winH: number,
  windowY: number,
  lit = 0.7,
): Style =>
  style(FACADE.punched, hex, { cellW, cellH, winW, winH, windowY, seed: 0x33 / 1024, lit });

function wallGate(g: GeoBuilder, w: number, d: number, h: number): void {
  const base = h * 0.46;
  g.box(0, 0, 0, w, base, d, 0, wash(GRANITE, 0, 2.6, base * 0.3));
  for (const k of [-1, 1]) {
    archway(g, Math.min(2.2, w * 0.15), base * 0.78, k * (d / 2 + 0.05), plain(VOID, 0.9));
    g.box(0, base, k * (d / 2 - 0.25), w, 0.9, 0.5, 0, plain(GRANITE, 0.9));
    g.box(k * (w / 2 - 0.25), base, 0, 0.5, 0.9, d, 0, plain(GRANITE, 0.9));
  }
  const [hw, hd] = [w * 0.31, d * 0.27];
  const eave = h * 0.72;
  g.box(0, base, 0, hw * 2, eave - base, hd * 2, 0, plain(SEOUL_COLORS.wood, 0.9));
  g.box(0, eave - 0.6, 0, hw * 2 + 0.3, 0.6, hd * 2 + 0.3, 0, plain(SEOUL_COLORS.dancheong, 0.7));
  const red = wash(SEOUL_COLORS.column, base, 4, (eave - base) * 0.5);
  for (const i of [-1, -1 / 3, 1 / 3, 1])
    for (const k of [-1, 1])
      g.place(UNIT_CYL8, i * (hw + 0.5), base, k * (hd + 0.5), 0.2, eave - base, 0.2, 0, red);
  const tile = plain(SEOUL_COLORS.palaceTile, 0.55);
  hipRoof(
    g,
    P,
    hw + 1.8,
    hd + 1.8,
    eave - 0.5,
    h - eave + 0.5,
    tile,
    0.5,
    plain(SEOUL_COLORS.ridge, 0.7),
  );
}

function shrine(g: GeoBuilder, w: number, d: number, h: number): void {
  const [plinth, eave] = [1.3, 1.3 + h * 0.42];
  const porch = Math.min(3.6, d * 0.26);
  g.box(0, 0, 0, w, plinth, d, 0, wash(GRANITE, 0, 2.2, plinth));
  g.box(0, -4, 0, w, 4, d, 0, plain(GRANITE, 0.9)); // 비탈 아래쪽의 기단
  const depth = d - porch - 2;
  const zc = -d / 2 + 1 + depth / 2;
  g.box(0, plinth, zc, w - 2.4, eave - plinth, depth, 0, plain(DARK_BRICK, 0.9));
  const front = zc + depth / 2;
  const n = Math.max(3, Math.round((w - 2.4) / 4.4));
  const bay = (w - 2.4) / n;
  const red = wash(SEOUL_COLORS.column, plinth, 5, (eave - plinth) * 0.5);
  const door = wash(DOOR, plinth, 5, (eave - plinth) * 0.6);
  for (let i = 0; i <= n; i++) {
    const x = -w / 2 + 1.2 + i * bay;
    g.place(UNIT_CYL8, x, plinth, front + porch - 0.6, 0.28, eave - plinth, 0.28, 0, red);
    if (i === n) continue;
    for (const k of [-1, 1])
      g.box(x + bay / 2 + k * bay * 0.2, plinth + 0.3, front, bay * 0.36, 3, 0.2, 0, door);
  }
  g.box(0, eave - 0.55, front + porch - 0.6, w - 1.6, 0.55, 0.45, 0, plain(0x2c4a3e, 0.8));
  g.box(0, eave - 0.8, front + 0.2, w - 3, 0.1, 0.1, 0, glow(SEOUL_COLORS.uplight, 0.4));
  const wood = plain(SEOUL_COLORS.wood, 0.9);
  const rise = h - eave - 0.45;
  gable(g, P, w / 2 + 0.5, d / 2 + 0.7, eave, rise, plain(SEOUL_COLORS.palaceTile, 0.55), wood);
  g.box(0, eave - 0.04, 0, w + 0.9, 0.05, d + 1.3, 0, wood, true);
  g.box(0, h - 0.7, 0, w + 1, 0.7, 0.6, 0, plain(SEOUL_COLORS.ridge, 0.7));
}

function stoneHall(g: GeoBuilder, w: number, d: number, h: number): void {
  const [sx, sz, sy] = [w / 56, d / 41, h / 17.5];
  const stone = plain(PALE, 0.85);
  const lit = wash(PALE, 3 * sy, 3, 5 * sy);
  const zc = -5.4 * sz;
  const slab = (bw: number, y0: number, y1: number, bd: number, s: Style): void =>
    g.box(0, y0 * sy, zc, bw * sx, (y1 - y0) * sy, bd * sz, 0, s, true);
  slab(48, 0, 3, 31, windows(PALE, 3.8, 3 * sy, 1.2, 1.3, 0));
  slab(39, 3, 13, 23, windows(PALE, 3.8 * sx, 5 * sy, 1.5, 3, 3 * sy + 0.4));
  slab(49, 12.4, 14.2, 32, stone);
  slab(50, 14.2, 14.5, 33, stone);
  for (const k of [-1, 1]) {
    g.box(0, 14.5 * sy, zc + k * 16 * sz, 49 * sx, 1 * sy, 0.4, 0, stone);
    g.box(k * 24.3 * sx, 14.5 * sy, zc, 0.4, 1 * sy, 32 * sz, 0, stone);
  }
  const column = (x: number, z: number, r = 0.45): void =>
    g.place(UNIT_CYL12, x * sx, 3 * sy, z * sz, r, 9.4 * sy, r, 0, lit);
  for (let i = 0; i <= 12; i++) {
    const x = -23 + (46 / 12) * i;
    column(x, 9.4);
    if (i % 2 === 0) column(x, -20.2);
  }
  for (let i = 1; i < 7; i++) for (const k of [-1, 1]) column(k * 23, -20.2 + (29.6 / 7) * i);
  // 앞으로 나온 현관: 기둥 여섯과 삼각 박공
  const [porch, reach] = [16, 5];
  g.box(0, 0, (10 + reach / 2) * sz, porch * sx, 3 * sy, reach * sz, 0, stone);
  for (let i = 0; i < 6; i++) column(-7 + 2.8 * i, 10 + reach - 0.9, 0.55);
  g.box(0, 12.4 * sy, (10 + reach / 2) * sz, porch * sx, 2.1 * sy, reach * sz, 0, stone, true);
  gable(g, Q, (reach + 9) * 0.5 * sz, 8.4 * sx, 14.5 * sy, 3 * sy, stone, stone, 8 * sz);
  for (let k = 0; k < 6; k++) {
    const run = ((6 - k) / 6) * (d / 2 - 15 * sz);
    g.box(0, 0, 15 * sz + run / 2, 14 * sx, ((k + 1) / 6) * 3 * sy, run, 0, stone);
  }
  g.box(0, 3 * sy, 6.3 * sz, 3, 3.6, 0.2, 0, glow(NEON.windowWarm.hex, 0.35));
}

function gothic(g: GeoBuilder, w: number, d: number, h: number): void {
  const brick = plain(BRICK, 0.9);
  const trim = plain(DARK_BRICK, 0.9);
  const roof = plain(COPPER, 0.7);
  const [eave, ridge, aisle] = [h * 0.36, h * 0.5, h * 0.2];
  const nave = w * 0.44;
  const tower = w * 0.32;
  const back = -d / 2 + w * 0.3;
  const front = d / 2 - tower * 0.9;
  const len = front - back;
  const zc = (front + back) / 2;
  const pier = wash(DARK_BRICK, 0, 7, h * 0.16);
  const lancet = (y: number, high: number): Style =>
    windows(BRICK, 4.4, high * 1.6, 1.3, high, y, 2);
  g.box(0, 0, zc, w * 0.92, aisle, len, 0, lancet(1.6, aisle * 0.6));
  g.box(0, 0, zc, nave, eave, len, 0, lancet(aisle + 2.2, eave - aisle - 3));
  gable(g, Q, len / 2, nave / 2 + 0.4, eave, ridge - eave, roof, brick, zc);
  for (const k of [-1, 1]) {
    const [x0, x1] = [(k * nave) / 2, k * (w * 0.46 + 0.3)];
    const lean = [P(x0, aisle + 2, back), P(x0, aisle + 2, front)];
    lean.push(P(x1, aisle - 0.1, front), P(x1, aisle - 0.1, back));
    face(g, lean, roof, P(0, 0, zc));
    for (const z of [front, back]) {
      const end = [P(x0, aisle, z), P(x0, aisle + 2, z), P(x1, aisle - 0.1, z)];
      face(g, end, brick, P(0, aisle, zc));
    }
    const n = Math.round(len / 4.4);
    for (let i = 0; i <= n; i++)
      g.box(k * w * 0.47, 0, back + (len * i) / n, 0.9, aisle * 0.94, 0.7, 0, pier); // 버팀벽
  }
  const cross = back + len * 0.28;
  g.box(0, 0, cross, w * 0.98, eave, nave * 0.8, 0, lancet(3, eave * 0.55));
  gable(g, P, w * 0.49, nave * 0.4 + 0.4, eave, (ridge - eave) * 0.94, roof, brick, 0, cross);
  g.place(UNIT_CYL12, 0, 0, back, nave * 0.55, eave * 0.86, nave * 0.55, 0, lancet(3, eave * 0.5));
  pyramid(g, 0, back, nave * 0.6, 12, eave * 0.86, (ridge - eave) * 0.9, roof);
  // 정면의 종탑과 첨탑
  const tz = d / 2 - tower / 2;
  const belfry = h * 0.62;
  g.box(0, 0, tz, tower, belfry, tower, 0, windows(BRICK, tower / 2, 9, 1.5, 5.4, 9, 2));
  for (const y of [h * 0.18, h * 0.38, belfry - 0.7])
    g.box(0, y, tz, tower + 0.5, 0.6, tower + 0.5, 0, trim);
  for (const a of [-1, 1])
    for (const b of [-1, 1]) {
      const [x, z] = [(a * tower) / 2, tz + (b * tower) / 2];
      g.box(x, 0, z, 1.3, belfry + 1.6, 1.3, 0, wash(DARK_BRICK, 0, 7, h * 0.4));
      pyramid(g, x, z, 1, 4, belfry + 1.6, 4, roof);
    }
  pyramid(g, 0, tz, tower * 0.52, 8, belfry, h - belfry - 2, roof);
  g.box(0, h - 2.4, tz, 0.22, 2.4, 0.22, 0, plain(SEOUL_COLORS.ridge, 0.5));
  g.box(0, h - 1.1, tz, 1.3, 0.22, 0.22, 0, plain(SEOUL_COLORS.ridge, 0.5));
  archway(g, tower * 0.2, tower * 0.62, d / 2 + 0.06, glow(NEON.windowWarm.hex, 0.22));
}

function romanesque(g: GeoBuilder, w: number, d: number, h: number): void {
  const stone = plain(PALE, 0.9);
  const roof = plain(ROOF_TILE, 0.8);
  const nave = w * 0.41;
  const eave = h * 0.42;
  const rise = nave * 0.3;
  const round = (y: number, high: number): Style =>
    windows(PALE, 3.6, high * 1.8, 1.1, high, y, 1.8);
  g.box(0, 0, 0, nave, eave, d * 0.96, 0, round(2.4, 3.6));
  gable(g, Q, d * 0.48, nave / 2 + 0.5, eave, rise, roof, stone);
  const cross = -d * 0.12;
  g.box(0, 0, cross, w * 0.98, eave * 0.94, d * 0.25, 0, round(2.4, 3.4));
  gable(g, P, w * 0.49, d * 0.125 + 0.5, eave * 0.94, rise * 0.9, roof, stone, 0, cross);
  g.box(0, 0, d / 2 - d * 0.06, w * 0.6, eave * 0.72, d * 0.115, 0, round(2, 2.6));
  for (const k of [-1, 1]) {
    const [x, z] = [k * w * 0.26, d / 2 - d * 0.06];
    g.box(x, 0, z, 5, h * 0.56, 5, 0, windows(PALE, 2.5, 5, 0.9, 2.6, 3));
    pyramid(g, x, z, 4, 4, h * 0.56, h * 0.1, roof);
    for (const a of [-1, 1])
      g.box(x + a * 2.4, 0, z + 2.5, 0.6, h * 0.56, 0.4, 0, wash(PALE, 0, 3, h * 0.3));
  }
  const side = nave * 0.72;
  g.box(0, eave, cross, side, h * 0.8 - eave, side, 0, windows(PALE, 2.6, 5, 1.1, 3, eave + 3.4));
  g.box(0, h * 0.8 - 0.5, cross, side + 0.8, 0.5, side + 0.8, 0, stone);
  pyramid(g, 0, cross, side * 0.76, 4, h * 0.8, h * 0.17, roof);
  g.box(0, h * 0.95, cross, 0.2, h * 0.05, 0.2, 0, plain(SEOUL_COLORS.ridge, 0.5));
  archway(g, 1.9, 5, d / 2 + 0.3, glow(NEON.windowWarm.hex, 0.22));
}

function arch(g: GeoBuilder, w: number, d: number, h: number): void {
  const stone = wash(GRANITE, 0.4, 3, h * 0.4);
  const bw = Math.min(w * 0.94, h * 0.82);
  const bd = Math.min(d * 0.8, h * 0.46);
  const half = bw * 0.2;
  const top = h * 0.56;
  const spring = top - half;
  const body = h * 0.8;
  g.box(0, 0, 0, w, 0.4, d, 0, plain(GRANITE, 0.9));
  const pier = bw / 2 - half;
  for (const k of [-1, 1]) {
    g.box(k * (half + pier / 2), 0.4, 0, pier, body - 0.4, bd, 0, stone);
    for (const f of [-1, 1])
      g.box(k * (bw / 2 - 0.7), 0.4, f * (bd / 2 - 0.4), 1.8, body - 0.4, 1.4, 0, stone); // 모서리의 벽기둥
  }
  const steps = 12;
  for (let i = 0; i < steps; i++) {
    const [a, b] = [i / steps, (i + 1) / steps];
    const open = half * Math.sqrt(1 - b * b);
    const y = spring + half * a;
    for (const k of [-1, 1])
      g.box(k * ((open + half) / 2), y, 0, half - open, half / steps, bd, 0, stone, true);
  }
  g.box(0, top, 0, half * 2, body - top, bd, 0, stone, true);
  g.box(0, body, 0, bw + 1.2, h * 0.05, bd + 1.2, 0, plain(GRANITE, 0.9), true);
  g.box(0, body + h * 0.05, 0, bw, h * 0.1, bd, 0, plain(GRANITE, 0.9));
  g.box(0, h * 0.95, 0, bw + 0.7, h * 0.05, bd + 0.7, 0, plain(GRANITE, 0.9), true);
  for (const f of [-1, 1])
    g.box(0, h * 0.68, f * (bd / 2 + 0.05), half * 1.8, h * 0.07, 0.15, 0, plain(PALE, 0.9)); // 현판돌
}

function artsHall(g: GeoBuilder, w: number, d: number, h: number): void {
  const stone = plain(PALE, 0.85);
  const porch = 9;
  const eave = h * 0.7;
  const zc = -porch / 2;
  const deep = d - porch - 4;
  g.box(0, 0, zc, w * 0.94, eave, deep, 0, windows(PALE, 6.6, 7, 1.5, 4.6, 5, 0.9));
  const front = zc + deep / 2;
  // 큰 기둥 여섯 뒤로 불 켜진 유리 로비
  const lobby = style(FACADE.curtain, 0x2c3a40, {
    cellW: 2.2,
    cellH: 4,
    winW: 2,
    winH: 3.6,
    windowY: 2.4,
    seed: 0.2,
    lit: 1.6,
  });
  g.box(0, 2.4, front + 0.1, w * 0.66, eave - 4.4, 0.4, 0, lobby);
  g.box(0, 0, front + porch / 2, w * 0.94, 2.4, porch, 0, stone);
  const lit = wash(PALE, 2.4, 3, eave * 0.6);
  for (let i = 0; i < 6; i++) {
    const x = (i / 5 - 0.5) * w * 0.76;
    g.box(x, 2.4, front + porch - 2, 1.9, eave - 2.4, 1.9, 0, lit);
    g.box(x, eave - 1.4, front + porch - 2, 3.2, 1.4, 3.2, 0, stone); // 공포를 본뜬 기둥머리
  }
  for (let k = 0; k < 5; k++) {
    const run = 4 * (1 - k / 5);
    g.box(0, 0, front + porch + run / 2, w * 0.6, (2.4 * (k + 1)) / 5, run, 0, stone);
  }
  const roofZ = zc + porch / 2;
  g.box(0, eave, roofZ, w * 0.99, h * 0.09, deep + porch, 0, stone, true);
  g.box(0, eave + h * 0.09, zc, w * 0.88, h * 0.05, deep * 0.94, 0, plain(COPPER, 0.8));
  g.box(0, eave, -d * 0.2, w * 0.56, h - eave, d * 0.24, 0, windows(PALE, 5, 5, 1, 2, eave + 9)); // 무대탑
  // 2088년: 처마를 따라 심은 빛의 이음선
  const seam = glow(NEON.neonCyan.hex, 0.9);
  g.box(0, eave + 0.3, front + porch + 0.02, w * 0.985, 0.25, 0.1, 0, seam);
  for (const k of [-1, 1])
    g.box(k * w * 0.496, eave + 0.3, roofZ, 0.1, 0.25, deep + porch, 0, seam);
}

const FORMS: Record<HeritageKind, (g: GeoBuilder, w: number, d: number, h: number) => void> = {
  wallGate,
  shrine,
  stoneHall,
  gothic,
  romanesque,
  arch,
  artsHall,
};

export const emitHeritage = (
  kind: HeritageKind,
  g: GeoBuilder,
  w: number,
  d: number,
  h: number,
): void => FORMS[kind](g, w, d, h);
