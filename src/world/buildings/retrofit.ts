import { FACADE } from '../../buildings/facadeTypes';
import { scaleHex } from '../../core/color';
import { NEON } from '../../core/palette';
import type { Rng } from '../../core/random';
import { WALL } from '../../materials/layers';
import { at, hang, panel, slab, strip } from './edge';
import type { Look, Use } from './looks';
import { inShape, insetRing, orientedBox, toWorld, type Box, type Shape } from './outline';
import { ACCENTS, ringWalls, spot } from './roof';
import type { Edge } from './street';
import type { BuildLevel, WallRect } from './types';
import { glow, makeStyle, plain, type MeshWriter, type Style, type V3 } from './writer';

// 옛 서울 층: 60년 동안 덧댄 것들. 난수는 두 LOD가 같은 순서로 써야 해서 mid가 그리지 않는 것은 뒤에 둔다

const MODULE = [
  0x46362e, 0x384244, 0x4e493a, 0x484c4c, 0x30383c, 0x565248, 0x3a3036, 0x343e38, 0x5a3a2a,
];
const RUST = [0x3a2a22, 0x46301f, 0x2e2c2a];
const PIPE = [0x54585a, 0x3c3630, 0x2e3436, 0x4a382e];
const TARP = [0x5a3420, 0x24384e, 0x2a4438, 0x54504a, 0x4a2624, 0x34243e];
const FLOOR = 2.7; // m, 증축 층고
const TUBE = [NEON.neonMagenta.hex, NEON.neonCyan.hex, NEON.neonOrange.hex, NEON.neonRed.hex];

const windows = (hex: number, y: number, seed: number, bay: number, lit = 1.3): Style =>
  makeStyle(FACADE.punched, hex, {
    cellW: bay,
    cellH: FLOOR,
    winW: bay * 0.55,
    winH: 1.1,
    windowY: y,
    seed,
    lit,
    param: 0.8,
    layer: WALL.corrugated,
  });

export interface Extension {
  shape: Shape;
  box: Box;
  y: number; // 새 옥상
  skin: number; // 증축한 벽의 색
}

// 옥상 위로 한두 층에서 여러 층까지, 원래 벽과 다른 재질로 올린 몸통
export function extend(
  w: MeshWriter,
  shape: Shape,
  box: Box,
  y: number,
  room: number, // m, 더 올릴 수 있는 높이
  height: number,
  seed: number,
  rng: Rng,
): Extension {
  const skin = rng.pick(MODULE);
  const want = height < 9 ? rng.int(1, 3) : height < 20 ? rng.int(1, 4) : rng.int(2, 5);
  const p = rng.next();
  const inset = 0.5 + rng.next() * 1.6;
  const lit = rng.pick(ACCENTS);
  const floors = Math.min(want, Math.floor(room / FLOOR));
  const ring = p < 0.72 && shape.area > 35 ? insetRing(shape.outer, inset) : null;
  if (!ring || floors < 1 || shape.holes.length > 0) return { shape, box, y, skin };
  const top = y + floors * FLOOR;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i] as { x: number; z: number };
    const b = ring[(i + 1) % ring.length] as { x: number; z: number };
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const s =
      len < 1.6 ? plain(skin, y) : windows(skin, y, seed, len / Math.max(1, Math.round(len / 2.4)));
    w.quad([a.x, y, a.z], [b.x, y, b.z], [b.x, top, b.z], [a.x, top, a.z], s, [0, len, len, 0]);
  }
  if (p < 0.3) ringWalls(w, ring, top - 0.22, top - 0.1, glow(lit, 1.8));
  const area = shape.area * 0.8;
  return { shape: { outer: ring, holes: [], area }, box: orientedBox(ring), y: top, skin };
}

const SHEET = [0x4a3226, 0x3a4246, 0x524638, 0x2e3a38, 0x5a3a28]; // 골강판
const STAIN = [0x24282a, 0x3e403c, 0x2e3a32, 0x4a463c, 0x1c1e20];

// 옛 옥상의 바닥: 덧바른 방수 얼룩, 골강판 지붕을 인 헛간, 분홍 생육등을 켠 온실
export function roofLife(
  w: MeshWriter,
  r: Pick<Extension, 'shape' | 'box' | 'y'>,
  room: number,
  level: BuildLevel,
  rng: Rng,
): void {
  const { shape, box, y } = r;
  if (shape.area < 45) return;
  const rot = box.rotY;
  const stains = Math.min(7, 2 + Math.floor(shape.area / 90));
  for (let i = 0; i < stains; i++) {
    const [a, b] = [
      rng.range(2, Math.max(2.5, box.w * 0.4)),
      rng.range(1.5, Math.max(2, box.d * 0.4)),
    ];
    const p = spot(r, a, b, rng);
    const s = { ...plain(rng.pick(STAIN), y, rng.range(0.55, 0.95)), layer: WALL.concrete };
    if (!p || (level !== 'near' && i > 2)) continue;
    const lift = level === 'near' ? 0.03 : 0.2; // 멀리서 깊이가 겹치지 않게
    lid(w, p.x, y + lift + i * 0.01, p.z, a, b, rot, s);
  }
  if (room < 3) return;
  const n = Math.min(3, Math.floor(shape.area / 110) + (rng.chance(0.5) ? 1 : 0));
  for (let i = 0; i < n; i++) {
    const long = rng.range(4, Math.max(4.5, Math.min(11, box.w * 0.4)));
    const deep = rng.range(2.8, 4.5);
    const p = spot(r, long, deep, rng);
    const house = rng.chance(0.35);
    const hex = rng.pick(SHEET);
    const h = rng.range(2.1, 2.7);
    if (!p) continue;
    if (house) {
      w.box(p.x, y, p.z, long, h, deep, rot, plain(0x1c2626, y, 0.25));
      const pink = glow(NEON.neonMagenta.hex, 0.55);
      for (const k of [-0.3, 0, 0.3]) {
        const [dx, dz] = [Math.sin(rot) * k * deep, Math.cos(rot) * k * deep];
        lid(w, p.x + dx, y + h + 0.06, p.z + dz, long * 0.92, 0.22, rot, pink);
      }
      continue;
    }
    w.box(p.x, y, p.z, long, h, deep, rot, {
      ...plain(scaleHex(hex, 0.8), y),
      layer: WALL.corrugated,
    });
    const eave = { ...plain(hex, y, 0.6), layer: WALL.corrugated };
    lid(w, p.x, y + h + 0.12, p.z, long + 0.7, deep + 0.7, rot, eave, 0.5);
  }
}

// 수평으로(또는 뒤로 갈수록 tilt만큼 높게) 덮은 판
function lid(
  w: MeshWriter,
  x: number,
  y: number,
  z: number,
  long: number,
  deep: number,
  rot: number,
  s: Style,
  tilt = 0,
): void {
  const [c, n] = [Math.cos(rot), Math.sin(rot)];
  const at4 = (u: number, v: number): V3 => [
    x + (c * u * long + n * v * deep) / 2,
    y + (v < 0 ? tilt : 0),
    z + (c * v * deep - n * u * long) / 2,
  ];
  w.quad(at4(-1, 1), at4(1, 1), at4(1, -1), at4(-1, -1), s);
}

// 옥상에 얹은 가건물: 컨테이너와 조립 모듈이 두세 겹으로 엇갈려 쌓인다
export function stackModules(
  w: MeshWriter,
  r: Extension,
  room: number,
  seed: number,
  level: BuildLevel,
  rng: Rng,
): void {
  if (r.shape.area < 30) return;
  const n = Math.min(5, 1 + Math.floor(r.shape.area / 70));
  for (let i = 0; i < n; i++) {
    const long = 3.6 + rng.next() * 2.6;
    const deep = 2.3 + rng.next() * 0.6;
    const p = spot(r, long, deep, rng);
    const tall = 1 + Math.floor(rng.next() * 2.6);
    const turn = rng.chance(0.25) ? Math.PI / 2 : 0;
    const hexes = [rng.pick(MODULE), rng.pick(MODULE), rng.pick(MODULE)];
    const slip = [0, (rng.next() - 0.5) * 1.6, (rng.next() - 0.5) * 2];
    const neon = rng.chance(0.3) ? rng.pick(TUBE) : 0;
    if (!p || (level !== 'near' && i > 1)) continue;
    const rot = r.box.rotY + turn;
    for (let k = 0; k < tall && (k + 1) * FLOOR <= room; k++) {
      const y = r.y + k * FLOOR + 0.15;
      const dx = Math.cos(rot) * (slip[k] as number);
      const dz = -Math.sin(rot) * (slip[k] as number);
      const s = windows(hexes[k] as number, y, (seed + k * 0.11 + i * 0.07) % 1, long / 2, 1.6);
      const foot = k ? 0 : 0.17; // 맨 아래 칸은 옥상 바닥에 붙인다. 뜨면 그림자가 떨어져 보인다
      w.box(p.x + dx, y - foot, p.z + dz, long, FLOOR - 0.2 + foot, deep, rot, s, k > 0);
      if (neon && k === tall - 1 && level === 'near') {
        const lid = y + FLOOR - 0.2;
        w.box(p.x + dx, lid, p.z + dz, long + 0.1, 0.08, deep + 0.1, rot, glow(neon, 1.6));
        w.box(
          p.x + dx,
          lid + 0.08,
          p.z + dz,
          long + 0.3,
          0.06,
          deep + 0.3,
          rot,
          plain(0x24282a, y),
        );
      }
    }
  }
}

const PITCH = 19; // m, 넓은 옥상의 줄 간격
const CELLS = 80;

// 역, 시장, 공장의 넓은 옥상: 줄마다 천창, 태양광판, 설비, 가건물이 늘어선다
export function broadRoof(
  w: MeshWriter,
  r: Pick<Extension, 'shape' | 'box' | 'y'>,
  room: number,
  seed: number,
  level: BuildLevel,
  rng: Rng,
): void {
  const { box, shape, y } = r;
  const pitch = Math.max(PITCH, Math.sqrt((box.w * box.d) / CELLS));
  const [cols, rows] = [Math.floor((box.w - 4) / pitch), Math.floor((box.d - 4) / pitch)];
  const rot = box.rotY;
  for (let j = 0; j < rows; j++) {
    const row = rng.next();
    const hex = rng.pick(MODULE);
    for (let i = 0; i < cols; i++) {
      const [pick, size, slip, tone] = [rng.next(), rng.next(), rng.next(), rng.next()];
      const long = pitch * (0.6 + size * 0.25);
      const u = (i - (cols - 1) / 2) * pitch;
      const v = (j - (rows - 1) / 2) * pitch;
      const fits = [-1, 1].every((a) =>
        [-1, 1].every((b) => {
          const p = toWorld(box, u + (a * long) / 2, v + b * 4.5);
          return inShape(shape, p.x, p.z);
        }),
      );
      if (!fits || pick < 0.12) continue;
      const p = toWorld(box, u, v);
      if (row < 0.4 && room > 3) {
        const glass = makeStyle(FACADE.curtain, 0x2c3a40, {
          cellW: long / Math.round(long / 2),
          cellH: 2.2,
          winW: 1.6,
          winH: 1.7,
          windowY: y,
          seed: (seed + i * 0.13 + j * 0.31) % 1,
          lit: 1.4,
        });
        w.box(p.x, y, p.z, long, 2.2, 4.6, rot, glass);
        const cover = { ...plain(0x2a3032, y, 0.6), layer: WALL.metalPanel };
        w.box(p.x, y + 2.2, p.z, long + 0.8, 0.3, 5.6, rot, cover);
      } else if (row < 0.6 && room > 2.5) {
        const cell = plain(0x141c2a, y, 0.25);
        for (const k of level === 'near' ? [-1, 0, 1] : [0]) {
          const q = toWorld(box, u, v + k * 3);
          lid(w, q.x, y + 0.4, q.z, long, level === 'near' ? 2.2 : 7.5, rot, cell, 1.1);
        }
      } else if (row < 0.82 || room < 6) {
        const body = {
          ...plain(scaleHex(0x8a8e8e, 0.4 + 0.3 * tone), y, 0.7),
          layer: tone < 0.4 ? WALL.rust : WALL.metalPanel,
        };
        const h = Math.min(room, 1.8 + size * 1.6);
        if (h < 1) continue;
        w.box(p.x, y, p.z, long * 0.45, h, 3.4, rot, body);
        const q = toWorld(box, u + long * 0.36, v);
        w.drum(q.x, y, q.z, 1.5, h * 0.8, { ...body, layer: WALL.paintedRust });
        if (level !== 'near') continue;
        w.box(p.x, y + 0.3, p.z, long, 0.7, 0.8, rot, { ...body, layer: WALL.corrugated });
      } else {
        const tall = Math.min(1 + Math.floor(tone * 3), Math.floor(room / FLOOR));
        for (let k = 0; k < tall; k++) {
          const q = toWorld(box, u + (k % 2 ? slip - 0.5 : 0) * 2, v);
          const skin = scaleHex(hex, 1 - k * 0.12);
          const s = windows(skin, y + k * FLOOR, (seed + k * 0.11 + i * 0.07) % 1, long / 5, 1.5);
          w.box(q.x, y + k * FLOOR, q.z, long * 0.8, FLOOR - 0.1, 5, rot, s, k > 0);
        }
      }
    }
  }
}

export interface OldWall {
  edge: Edge;
  look: Look;
  use: Use;
  y0: number; // 땅
  y1: number; // 1층 천장
  y2: number; // 원래 벽의 꼭대기
  floorH: number;
  bay: number; // m, 창 한 칸
  main: boolean;
  building: number;
  seed: number;
  shops: WallRect[];
  name: string | undefined;
}

export function dressWall(w: MeshWriter, o: OldWall, level: BuildLevel, rng: Rng): void {
  const { edge: e, y1, y2 } = o;
  if (e.len < 3 || e.partyTop > -Infinity || y2 - y1 < 2) return;
  const street = e.rank >= 0;
  w.street = street;
  const floors = Math.max(1, Math.round((y2 - y1) / o.floorH));
  const blocked: WallRect[] = [];
  if (floors >= 4 && e.len > 9 && !e.tight) patches(w, o, floors, level, rng);
  if (street && e.len > 5) blocked.push(...bulges(w, o, floors, level, rng));
  if (floors >= 6 && e.len > 12 && !e.tight) blocked.push(...belts(w, o, floors, level, rng));
  if (o.y2 - o.y1 > 15 && e.len > 9) blocked.push(...exoFrame(w, o, floors, level, rng));
  if (street) signWall(w, o, blocked);
  if (level === 'near' && !e.tight) {
    services(w, o, street, rng);
    units(w, o, floors, street ? 0.22 : 0.4, rng);
    fixtures(w, o, street);
    if (street) {
      cables(w, o, rng);
      if (e.rank <= 1) canopy(w, o, rng);
    } else if (floors >= 2 && e.len > 6 && rng.chance(0.35)) stairs(w, o, floors, rng);
  }
  w.street = false;
}

// 높은 옛 건물이 두른 내진 외골격: 기둥, 네 층마다 테, 엇갈린 가새. 이음새 몇 줄만 빛난다
function exoFrame(
  w: MeshWriter,
  o: OldWall,
  floors: number,
  level: BuildLevel,
  rng: Rng,
): WallRect[] {
  const out: WallRect[] = [];
  const { edge: e, y1, y2, floorH } = o;
  const steel = {
    ...plain(rng.pick([0x24292c, 0x2e3032, 0x382c26]), y1, 0.5),
    layer: WALL.paintedRust,
  };
  const seam = glow(rng.pick(ACCENTS), 1.3);
  const n = Math.max(1, Math.round(e.len / 9));
  const bays = Math.max(1, Math.round(floors / 4));
  const h = (floors * floorH) / bays;
  const lean = rng.int(0, 1);
  const lit = rng.int(0, n);
  for (let i = 0; i <= n; i++) {
    const u = Math.min(e.len - 0.35, Math.max(0.35, (e.len * i) / n));
    if (level === 'near') strip(w, e, u, 0.6, y1, y2 + 2, 0.7, steel);
    else panel(w, e, u - 0.3, u + 0.3, y1, y2 + 2, steel, 0.7);
    out.push({ u0: u - 0.3 - e.len / 2, u1: u + 0.3 - e.len / 2, y0: y1 - o.y0, y1: y2 - o.y0 });
    if (i === lit) panel(w, e, u - 0.06, u + 0.06, y1, y2 + 2, seam, 0.72);
  }
  for (let k = 0; k <= bays; k++) {
    const y = Math.min(y1 + k * h, y2 - 0.3);
    if (level !== 'near') {
      panel(w, e, 0, e.len, y, y + 0.45, steel, 0.6);
      continue;
    }
    slab(w, e, 0, e.len, y, y + 0.45, 0.6, steel);
    if (k === bays) break;
    for (let i = 0; i < n; i++) {
      const up = (i + k + lean) % 2 === 0;
      const [a, b] = [(e.len * i) / n, (e.len * (i + 1)) / n];
      const [ya, yb] = up ? [y, y + h] : [y + h, y];
      const t = 0.42;
      w.quad(
        at(e, a, ya, 0.55),
        at(e, b, yb, 0.55),
        at(e, b, yb + t, 0.55),
        at(e, a, ya + t, 0.55),
        steel,
      );
    }
  }
  return out;
}

// 한 층을 통째로 벽 밖으로 넓힌 증축 띠
function belts(w: MeshWriter, o: OldWall, floors: number, level: BuildLevel, rng: Rng): WallRect[] {
  const out: WallRect[] = [];
  const { edge: e, y1, floorH, bay } = o;
  const n = Math.min(3, Math.round(floors / 6));
  for (let i = 0; i < n; i++) {
    const f = Math.floor(((i + 0.3 + rng.next() * 0.5) * floors) / n);
    const from = rng.next() * 0.45 * e.len;
    const wide = Math.min(e.len - from, e.len * rng.range(0.3, 0.75));
    const hex = rng.pick(MODULE);
    const seed = rng.int(1, 900) / 1024;
    const edgeLit = rng.chance(0.4) ? rng.pick(TUBE) : 0;
    if (f >= floors || wide < 5) continue;
    const y = y1 + f * floorH;
    const s = { ...windows(hex, y, seed, bay * 0.8, 1.6), cellH: floorH };
    const under = plain(0x1e2224, y1, 0.7);
    const u0 = from - e.len / 2;
    out.push({ u0, u1: u0 + wide, y0: y - o.y0, y1: y + floorH - 0.1 - o.y0 });
    slab(w, e, from, from + wide, y, y + floorH - 0.1, 1.1, s, under);
    if (edgeLit && level === 'near')
      panel(w, e, from, from + wide, y + 0.02, y + 0.1, glow(edgeLit, 1.2), 1.12);
  }
  return out;
}

// 구역마다 주인이 따로 갈아 끼운 외벽: 창 크기와 재질이 다른 조각이 원래의 격자를 끊는다
function patches(w: MeshWriter, o: OldWall, floors: number, level: BuildLevel, rng: Rng): void {
  const { edge: e, y1, floorH, bay } = o;
  const cells = Math.floor(e.len / bay);
  const n = Math.min(9, 1 + Math.round((floors * cells) / 26));
  const used: [number, number, number, number][] = [];
  for (let i = 0; i < n; i++) {
    const cols = Math.min(cells, rng.int(2, 6));
    const rows = Math.min(floors, rng.int(1, 4));
    const c = rng.int(0, cells - cols);
    const f = rng.int(0, floors - rows);
    const kind = rng.next();
    const hex = rng.pick(MODULE);
    const split = rng.int(1, 2);
    const seed = rng.int(1, 900) / 1024;
    const lit = rng.next() < 0.3 ? 2.2 : 0.9;
    if (used.some(([a, b, p, q]) => c < a + p && a < c + cols && f < b + q && b < f + rows))
      continue;
    used.push([c, f, cols, rows]);
    const u0 = c * bay;
    const y = y1 + f * floorH;
    const wide = cols * bay;
    const skin =
      kind < 0.18
        ? { ...plain(hex, y, 0.6), layer: WALL.metalPanel } // 막아 버린 창
        : makeStyle(kind < 0.55 ? FACADE.curtain : FACADE.punched, hex, {
            cellW: bay / split,
            cellH: floorH,
            winW: (bay / split) * (kind < 0.55 ? 0.92 : 0.6),
            winH: kind < 0.55 ? floorH - 0.5 : 1.3,
            windowY: y,
            seed,
            lit,
            param: 0.7,
            layer: WALL.metalPanel,
          });
    const top = y + rows * floorH - 0.12;
    if (level === 'near') slab(w, e, u0, u0 + wide, y, top, 0.14, skin);
    else panel(w, e, u0, u0 + wide, y, top, skin, 0.2, u0);
  }
}

// 창 앞에 내어 단 방과 발코니
function bulges(
  w: MeshWriter,
  o: OldWall,
  floors: number,
  level: BuildLevel,
  rng: Rng,
): WallRect[] {
  const rects: WallRect[] = [];
  const { edge: e, y1, floorH, bay } = o;
  const cells = Math.floor(e.len / bay);
  const n = Math.min(
    o.y2 - o.y1 > 30 ? 3 : 7,
    Math.round((floors * cells) / (SIGN_USES.has(o.use) ? 16 : 7)),
  );
  const taken = new Set<number>();
  for (let i = 0; i < n; i++) {
    const c = rng.int(0, Math.max(0, cells - 2));
    const f = rng.int(0, floors - 1);
    const wide = rng.chance(0.4) ? 2 : 1;
    const out = 0.7 + rng.next() * 0.8;
    const hex = rng.pick(MODULE);
    const open = rng.chance(0.35);
    const lamp = rng.pick(TUBE);
    if (taken.has(f * 100 + c) || taken.has(f * 100 + c + 1)) continue;
    taken.add(f * 100 + c);
    if (wide === 2) taken.add(f * 100 + c + 1);
    const u0 = c * bay + 0.15;
    const u1 = Math.min(e.len - 0.1, (c + wide) * bay - 0.15);
    const y = y1 + f * floorH + 0.15;
    const metal = { ...plain(rng.pick(RUST), y1, 0.6), layer: WALL.rust };
    if (u1 - u0 < 1) continue;
    rects.push({
      u0: u0 - e.len / 2,
      u1: u1 - e.len / 2,
      y0: y - o.y0,
      y1: y + floorH - 0.4 - o.y0,
    });
    if (level !== 'near') continue;
    if (open) {
      slab(w, e, u0, u1, y, y + 0.12, out, metal);
      panel(w, e, u0, u1, y + 0.12, y + 1, metal, out);
      panel(w, e, u0, u1, y + 1, y + 1.05, glow(lamp, 1.2), out + 0.01);
      continue;
    }
    const s = windows(hex, y, (o.seed + i * 0.13) % 1, (u1 - u0) / wide, 1.7);
    slab(w, e, u0, u1, y, y + floorH - 0.4, out, s, metal);
  }
  return rects;
}

const SIGN_USES = new Set<Use>([
  'shop',
  'office',
  'hotel',
  'parking',
  'station',
  'apartment',
  'civic',
]);

function signWall(w: MeshWriter, o: OldWall, blocked: WallRect[]): void {
  const { edge: e, y0, y1, y2 } = o;
  if (!SIGN_USES.has(o.use)) return;
  const quiet = o.use === 'apartment' || o.use === 'civic';
  const base = {
    x: (e.a.x + e.b.x) / 2,
    z: (e.a.z + e.b.z) / 2,
    nx: e.n.x,
    nz: e.n.z,
    floorH: o.floorH,
    groundH: y1 - y0,
    seed: (o.seed + o.building * 0.137 + e.len * 0.071) % 1,
    mood: quiet ? ('quiet' as const) : e.rank >= 2 ? ('avenue' as const) : ('alley' as const),
    building: o.building,
    ...(o.name ? { name: o.name } : {}),
  };
  w.signWalls.push({ ...base, y: y0, w: e.len, h: y2 - y0, blocked, shops: o.shops });
  if (o.main && !quiet && e.len > 6)
    w.signWalls.push({
      ...base,
      y: y2,
      w: e.len * 0.8,
      h: 4,
      groundH: 0,
      blocked: [],
      shops: [],
      roof: true,
    });
}

// 배관 다발과 덕트. 1층 위에서 옥상 너머까지 오른다
function services(w: MeshWriter, o: OldWall, street: boolean, rng: Rng): void {
  const { edge: e, y0, y1, y2 } = o;
  const n = Math.min(3, Math.round(e.len / (street ? 11 : 7)));
  for (let i = 0; i < n; i++) {
    const u = rng.chance(0.5) ? 0.5 + rng.next() * 0.8 : e.len - 0.5 - rng.next() * 0.8;
    const low = street ? y1 + 0.1 : y0 + 0.4;
    if (rng.chance(0.4)) {
      const wide = 0.45 + rng.next() * 0.35;
      const s = { ...plain(rng.pick(PIPE), y1, 0.5), layer: WALL.metalPanel };
      const k = wide / 0.6; // 모델 덕트의 폭이 0.6 m다
      const off = wide * 0.22; // 꺾임의 위 구멍은 벽에서 조금 떨어져 있다
      hang(w, e, 'ductBend', u, low + 0.32 * k, k, 0.6);
      strip(w, e, u, wide, low + 0.6 * k, y2 + 1.3, wide * 0.8, s, off);
      hang(w, e, 'ductCap', u, y2 + 1.32, k * 1.04, 0.6, off);
      const band = wide * 0.8 + 0.06 + off;
      strip(w, e, u, wide + 0.12, y2 - 0.6, y2 - 0.45, band, plain(0x24282a, y1));
      continue;
    }
    const pipes = rng.int(2, 4);
    for (let k = 0; k < pipes; k++) {
      const r = 0.08 + rng.next() * 0.09;
      const s = plain(rng.pick(PIPE), y1, 0.5);
      strip(w, e, u + (k - pipes / 2) * 0.24, r, low, y2 + 0.4 + rng.next(), r, s, 0.05);
    }
  }
}

// 창 옆마다 매달린 실외기
function units(w: MeshWriter, o: OldWall, floors: number, density: number, rng: Rng): void {
  const { edge: e, y1, floorH, bay } = o;
  const cells = Math.floor(e.len / bay);
  let left = 9;
  for (let f = 0; f < Math.min(floors, 8); f++)
    for (let c = 0; c < cells && left > 0; c++) {
      if (!rng.chance(density)) continue;
      left--;
      const u = (c + 1) * bay - 0.1;
      if (u > e.len - 0.6) continue;
      const y = y1 + f * floorH + 0.12;
      const wear = rng.next();
      hang(w, e, wear < 0.45 ? 'airconRusted' : 'aircon', u, y + 0.1, 1.05, 0.4 + wear * 0.35);
    }
}

// 뒷벽의 분전함과 길 쪽 모서리의 카메라. 뒤에 오는 덧댐의 난수가 밀리지 않게 자리는 씨앗에서 바로 뽑는다
function fixtures(w: MeshWriter, o: OldWall, street: boolean): void {
  const { edge: e, y0, y1 } = o;
  const pick = (o.seed * 7.31 + e.len * 3.17 + o.building * 0.618) % 1;
  if (street) {
    if (pick < 0.4) hang(w, e, 'camera', pick < 0.2 ? 0.45 : e.len - 0.45, y1 + 0.35, 1.7, 0.7);
  } else if (pick < 0.45 && y1 - y0 > 2.4)
    hang(w, e, 'meterBox', 1 + pick * 2 * (e.len - 2), y0 + 1.15, 0.85, 0.5 + pick * 0.5);
}

function cables(w: MeshWriter, o: OldWall, rng: Rng): void {
  const { edge: e, y1 } = o;
  const s = plain(0x101214, y1, 0.7);
  const n = rng.int(1, 3);
  for (let i = 0; i < n; i++) {
    const y = y1 + 0.05 + i * 0.22;
    panel(w, e, 0, e.len, y, y + 0.07, s, 0.12 + i * 0.04);
  }
  if (rng.chance(0.4)) {
    const y = y1 + 0.12;
    panel(w, e, 0.2, e.len - 0.2, y, y + 0.06, glow(rng.pick(TUBE), 2), 0.2);
  }
}

// 골목 위로 내민 천막. 높이와 길이가 저마다 달라 맞은편 것과 엇갈린다
function canopy(w: MeshWriter, o: OldWall, rng: Rng): void {
  const { edge: e, y1 } = o;
  const n = Math.max(1, Math.round(e.len / 5));
  for (let i = 0; i < n; i++) {
    const out = 1.4 + rng.next() * 1.6;
    const y = y1 + 0.4 + rng.next() * 1.2;
    const s = plain(rng.pick(TARP), y1, 0.8);
    const lamp = glow(rng.chance(0.5) ? NEON.windowWarm.hex : rng.pick(TUBE), 0.07); // 가게 불빛이 비친 만큼만
    if (!rng.chance(0.45)) continue;
    const [u0, u1] = [(e.len * i) / n + 0.1, (e.len * (i + 1)) / n - 0.1];
    const lo = y - 0.35;
    const p: [V3, V3, V3, V3] = [
      at(e, u0, lo, out),
      at(e, u1, lo, out),
      at(e, u1, y, 0),
      at(e, u0, y, 0),
    ];
    w.quad(...p, s);
    w.quad(p[3], p[2], p[1], p[0], lamp);
  }
}

// 뒷벽의 철제 계단
function stairs(w: MeshWriter, o: OldWall, floors: number, rng: Rng): void {
  const { edge: e, y0, y1, floorH } = o;
  const steel = { ...plain(rng.pick(RUST), y1, 0.6), layer: WALL.rust };
  const u0 = 1 + rng.next() * Math.max(0, e.len - 6);
  const u1 = Math.min(e.len - 0.3, u0 + 3.4);
  let y = y0 + 0.1;
  for (let f = 0; f < Math.min(floors, 6); f++) {
    const next = y1 + f * floorH + 0.1;
    slab(w, e, u0 - 0.6, u1 + 0.6, next, next + 0.08, 1.1, steel);
    panel(w, e, u0 - 0.6, u1 + 0.6, next + 0.95, next + 1, steel, 1.1);
    const [a, b] = f % 2 ? [u1, u0] : [u0, u1];
    const flight: [V3, V3, V3, V3] = [
      at(e, a, y, 0.95),
      at(e, b, next, 0.95),
      at(e, b, next, 0.25),
      at(e, a, y, 0.25),
    ];
    w.quad(...flight, steel);
    w.quad(flight[3], flight[2], flight[1], flight[0], steel);
    y = next;
  }
}
