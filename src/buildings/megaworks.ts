import { MATERIAL, NEON } from '../core/palette';
import { createRng } from '../core/random';
import { buildingContaining } from '../city/layout';
import type { BuildingSpec, Layout, Tier } from '../city/types';
import type { GeoBuilder, Style, V3 } from './builder';
import { formSpec } from './futureForm';
import { FACADE, fitCells, scaleHex, seeded01 } from './params';
import { roofTopKind } from './roofs';
import { PROP } from './colors';
import { band, glow, plain, rectOutline, style, toWorldP, walls } from './shapes';

// 메가스트럭처(타워 묶음을 꿰는 공중 기단, 가운데 뚫린 고리, 기울어진 매스)와 옥상 버티포트·안테나 숲(ART_DIRECTION 4.6)
export interface Podium {
  zone: string;
  members: number[]; // 기단을 뚫고 올라가는 타워
  x: number; // 로컬 원점과 축(rotY), 크기
  z: number;
  rotY: number;
  w: number;
  d: number;
  y0: number;
  y1: number;
  cells: [number, number][]; // 3 × 3 중 채운 칸
  legs: [number, number][]; // 로컬 기둥 위치
  blade: { cell: [number, number]; h: number; lean: number } | null;
}

export interface Roof {
  kind: 'vertiport' | 'antenna';
  id: number;
}

export const PODIUM_Y = [55, 90] as const; // m, 지면 위. 공중 통로(100 m~) 아래
const PODIUM_H = 10;
const MEMBER_MIN_H = 120;
const CLUSTER_R = 130;
const MAX_SIZE = 230;
const LEG = 7;

const local = (x: number, z: number, ox: number, oz: number, rotY: number): [number, number] => {
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  const dx = x - ox;
  const dz = z - oz;
  return [c * dx - s * dz, s * dx + c * dz];
};

function podiumFor(L: Layout, T: BuildingSpec, tall: BuildingSpec[]): Podium | null {
  const near = tall.filter(
    (b) => b.h >= MEMBER_MIN_H && Math.hypot(b.x - T.x, b.z - T.z) <= CLUSTER_R,
  );
  if (near.length < 3) return null;
  let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const b of near) {
    const t = b.tiers[0] as Tier;
    const [lx, lz] = local(t.x, t.z, T.x, T.z, T.rotY);
    const r = Math.hypot(t.w, t.d) / 2;
    x0 = Math.min(x0, lx - r);
    x1 = Math.max(x1, lx + r);
    z0 = Math.min(z0, lz - r);
    z1 = Math.max(z1, lz + r);
  }
  const pad = 8;
  const w = Math.min(MAX_SIZE, x1 - x0 + 2 * pad);
  const d = Math.min(MAX_SIZE, z1 - z0 + 2 * pad);
  if (w < 60 || d < 60) return null;
  const c = toWorldP(T.x, T.z, T.rotY, (x0 + x1) / 2, (z0 + z1) / 2);
  const ids = new Set(near.map((b) => b.id));
  const base = T.baseY;
  const rng = createRng(T.seed + 404);
  for (let k = 0; k < 4; k++) {
    const y0 = base + PODIUM_Y[0] + rng.next() * (PODIUM_Y[1] - PODIUM_Y[0] - PODIUM_H);
    const y1 = y0 + PODIUM_H;
    const cells: [number, number][] = [];
    const filled = new Set<string>();
    let blocked = false;
    for (let i = 0; i < 3 && !blocked; i++) {
      for (let j = 0; j < 3 && !blocked; j++) {
        let member = false;
        for (let u = 0.1; u < 1; u += 0.2) {
          for (let v = 0.1; v < 1; v += 0.2) {
            const p = toWorldP(c.x, c.z, T.rotY, ((i + u) / 3 - 0.5) * w, ((j + v) / 3 - 0.5) * d);
            for (const yy of [y0 + 0.3, y1 - 0.3, y1 + 12]) {
              const hit = buildingContaining(L, p.x, yy, p.z);
              if (hit === null) continue;
              if (!ids.has(hit)) blocked = true;
              else member = true;
            }
          }
        }
        const ring = i !== 1 || j !== 1;
        if (ring || member) {
          cells.push([i, j]);
          filled.add(`${i},${j}`);
        }
      }
    }
    if (blocked) continue;
    const legs: [number, number][] = [];
    for (const [sx, sz] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ] as const) {
      const lx = sx * (w / 2 - LEG);
      const lz = sz * (d / 2 - LEG);
      const p = toWorldP(c.x, c.z, T.rotY, lx, lz);
      let free = true;
      for (let yy = 1; yy < y0 && free; yy += 8)
        free = buildingContaining(L, p.x, yy, p.z) === null;
      if (free) legs.push([lx, lz]);
    }
    let blade: Podium['blade'] = null;
    const empty = cells.filter(([i, j]) => {
      for (let u = 0.2; u < 1; u += 0.3) {
        for (let v = 0.2; v < 1; v += 0.3) {
          const p = toWorldP(c.x, c.z, T.rotY, ((i + u) / 3 - 0.5) * w, ((j + v) / 3 - 0.5) * d);
          for (let yy = y1 + 2; yy < y1 + 105; yy += 10) {
            if (buildingContaining(L, p.x, yy, p.z) !== null) return false;
          }
        }
      }
      return true;
    });
    if (empty.length > 0) {
      const cell = empty[Math.floor(rng.next() * empty.length)] as [number, number];
      blade = {
        cell,
        h: 60 + rng.next() * 40,
        lean: (rng.next() < 0.5 ? -1 : 1) * (0.18 + rng.next() * 0.12),
      };
    }
    return {
      zone: T.zoneId,
      members: [...ids],
      x: c.x,
      z: c.z,
      rotY: T.rotY,
      w,
      d,
      y0,
      y1,
      cells,
      legs,
      blade,
    };
  }
  return null;
}

export function planPodiums(L: Layout): Podium[] {
  const tall = L.buildings
    .filter((b) => b.h >= MEMBER_MIN_H && !b.tags.landmark)
    .map(formSpec)
    .sort((a, b) => b.h - a.h || a.id - b.id);
  const out: Podium[] = [];
  const taken = new Set<number>();
  const zones = new Set<string>();
  for (const T of tall) {
    if (zones.has(T.zoneId) || taken.has(T.id) || T.h < 150) continue;
    const p = podiumFor(
      L,
      T,
      tall.filter((b) => !taken.has(b.id) && b.zoneId === T.zoneId),
    );
    if (!p) continue;
    out.push(p);
    zones.add(T.zoneId);
    for (const id of p.members) taken.add(id);
  }
  return out;
}

export function planRoofs(L: Layout, skip: ReadonlySet<number>): Roof[] {
  const out: Roof[] = [];
  for (const raw of L.buildings) {
    if (raw.h < 80 || raw.tags.landmark || skip.has(raw.id)) continue;
    const s = formSpec(raw);
    const t = s.tiers[s.tiers.length - 1];
    if (!t || t.shape === 'cylinder' || roofTopKind(s) !== 'flat' || s.spireH > 0) continue;
    if (Math.min(t.w, t.d) < 16) continue;
    const p = seeded01(s.seed + 501);
    if (p < 0.2) out.push({ kind: 'vertiport', id: s.id });
    else if (p < 0.42) out.push({ kind: 'antenna', id: s.id });
  }
  return out;
}

function box(
  g: GeoBuilder,
  cx: number,
  cz: number,
  rotY: number,
  w: number,
  d: number,
  y0: number,
  y1: number,
  side: Style | ((i: number, len: number) => Style),
  top: Style,
  bottom: Style = top,
): void {
  const o = rectOutline(cx, cz, w, d, rotY);
  walls(g, o, y0, y1, typeof side === 'function' ? side : () => side);
  g.cap(o.pts, y1, top);
  g.cap(o.pts, y0, bottom, true);
}

function leanBlade(g: GeoBuilder, p: Podium, s: Style, cap: Style, edge: Style): void {
  if (!p.blade) return;
  const { cell, h, lean } = p.blade;
  const cw = p.w / 3;
  const cd = p.d / 3;
  const lx = ((cell[0] + 0.5) / 3) * p.w - p.w / 2;
  const lz = ((cell[1] + 0.5) / 3) * p.d - p.d / 2;
  const bw = cw * 0.5;
  const bd = cd * 0.8;
  const shift = lean * h; // 꼭대기가 로컬 x로 밀림
  const at = (x: number, y: number, z: number): V3 => {
    const q = toWorldP(p.x, p.z, p.rotY, x, z);
    return [q.x, y, q.z];
  };
  const y0 = p.y1;
  const y1 = p.y1 + h;
  const bot = [
    [lx - bw / 2, lz - bd / 2],
    [lx + bw / 2, lz - bd / 2],
    [lx + bw / 2, lz + bd / 2],
    [lx - bw / 2, lz + bd / 2],
  ] as const;
  const B = bot.map(([x, z]) => at(x, y0, z));
  const T = bot.map(([x, z]) => at(x + shift, y1, z));
  const mid = at(lx + shift / 2, (y0 + y1) / 2, lz);
  let u = 0;
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    const a = B[i] as V3;
    const b = B[j] as V3;
    const c = T[j] as V3;
    const d = T[i] as V3;
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const;
    const e2 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]] as const;
    let n: V3 = [
      e1[1] * e2[2] - e1[2] * e2[1],
      e1[2] * e2[0] - e1[0] * e2[2],
      e1[0] * e2[1] - e1[1] * e2[0],
    ];
    const m = Math.hypot(...n) || 1;
    n = [n[0] / m, n[1] / m, n[2] / m];
    const out = (a[0] + c[0]) / 2 - mid[0];
    const outZ = (a[2] + c[2]) / 2 - mid[2];
    const flip = n[0] * out + n[2] * outZ < 0;
    const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
    if (flip) g.quad(a, d, c, b, [-n[0], -n[1], -n[2]], [u, u, u + len, u + len], s);
    else g.quad(a, b, c, d, n, [u, u + len, u + len, u], s);
    u += len;
  }
  g.cap(T.map((q) => ({ x: q[0], z: q[2] })).reverse(), y1, cap);
  const top = rectOutline(at(lx + shift, 0, lz)[0], at(lx + shift, 0, lz)[2], bw, bd, p.rotY);
  band(g, top, y1 - 0.6, 0.6, 0.12, edge);
}

export function emitPodium(g: GeoBuilder, p: Podium, floorH = 4.2): void {
  const hex = seeded01(p.members[0] ?? 0) < 0.5 ? NEON.neonCyan.hex : NEON.neonAmber.hex;
  const deck = plain(scaleHex(MATERIAL.facadeDark, 1.15), 0.85);
  const soffit = plain(MATERIAL.concrete, 0.85); // 아랫면은 지면 반사광을 받아 형태가 읽히게 콘크리트로
  const glass = (_i: number, len: number): Style => {
    const fit = fitCells(len, 1.8);
    return style(FACADE.curtain, MATERIAL.facadeDark, {
      cellW: fit.cellW,
      cellH: floorH,
      winW: fit.cellW - 0.2,
      winH: Math.min(2.6, floorH - 0.8),
      windowY: p.y0,
      seed: seeded01(p.members[0] ?? 1),
      lit: 1.3,
    });
  };
  const cw = p.w / 3;
  const cd = p.d / 3;
  for (const [i, j] of p.cells) {
    const c = toWorldP(p.x, p.z, p.rotY, (i + 0.5) * cw - p.w / 2, (j + 0.5) * cd - p.d / 2);
    box(g, c.x, c.z, p.rotY, cw + 0.02, cd + 0.02, p.y0, p.y1, glass, deck, soffit);
  }
  const outer = rectOutline(p.x, p.z, p.w, p.d, p.rotY);
  band(g, outer, p.y1 - 0.5, 0.5, 0.15, glow(hex, 1.6));
  band(g, outer, p.y0 - 0.02, 0.5, 0.15, glow(hex, 1.6));
  const leg = plain(scaleHex(MATERIAL.facadeDark, 0.9), 0.6);
  for (const [lx, lz] of p.legs) {
    const c = toWorldP(p.x, p.z, p.rotY, lx, lz);
    box(g, c.x, c.z, p.rotY, LEG, LEG, 0, p.y0, leg, leg);
  }
  const blade = style(FACADE.curtain, scaleHex(MATERIAL.facadeDark, 1.1), {
    cellW: 1.5,
    cellH: floorH,
    winW: 1.35,
    winH: 2.4,
    windowY: p.y1,
    seed: seeded01((p.members[0] ?? 0) + 3),
    lit: 1.2,
  });
  leanBlade(g, p, blade, deck, glow(hex, 1.6));
}

export function emitRoof(g: GeoBuilder, raw: BuildingSpec, r: Roof): void {
  const s = formSpec(raw);
  const t = s.tiers[s.tiers.length - 1];
  if (!t) return;
  const rng = createRng(s.seed + 601);
  const y = t.y1;
  const dark = plain(scaleHex(MATERIAL.facadeDark, 0.8), 0.6);
  if (r.kind === 'vertiport') {
    const size = Math.min(t.w, t.d) * 0.78;
    const deckY = y + 4;
    for (const [sx, sz] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ] as const) {
      const c = toWorldP(t.x, t.z, s.rotY, sx * size * 0.35, sz * size * 0.35);
      box(g, c.x, c.z, s.rotY, 0.8, 0.8, y, deckY, dark, dark);
    }
    box(g, t.x, t.z, s.rotY, size, size, deckY, deckY + 0.8, dark, plain(PROP.helipad, 0.7));
    const o = rectOutline(t.x, t.z, size, size, s.rotY);
    band(g, o, deckY + 0.8, 0.12, 0.05, glow(NEON.neonTeal.hex, 1.3));
    const m = size * 0.28;
    const mark = glow(NEON.neonWhite.hex, 1.1);
    for (const lx of [-m / 2, m / 2]) {
      const c = toWorldP(t.x, t.z, s.rotY, lx, 0);
      box(g, c.x, c.z, s.rotY, m * 0.14, m, deckY + 0.8, deckY + 0.86, mark, mark);
    }
    box(g, t.x, t.z, s.rotY, m, m * 0.14, deckY + 0.8, deckY + 0.86, mark, mark);
    const amber = glow(NEON.neonAmber.hex, 1.3);
    for (const [sx, sz] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ] as const) {
      const c = toWorldP(t.x, t.z, s.rotY, (sx * size) / 2, (sz * size) / 2);
      box(g, c.x, c.z, s.rotY, 0.5, 0.5, deckY + 0.8, deckY + 1.3, amber, amber);
    }
    return;
  }
  const n = 5 + Math.floor(rng.next() * 8);
  const red = glow(NEON.neonRed.hex, 1.4);
  const steel = plain(MATERIAL.bracing, 0.45);
  for (let i = 0; i < n; i++) {
    const lx = (rng.next() - 0.5) * t.w * 0.75;
    const lz = (rng.next() - 0.5) * t.d * 0.75;
    const h = 6 + rng.next() * 18;
    const wd = 0.25 + rng.next() * 0.35;
    const c = toWorldP(t.x, t.z, s.rotY, lx, lz);
    box(g, c.x, c.z, s.rotY, wd, wd, y, y + h, steel, steel);
    box(g, c.x, c.z, s.rotY, 0.5, 0.5, y + h, y + h + 0.5, red, red);
    if (rng.next() < 0.35)
      box(g, c.x, c.z, s.rotY + 0.6, 1.8, 0.2, y + h * 0.7, y + h * 0.7 + 1.6, steel, steel);
  }
}
