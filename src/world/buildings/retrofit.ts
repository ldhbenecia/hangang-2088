import { FACADE } from '../../buildings/facadeTypes';
import { scaleHex } from '../../core/color';
import { NEON } from '../../core/palette';
import type { Rng } from '../../core/random';
import { at, panel, slab, strip } from './edge';
import type { Look, Use } from './looks';
import { insetRing, orientedBox, type Box, type Shape } from './outline';
import { ACCENTS, ringWalls, spot } from './roof';
import type { Edge } from './street';
import { SIGN_SLOT, type BuildLevel } from './types';
import { glow, makeStyle, plain, type MeshWriter, type Style, type V3 } from './writer';

// 옛 서울 층: 60년 동안 덧댄 것들. 난수는 두 LOD가 같은 순서로 써야 해서 mid가 그리지 않는 것은 뒤에 둔다

const MODULE = [0x6a3a26, 0x2f5a60, 0x7a6430, 0x565c5e, 0x3e4a52, 0x74706a, 0x5a3048, 0x3a5a48];
const RUST = [0x4a3024, 0x5a3a28, 0x3c3834];
const PIPE = [0x6e7476, 0x54483a, 0x3a4246, 0x7a4a2c];
const TARP = [0x8a4a22, 0x24486e, 0x285c44, 0x7a766a, 0x76302a, 0x4a2a5a];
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
    if (!p) continue;
    const rot = r.box.rotY + turn;
    for (let k = 0; k < tall && (k + 1) * FLOOR <= room; k++) {
      const y = r.y + k * FLOOR + 0.15;
      const dx = Math.cos(rot) * (slip[k] as number);
      const dz = -Math.sin(rot) * (slip[k] as number);
      const s = windows(hexes[k] as number, y, (seed + k * 0.11 + i * 0.07) % 1, long / 2, 1.6);
      w.box(p.x + dx, y, p.z + dz, long, FLOOR - 0.2, deep, rot, s, k > 0);
      if (neon && k === tall - 1 && level === 'near')
        w.box(
          p.x + dx,
          y + FLOOR - 0.2,
          p.z + dz,
          long + 0.1,
          0.08,
          deep + 0.1,
          rot,
          glow(neon, 1.6),
        );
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
}

export function dressWall(w: MeshWriter, o: OldWall, level: BuildLevel, rng: Rng): void {
  const { edge: e, y1, y2 } = o;
  if (e.len < 3 || e.partyTop > -Infinity || y2 - y1 < 2) return;
  const street = e.rank >= 0;
  w.street = street;
  const floors = Math.max(1, Math.round((y2 - y1) / o.floorH));
  if (street) {
    if (e.len > 5) bulges(w, o, floors, rng);
    signSlots(w, o, floors, rng);
  }
  if (level === 'near') {
    services(w, o, street, rng);
    units(w, o, floors, street ? 0.22 : 0.4, rng);
    if (street) {
      cables(w, o, rng);
      if (e.rank <= 1) canopy(w, o, rng);
    } else if (floors >= 2 && e.len > 6 && rng.chance(0.35)) stairs(w, o, floors, rng);
  }
  w.street = false;
}

// 창 앞에 내어 단 방과 발코니
function bulges(w: MeshWriter, o: OldWall, floors: number, rng: Rng): void {
  const { edge: e, y1, floorH, bay } = o;
  const cells = Math.floor(e.len / bay);
  const n = Math.min(6, Math.round((floors * cells) / (SIGN_USES.has(o.use) ? 16 : 7)));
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
    const metal = plain(rng.pick(RUST), y1, 0.6);
    if (u1 - u0 < 1) continue;
    if (open) {
      slab(w, e, u0, u1, y, y + 0.12, out, metal);
      panel(w, e, u0, u1, y + 0.12, y + 1, metal, out);
      panel(w, e, u0, u1, y + 1, y + 1.05, glow(lamp, 1.2), out + 0.01);
      continue;
    }
    const s = windows(hex, y, (o.seed + i * 0.13) % 1, (u1 - u0) / wide, 1.7);
    slab(w, e, u0, u1, y, y + floorH - 0.4, out, s, metal);
  }
}

const slot = (
  w: MeshWriter,
  kind: number,
  p: V3,
  nx: number,
  nz: number,
  size: readonly [number, number],
  building: number,
): void => {
  w.signs.push(kind, p[0], p[1], p[2], nx, nz, size[0], size[1], building);
};

const SIGN_USES = new Set<Use>(['shop', 'office', 'hotel', 'parking', 'station']);

// 간판은 signs가 그린다. 여기서는 층 사이 띠와 직각으로 돌출할 자리만 적는다
function signSlots(w: MeshWriter, o: OldWall, floors: number, rng: Rng): void {
  const { edge: e, y1, y2, floorH } = o;
  if (!SIGN_USES.has(o.use)) return;
  for (let f = 0; f < floors; f++) {
    const y = y1 + (f + 1) * floorH - 0.75; // 위층 창턱과 아래층 창 사이
    if (y + 1.4 < y2 + 0.8)
      slot(w, SIGN_SLOT.band, at(e, e.len / 2, y, 0), e.n.x, e.n.z, [e.len - 0.4, 1.3], o.building);
  }
  const tx = (e.b.x - e.a.x) / e.len;
  const tz = (e.b.z - e.a.z) / e.len;
  const n = Math.max(1, Math.round(e.len / 7));
  for (let i = 0; i < n; i++) {
    const u = ((i + 0.1 + rng.next() * 0.8) * e.len) / n;
    const wide = 0.8 + rng.next() * 0.5;
    if (y2 - y1 < 3) continue;
    slot(
      w,
      SIGN_SLOT.blade,
      at(e, u, y1 + 0.3, 0.2 + wide / 2),
      tx,
      tz,
      [wide, y2 - y1 - 0.4],
      o.building,
    );
  }
  if (o.main && e.len > 6)
    slot(
      w,
      SIGN_SLOT.roof,
      at(e, e.len / 2, y2 + 1, -0.5),
      e.n.x,
      e.n.z,
      [e.len * 0.8, 3.5],
      o.building,
    );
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
      strip(w, e, u, wide, low, y2 + 1.3, wide * 0.8, plain(rng.pick(PIPE), y1, 0.5));
      strip(w, e, u, wide + 0.12, y2 - 0.6, y2 - 0.45, wide * 0.8 + 0.06, plain(0x24282a, y1));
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
      const body = plain(scaleHex(0x8a8e8a, 0.6 + rng.next() * 0.4), y1, 0.6);
      slab(w, e, u - 0.42, u + 0.42, y, y + 0.62, 0.42, body);
      panel(w, e, u - 0.3, u + 0.14, y + 0.08, y + 0.54, plain(0x1a1d1f, y1, 0.7), 0.43);
    }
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
    const lamp = glow(rng.chance(0.5) ? NEON.windowWarm.hex : rng.pick(TUBE), 0.5);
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
  const steel = plain(rng.pick(RUST), y1, 0.6);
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
