import { FACADE, NO_DOOR, SHOP, type ShopKind } from '../../buildings/facadeTypes';
import { scaleHex } from '../../core/color';
import { NEON } from '../../core/palette';
import type { Rng } from '../../core/random';
import type { Look, Use } from './looks';
import type { Edge } from './street';
import type { BuildLevel } from './types';
import { glow, makeStyle, plain, type MeshWriter, type Style, type V3 } from './writer';

type BayKind = ShopKind | 'door' | 'garage' | 'shutter' | 'blank';

interface Bay {
  kind: BayKind;
  door: boolean;
  u0: number; // m, 벽의 왼쪽 끝부터
  u1: number;
  color: number;
  awning: 'none' | 'flat' | 'slope' | 'canopy';
  depth: number;
  seed: number;
}

const FABRIC = [0x5e221e, 0x1e463c, 0x6a5226, 0x223650, 0x56534c, 0x683a24, 0x2c3034, 0x44283c];
const METAL = [0x1a1c1e, 0x4c5052, 0x3a2c22, 0x24342f, 0x4a2622];
const DOORS = [0x4a3022, 0x2c3a34, 0x54585a, 0x5a2a22, 0x30343a];
const SHOP_BAY = 5; // m
const LOBBY_BAY = 6;
const PIER = 0.18; // m, 기둥과 간판 띠가 유리에서 나오는 깊이
const SIGN = 0.95; // m, 1층 맨 위의 간판 띠
const FOOT = 0.12; // m

const PUBLIC = new Set<Use>(['office', 'hotel', 'civic', 'station', 'religious']);

export function planBays(use: Use, edge: Edge, main: boolean, rng: Rng): Bay[] {
  const { len, rank } = edge;
  const margin = Math.min(0.45, len * 0.08);
  const w = len - 2 * margin;
  const street = rank >= 0;
  const bay = (kind: BayKind, u0: number, u1: number, o: Partial<Bay> = {}): Bay => ({
    kind,
    door: true,
    u0: margin + u0,
    u1: margin + u1,
    color: rng.pick(METAL),
    awning: 'none',
    depth: 1,
    seed: rng.next(),
    ...o,
  });
  const single = (kind: BayKind, width: number, at: number, o: Partial<Bay> = {}): Bay[] => {
    const size = Math.min(width, w);
    const u = (w - size) * at;
    return size < 0.7 ? [] : [bay(kind, u, u + size, o)];
  };
  if (w < 1) return [];

  if (use === 'shop' && street) {
    const n = Math.max(1, Math.round(w / SHOP_BAY));
    const cuts = Array.from({ length: n + 1 }, (_, i) =>
      i === 0 ? 0 : i === n ? w : (w * (i + (rng.next() - 0.5) * 0.4)) / n,
    );
    return Array.from({ length: n }, (_, i) => {
      const r = rng.next();
      const kind =
        rank === 0 && r < 0.12
          ? SHOP.market
          : r < (rank >= 2 ? 0.62 : 0.42)
            ? SHOP.glass
            : r < 0.7
              ? SHOP.sash
              : r < 0.86
                ? SHOP.kiosk
                : SHOP.shutter;
      const a = rng.next();
      const awning = kind === SHOP.shutter || a < 0.4 ? 'none' : a < 0.7 ? 'flat' : 'slope';
      return bay(kind, cuts[i] as number, cuts[i + 1] as number, {
        awning,
        color: rng.pick(awning === 'slope' ? FABRIC : METAL),
        depth: 0.8 + rng.next() * 0.6,
      });
    });
  }
  if (PUBLIC.has(use) && (main || street)) {
    if (use === 'religious') return main ? single('door', 2.6, 0.5, { awning: 'canopy' }) : [];
    const n = Math.max(1, Math.round(w / LOBBY_BAY));
    const mid = Math.floor(n / 2);
    return Array.from({ length: n }, (_, i) =>
      bay(SHOP.lobby, (w * i) / n, (w * (i + 1)) / n, {
        door: main && i === mid,
        awning: main && i === mid ? 'canopy' : 'none',
        depth: 2.2,
      }),
    );
  }
  if (use === 'warehouse' && (main || street)) {
    const n = Math.max(1, Math.floor(w / 7));
    return Array.from({ length: n }, (_, i) =>
      bay('shutter', (w * i) / n + 0.8, (w * (i + 1)) / n - 0.8),
    );
  }
  if (use === 'parking' && main) return single('garage', 6, 0.3);
  if (!main) return [];
  switch (use) {
    case 'apartment':
      return single(SHOP.lobby, 4, 0.5, { awning: 'canopy', depth: 1.6 });
    case 'house': {
      const door = single('door', 1.1, w > 6 ? 0.75 : 0.5, {
        color: rng.pick(DOORS),
        awning: 'canopy',
        depth: 0.7,
      });
      const garage = w > 7.5 && rng.chance(0.4) ? single('garage', 2.8, 0.08) : [];
      return [...garage, ...door];
    }
    case 'shed':
    case 'heritage':
    case 'canopy':
      return use === 'shed' ? single('door', 0.9, 0.5, { color: rng.pick(DOORS) }) : [];
    default:
      return single('door', 1.2, 0.3, { color: rng.pick(DOORS) });
  }
}

export interface GroundWall {
  edge: Edge;
  look: Look;
  y0: number; // 벽 밑동
  top: number; // 1층 천장. 창 좌표의 기준이기도 하다
  groundAt: (x: number, z: number) => number;
}

const at = (e: Edge, u: number, y: number, out: number): V3 => {
  const t = u / e.len;
  return [e.a.x + (e.b.x - e.a.x) * t + e.n.x * out, y, e.a.z + (e.b.z - e.a.z) * t + e.n.z * out];
};

function panel(
  w: MeshWriter,
  e: Edge,
  u0: number,
  u1: number,
  y0: number,
  y1: number,
  s: Style,
  out = 0,
  from = 0,
): void {
  if (u1 - u0 < 1e-3 || y1 - y0 < 1e-3) return;
  w.quad(at(e, u0, y0, out), at(e, u1, y0, out), at(e, u1, y1, out), at(e, u0, y1, out), s, [
    u0 - from,
    u1 - from,
    u1 - from,
    u0 - from,
  ]);
}

// 벽에서 나온 판: 앞, 위, 아래, 양옆
function slab(
  w: MeshWriter,
  e: Edge,
  u0: number,
  u1: number,
  y0: number,
  y1: number,
  out: number,
  s: Style,
  under = s,
): void {
  panel(w, e, u0, u1, y0, y1, s, out);
  w.quad(at(e, u0, y1, out), at(e, u1, y1, out), at(e, u1, y1, 0), at(e, u0, y1, 0), s);
  w.quad(at(e, u0, y0, 0), at(e, u1, y0, 0), at(e, u1, y0, out), at(e, u0, y0, out), under);
  w.quad(at(e, u0, y0, 0), at(e, u0, y0, out), at(e, u0, y1, out), at(e, u0, y1, 0), s);
  w.quad(at(e, u1, y0, out), at(e, u1, y0, 0), at(e, u1, y1, 0), at(e, u1, y1, out), s);
}

function fill(b: Bay, y0: number, y1: number): Style {
  if (typeof b.kind === 'number') {
    const cool = b.kind === SHOP.kiosk || (b.kind === SHOP.glass && b.seed < 0.35);
    const warm = b.seed < 0.7 ? NEON.windowWarm.hex : NEON.windowAmber.hex;
    return makeStyle(FACADE.emissive, cool ? NEON.windowCool.hex : warm, {
      param: 0.6,
      shop: true,
      seed: b.seed,
      windowY: y0,
      cellW: b.u1 - b.u0,
      cellH: y1 - y0,
      winW: b.kind + (b.door ? 0 : NO_DOOR),
    });
  }
  if (b.kind === 'door') return plain(b.color, y0, 0.45);
  if (b.kind === 'garage') return plain(0x0c0d0e, y0, 0.9);
  return makeStyle(FACADE.corrugated, 0x5a6064, { cellW: 100, cellH: 100, windowY: y0 });
}

export function groundFloor(
  w: MeshWriter,
  g: GroundWall,
  bays: readonly Bay[],
  level: BuildLevel,
): void {
  const { edge: e, look, y0, top } = g;
  const wall = { ...plain(look.wall, top, 0.82), layer: look.layer };
  w.street = e.rank >= 0;
  let u = 0;
  for (const b of bays) {
    const yu = Math.max(...[b.u0, b.u1].map((k) => g.groundAt(...xz(at(e, k, 0, 0.3)))), y0);
    const sill = yu + (b.kind === 'garage' || b.kind === 'shutter' ? 0.02 : FOOT);
    const small = b.kind === 'door' || b.kind === 'garage' || b.kind === 'shutter';
    const head = small ? Math.min(top - 0.3, sill + (b.kind === 'door' ? 2.2 : 2.9)) : top - SIGN;
    if (head - sill < 1.7) continue; // 비탈에 묻힌 칸은 민벽으로 둔다
    panel(w, e, u, b.u0, y0, top, wall);
    panel(w, e, b.u0, b.u1, y0, sill, wall);
    panel(w, e, b.u0, b.u1, sill, head, fill(b, sill, head), 0, b.u0);
    panel(w, e, b.u0, b.u1, head, top, wall);
    u = b.u1;
    if (level === 'near') trim(w, g, b, sill, head, small);
  }
  panel(w, e, u, e.len, y0, top, wall);
  w.street = false;
}

const xz = (p: V3): [number, number] => [p[0], p[2]];

function trim(w: MeshWriter, g: GroundWall, b: Bay, sill: number, head: number, small: boolean) {
  const { edge: e, look, y0, top } = g;
  const frame = plain(small ? look.trim : scaleHex(look.wall, 1.12), top, small ? 0.5 : 0.8);
  const pw = small ? 0.09 : 0.14;
  const out = small ? 0.08 : PIER;
  for (const u of [b.u0, b.u1]) slab(w, e, u - pw, u + pw, y0, head, out, frame);
  const board = small || b.kind === SHOP.lobby ? frame : plain(b.color, top, 0.5);
  slab(w, e, b.u0 - pw, b.u1 + pw, head, small ? head + 0.12 : top - 0.08, out + 0.06, board);
  if (b.awning === 'none') return;
  const metal = plain(b.color, top, 0.5);
  const lamp = glow(NEON.windowWarm.hex, small ? 0.9 : 0.7);
  if (b.awning === 'canopy') {
    const half = Math.min((b.u1 - b.u0) / 2 + 0.3, 4.5);
    const c = (b.u0 + b.u1) / 2;
    const y = small ? head + 0.2 : head - 0.1;
    slab(w, e, c - half, c + half, y, y + (small ? 0.1 : 0.24), b.depth, metal, lamp);
    return;
  }
  const u0 = b.u0 + 0.1;
  const u1 = b.u1 - 0.1;
  if (b.awning === 'flat') return slab(w, e, u0, u1, head, head + 0.16, b.depth, metal, lamp);
  const edge = Math.max(head - 0.45, sill + 2);
  const p = [at(e, u0, edge, b.depth), at(e, u1, edge, b.depth)] as const;
  const q = [at(e, u1, head + 0.25, PIER), at(e, u0, head + 0.25, PIER)] as const;
  w.quad(p[0], p[1], q[0], q[1], metal);
  w.quad(q[1], q[0], p[1], p[0], lamp);
}
