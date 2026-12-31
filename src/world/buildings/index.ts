import { FACADE } from '../../buildings/facadeTypes';
import { createRng } from '../../core/random';
import { panel, strip } from './edge';
import { groundFloor, planBays } from './ground';
import { lookOf, resolveUse, type Look, type Use } from './looks';
import { mast } from './mast';
import { orientedBox, toShape, type P2, type Shape } from './outline';
import { broadRoof, dressWall, extend, roofLife, stackModules } from './retrofit';
import { crown, flatCap, flatRoof, pitchedRoof } from './roof';
import {
  mainFront,
  NeighbourIndex,
  readEdges,
  RoadIndex,
  type Edge,
  type Neighbour,
} from './street';
import type {
  BuildingInput,
  BuildLevel,
  TileBuildingsInput,
  TileBuildingsMesh,
  TilePart,
} from './types';
import { makeStyle, MeshWriter, plain, type Style, wash } from './writer';

export { meshBuffers } from './types';
export type {
  BuildingInput,
  BuildingUse,
  BuildLevel,
  BuildingRole,
  RoadInput,
  SignWall,
  TilePart,
  TileBuildingsInput,
  TileBuildingsMesh,
} from './types';

interface Prepared extends Neighbour {
  b: BuildingInput;
}

interface Context {
  roads: RoadIndex;
  others: NeighbourIndex;
  groundAt: ((x: number, z: number) => number) | undefined;
  level: BuildLevel;
}

const UNDER = 0.4; // m, 지면 격자와 어긋나도 밑이 뜨지 않게 묻는 깊이
const CROWN_MIN = 45; // m
const BROAD = 3000; // m², 이보다 넓은 옥상은 줄을 맞춰 채운다

// near만 재질에서 벽 질감과 때를 곱해 어두워진다. 같은 자리에서 잰 평균 밝기가 맞도록 나머지의 색(sRGB)을 낮춘다
const DIM: Record<BuildLevel, number> = { near: 1, mid: 0.94, far: 0.88 };

export function buildTileBuildings(
  input: TileBuildingsInput,
  level: BuildLevel,
  part?: TilePart,
): TileBuildingsMesh | null {
  const all: Prepared[] = [];
  for (const b of input.buildings) {
    if (b.role === 'gone') continue;
    const shape = toShape(b.rings);
    if (shape && b.height > (b.minHeight ?? 0) + 0.3)
      all.push({ b, shape, top: b.baseY + b.height });
  }
  const ctx: Context = {
    roads: new RoadIndex(input.roads),
    others: new NeighbourIndex(all.filter((p) => !p.b.minHeight)),
    groundAt: input.groundAt,
    level,
  };
  const w = new MeshWriter(DIM[level]);
  const ids: number[] = [];
  const starts = [0];
  for (const p of all) {
    if (part && !within(p.shape, part)) continue;
    building(w, p, ctx, ids.length);
    ids.push(p.b.id);
    starts.push(w.indexCount);
  }
  return w.finish(ids, starts);
}

function within(s: Shape, p: TilePart): boolean {
  const xs = s.outer.map((q) => q.x);
  const zs = s.outer.map((q) => q.z);
  const x = (Math.min(...xs) + Math.max(...xs)) / 2;
  const z = (Math.min(...zs) + Math.max(...zs)) / 2;
  return x >= p.x0 && x < p.x1 && z >= p.z0 && z < p.z1;
}

const seedOf = (id: number): number => (id ^ Math.floor(id / 4294967296)) >>> 0;

const DIGNIFIED = new Set<Use>(['heritage', 'religious', 'shed', 'canopy']); // 덧대지 않는다

function building(w: MeshWriter, p: Prepared, ctx: Context, index: number): void {
  const { b, shape } = p;
  const { level } = ctx;
  if (b.use === 'mast') {
    w.groundY = b.baseY;
    mast(w, orientedBox(shape.outer), b.baseY, b.height, level);
    return;
  }
  const rng = createRng(seedOf(b.id));
  const lookRng = createRng(rng.int(0, 1e9));
  const bayRng = createRng(rng.int(0, 1e9));
  const roofRng = createRng(rng.int(0, 1e9));
  const seed = rng.int(1, 900) / 1024; // 셰이더가 1/1024 단위로 되돌린다
  const edges = readEdges(shape.outer, ctx.roads, ctx.others, p);
  const front = mainFront(edges);
  const fe = edges[front];
  const use = resolveUse(b, shape.area, Math.max(-1, ...edges.map((e) => e.rank)), lookRng);
  const look = lookOf(b, use, lookRng);
  const groundAt = ctx.groundAt ?? (() => b.baseY);
  const top = b.baseY + b.height;
  const box = orientedBox(shape.outer);

  w.groundY = b.baseY;
  if (use === 'canopy' || b.minHeight) {
    const y0 = b.baseY + (b.minHeight ?? Math.max(b.height - 0.5, b.height * 0.85));
    const s = wallStyle(look, top - y0 > 4 ? use : 'canopy', 10, y0, look.floorH, seed);
    for (const e of [...edges, ...holeEdges(shape)]) upper(w, e, y0, top, sized(s, look, e.len));
    flatCap(w, shape.outer, shape.holes, y0, plain(look.trim, y0), true);
    flatCap(w, shape.outer, shape.holes, top, plain(look.roof, top));
    if (use === 'canopy' && !b.minHeight) posts(w, shape, b.baseY, y0, look);
    return;
  }

  const door = fe ? groundAt((fe.a.x + fe.b.x) / 2, (fe.a.z + fe.b.z) / 2) : b.baseY;
  const datum = Math.min(Math.max(door, b.baseY), top - 2.4);
  w.groundY = datum;
  const giwa = use === 'heritage';
  const pitched = giwa
    ? 'giwa'
    : b.roof === 'gabled' || b.roof === 'hipped'
      ? b.roof
      : use === 'house' && b.height < 8 && box.fill > 0.86 && roofRng.chance(0.3)
        ? 'gabled'
        : null;
  const rise = pitched
    ? Math.min(b.roofHeight || Math.max(1.2, box.d * (giwa ? 0.32 : 0.25)), (top - datum) * 0.45)
    : 0;
  const eave = top - rise;
  const groundTop = eave - datum < look.groundH + 2.2 ? eave : datum + look.groundH;
  const parapet = pitched || use === 'shed' ? 0 : b.height > 30 ? 1.2 : 0.9;
  const floors = Math.max(1, Math.round((eave - groundTop) / look.floorH));
  const floorH = groundTop < eave ? (eave - groundTop) / floors : look.floorH;
  const style = wallStyle(look, use, b.height, groundTop, floorH, seed);
  const y0 = b.baseY - UNDER;

  const old = b.role !== 'keep' && !DIGNIFIED.has(use);
  const wallSeed = roofRng.int(0, 1e9);
  // 창이 시작하는 높이. 낮은 이웃이 붙은 벽은 이웃 지붕 위의 첫 층부터, 창이 없는 벽은 Infinity
  const above = (e: Edge): number => {
    if (e.len < 1.4) return Infinity;
    if (e.partyTop === -Infinity) return groundTop;
    const k = Math.max(0, Math.ceil((e.partyTop + 0.5 - groundTop) / floorH));
    return floors - k >= 2 ? groundTop + k * floorH : Infinity;
  };
  edges.forEach((e, i) => {
    const hidden = e.partyTop >= eave - 0.5;
    if (level === 'far') {
      const blind = above(e) === Infinity || groundTop >= eave;
      const s = blind ? wallPlain(look, groundTop) : sized(faceStyle(style, use, e), look, e.len);
      const from = blind ? y0 : above(e);
      if (!blind) upper(w, e, y0, from, wallPlain(look, groundTop));
      upper(w, e, from, eave, s);
      return;
    }
    const bays = hidden || e.partyTop > datum ? [] : planBays(use, e, i === front, bayRng);
    const shops = groundFloor(
      w,
      { edge: e, look, y0, top: groundTop, groundAt, datum },
      bays,
      level,
    );
    if (use === 'heritage' && !hidden) colonnade(w, e, look, datum, eave, level);
    if (groundTop >= eave) return;
    const from = above(e);
    const blind = from === Infinity;
    const s = blind ? wallPlain(look, groundTop) : sized(faceStyle(style, use, e), look, e.len);
    if (!blind) upper(w, e, groundTop, from, wallPlain(look, groundTop));
    upper(w, e, blind ? groundTop : from, eave + parapet, s, eave);
    if (!old || blind) return;
    const bay = s.type === FACADE.plain ? look.bay : s.cellW;
    dressWall(
      w,
      {
        edge: e,
        look,
        use,
        y0: datum,
        y1: groundTop,
        y2: eave,
        floorH,
        bay,
        main: i === front,
        building: index,
        seed,
        shops,
        name: b.name,
      },
      level,
      createRng(wallSeed + i * 7919),
    );
  });
  for (const e of level === 'far' ? [] : holeEdges(shape)) {
    upper(w, e, y0, groundTop, wallPlain(look, groundTop));
    if (groundTop < eave)
      upper(
        w,
        e,
        groundTop,
        eave + (level === 'near' ? 0 : parapet),
        sized(style, look, e.len),
        eave,
      );
  }
  if (pitched) return pitchedRoof(w, shape, box, eave, rise, pitched, look, roofRng);

  if (old) {
    const deck = createRng(wallSeed + 104729);
    const room = Math.max(0, (b.maxTop ?? Infinity) - eave - 1.5);
    const ext = extend(w, shape, box, eave, room, b.height, seed, deck);
    const grown = ext.y > eave;
    if (level === 'far') {
      flatCap(w, shape.outer, shape.holes, eave, plain(look.roof, eave, 0.92));
      if (grown) flatCap(w, ext.shape.outer, [], ext.y, plain(look.roof, ext.y, 0.92));
      return;
    }
    const rest = room - (ext.y - eave);
    const props = {
      ...ext,
      parapet: grown ? 0 : parapet,
      look,
      use,
      height: b.height,
      seed,
      room: rest,
    };
    if (grown) flatCap(w, shape.outer, shape.holes, eave, plain(look.roof, eave, 0.92));
    flatRoof(w, props, level, roofRng);
    const deckY = level === 'near' ? ext.y : ext.y + props.parapet; // mid는 난간 높이에 지붕을 덮는다
    if (ext.shape.area > BROAD) {
      broadRoof(w, { ...ext, y: deckY }, rest, seed, level, deck);
      return;
    }
    roofLife(w, { ...ext, y: deckY }, rest, level, deck);
    stackModules(w, ext, rest, seed, level, deck);
    return;
  }
  if (level === 'far') {
    flatCap(w, shape.outer, shape.holes, eave, plain(look.roof, eave, 0.92));
    return;
  }
  let roof = { shape, y: eave };
  if (b.height >= CROWN_MIN && shape.area > 250) {
    roof = crown(w, shape, eave + parapet, b.height, sized(style, look, 12), roofRng);
    if (roof.shape === shape) roof.y = eave;
  }
  const stepped = roof.shape !== shape;
  flatRoof(
    w,
    {
      shape: roof.shape,
      box: stepped ? orientedBox(roof.shape.outer) : box,
      y: roof.y,
      parapet: stepped ? 0 : parapet,
      look,
      use,
      height: b.height,
      seed,
    },
    level,
    roofRng,
  );
}

// 한옥의 붉은 기둥과 처마 밑 단청 띠. 밤에는 기단의 조명이 벽과 기둥을 아래에서 비춘다
function colonnade(
  w: MeshWriter,
  e: Edge,
  look: Look,
  y0: number,
  y1: number,
  level: BuildLevel,
): void {
  if (e.len < 2) return;
  panel(w, e, 0, e.len, y1 - 0.7, y1, plain(0x1f5a55, y0, 0.7), 0.12);
  const reach = (y1 - y0) * 0.4;
  const wall = { ...wash(look.wall, y0, 5, reach), layer: look.layer };
  panel(w, e, 0, e.len, y0, y1 - 0.7, wall, 0.06);
  const dado = { ...wash(0x3f251c, y0, 5, reach), layer: look.layer };
  panel(w, e, 0, e.len, y0, y0 + (y1 - y0) * 0.42, dado, 0.09); // 회벽 아래의 나무 벽
  if (level !== 'near') return;
  const n = Math.max(1, Math.round(e.len / 3));
  const red = wash(0x5a1a14, y0, 3, reach);
  for (let i = 0; i <= n; i++) strip(w, e, (e.len * i) / n, 0.32, y0, y1, 0.22, red);
}

const wallPlain = (look: Look, y: number): Style => ({
  ...plain(look.wall, y),
  layer: look.layer,
});

function wallStyle(
  look: Look,
  use: Use,
  height: number,
  windowY: number,
  floorH: number,
  seed: number,
): Style {
  if (look.type === FACADE.plain || use === 'canopy') return wallPlain(look, windowY);
  return makeStyle(look.type, look.wall, {
    layer: look.layer,
    cellW: look.bay,
    cellH: use === 'warehouse' ? Math.max(4, height * 0.8) : floorH,
    winW: look.winW,
    winH: Math.min(look.winH, floorH - 1),
    windowY,
    seed,
    lit: use === 'office' || use === 'civic' ? 0.65 : use === 'shed' ? 0.3 : 1.1,
    param: look.present,
  });
}

// 아파트는 남쪽이 거실, 북쪽이 복도, 짧은 옆면은 민벽
function faceStyle(s: Style, use: Use, e: Edge): Style {
  if (use !== 'apartment' || s.type !== FACADE.aptSouth) return s;
  if (e.len < 14) return { ...s, type: FACADE.punched, cellW: 4, winW: 1.1, winH: 1.2, param: 0.5 };
  return e.n.z > -0.2 ? s : { ...s, type: FACADE.aptCorridor, cellW: 3, winW: 0.9, winH: 0.9 };
}

// 창 칸이 벽 양 끝에서 잘리지 않게 칸 너비를 벽 길이에 맞춘다
function sized(s: Style, look: Look, len: number): Style {
  if (s.type === FACADE.plain) return s;
  const target = s.type === look.type ? look.bay : s.cellW;
  const n = Math.max(1, Math.round(len / target));
  const cellW = len / n;
  return { ...s, cellW, winW: Math.min(s.winW, cellW - (s.type === FACADE.curtain ? 0.1 : 0.5)) };
}

function upper(w: MeshWriter, e: Edge, y0: number, y1: number, s: Style, split = y1): void {
  w.street = e.rank >= 0;
  const rows =
    split < y1
      ? [[y0, split, s] as const, [split, y1, { ...plain(s.hex, y0), layer: s.layer }] as const]
      : [[y0, y1, s] as const];
  for (const [lo, hi, st] of rows)
    if (hi - lo > 1e-3)
      w.quad([e.a.x, lo, e.a.z], [e.b.x, lo, e.b.z], [e.b.x, hi, e.b.z], [e.a.x, hi, e.a.z], st, [
        0,
        e.len,
        e.len,
        0,
      ]);
  w.street = false;
}

const holeEdges = (shape: Shape): Edge[] =>
  shape.holes.flatMap((h) =>
    h.map((a, i): Edge => {
      const b = h[(i + 1) % h.length] as P2;
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      const n = { x: -(b.z - a.z) / len, z: (b.x - a.x) / len };
      return { a, b, n, len, rank: -1, score: 0, partyTop: -Infinity, tight: false };
    }),
  );

function posts(w: MeshWriter, shape: Shape, y0: number, y1: number, look: Look): void {
  const s = plain(look.trim, y0, 0.5);
  for (const p of shape.outer.slice(0, 12))
    w.box(p.x, y0 - UNDER, p.z, 0.25, y1 - y0 + UNDER, 0.25, 0, s);
}
