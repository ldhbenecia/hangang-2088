import { NEON } from '../core/palette';
import { terrainHeight } from '../city/layout';
import type { BuildingSpec, Side, Tier } from '../city/types';
import { UNIT_CONE8, UNIT_CYL8, type GeoBuilder, type V3 } from './builder';
import { FACADE, faceRole, finOffsets, OPPOSITE, scaleHex, seeded01 } from './params';
import {
  glow,
  parapet,
  plain,
  style,
  tierOutline,
  toWorldP,
  type Outline,
  type P2,
} from './shapes';
import type { Style } from './builder';
import { HILL_ROOF, PLAZA, PROP } from './colors';
import { type Targets, type Bld, ALL_SIDES, discards } from './bld';
import { shell, lowBox } from './facade';
function frontFrame(
  spec: BuildingSpec,
  t: Tier,
  side: Side,
): { along: P2; out: P2; width: number; mid: P2 } {
  const alongX = side === 'pz' || side === 'nz';
  const sgn = side === 'pz' || side === 'px' ? 1 : -1;
  const half = alongX ? t.d / 2 : t.w / 2;
  const width = alongX ? t.w : t.d;
  const out = toWorldP(0, 0, spec.rotY, alongX ? 0 : sgn, alongX ? sgn : 0);
  const tangent = { x: out.z, z: -out.x };
  const mid = { x: t.x + out.x * half, z: t.z + out.z * half };
  return { along: tangent, out, width, mid };
}

function waterTank(
  g: GeoBuilder,
  x: number,
  y: number,
  z: number,
  r: number,
  h: number,
  hex: number,
): void {
  g.box(x, y, z, r * 1.9, 0.5, r * 1.9, 0, plain(PROP.tankBase, 0.7));
  g.place(UNIT_CYL8, x, y + 0.5, z, r, h, r, 0, plain(hex, 0.55));
  g.place(UNIT_CONE8, x, y + 0.5 + h, z, r * 1.02, r * 0.35, r * 1.02, 0, plain(hex, 0.55));
}

export const MAX_HALF_INT = 2048; // 동 번호는 half float 속성이라 2048 미만 정수만 정확

const TANK_COLORS = PROP.tanks;

export function sanggaProps(g: GeoBuilder, b: Bld): void {
  const { spec, rng } = b;
  const t = spec.tiers[0];
  if (!t) return;
  const y = t.y1;
  const metal = plain(PROP.sanggaMetal, 0.5);
  if (rng.chance(0.65)) {
    const p = toWorldP(t.x, t.z, spec.rotY, rng.range(-0.25, 0.25) * t.w, -0.2 * t.d);
    g.box(p.x, y, p.z, 3.4, 2.8, 4.2, spec.rotY, plain(scaleHex(b.wall, 1.1)));
  }
  if (rng.chance(0.8)) {
    const p = toWorldP(t.x, t.z, spec.rotY, rng.range(-0.3, 0.3) * t.w, rng.range(-0.3, 0.1) * t.d);
    waterTank(g, p.x, y, p.z, rng.range(0.8, 1.2), rng.range(1.4, 2.2), rng.pick(TANK_COLORS));
  }
  const n = rng.int(2, 5);
  for (let i = 0; i < n; i++) {
    const p = toWorldP(t.x, t.z, spec.rotY, rng.range(-0.4, 0.4) * t.w, rng.range(-0.4, 0.4) * t.d);
    g.box(p.x, y, p.z, 1.0, 0.8, 0.5, spec.rotY + (rng.chance(0.5) ? Math.PI / 2 : 0), metal);
  }
  const f = frontFrame(spec, t, spec.front);
  if (rng.chance(0.45)) {
    const w = f.width * rng.range(0.5, 0.8);
    const h = rng.range(3.5, 6);
    const inset = 1.2;
    const cx = f.mid.x - f.out.x * inset;
    const cz = f.mid.z - f.out.z * inset;
    const n3: V3 = [f.out.x, 0, f.out.z];
    const pa: V3 = [cx - f.along.x * w * 0.5, y, cz - f.along.z * w * 0.5];
    const pb: V3 = [cx + f.along.x * w * 0.5, y, cz + f.along.z * w * 0.5];
    for (const p of [pa, pb]) g.beam(p, [p[0], y + h, p[2]], 0.25, 0.25, n3, metal);
    for (const k of [0.35, 0.68, 1]) {
      g.beam([pa[0], y + h * k, pa[2]], [pb[0], y + h * k, pb[2]], 0.18, 0.18, n3, metal);
    }
    g.beam([pa[0], y + h * 0.35, pa[2]], [pb[0], y + h, pb[2]], 0.12, 0.12, n3, metal);
    g.beam([pb[0], y + h * 0.35, pb[2]], [pa[0], y + h, pa[2]], 0.12, 0.12, n3, metal);
  }
  const ac = plain(PROP.acUnit, 0.6);
  for (const side of ALL_SIDES) {
    if (side === spec.front) continue;
    const ff = frontFrame(spec, t, side);
    const floors = Math.max(1, spec.floors - 1);
    const count = Math.floor(floors * ff.width * 0.022 * rng.range(0.5, 1.5));
    for (let i = 0; i < count; i++) {
      const fl = rng.int(1, floors - 1);
      const yy = b.windowY + fl * spec.floorH + 0.3;
      if (yy + 0.6 > t.y1) continue;
      const a = rng.range(-0.42, 0.42) * ff.width;
      const x = ff.mid.x + ff.along.x * a + ff.out.x * 0.2;
      const z = ff.mid.z + ff.along.z * a + ff.out.z * 0.2;
      const yaw = Math.atan2(ff.out.x, ff.out.z);
      g.box(x, yy, z, 0.8, 0.6, 0.3, yaw, ac);
    }
    if (rng.chance(0.5)) {
      const a = (rng.chance(0.5) ? 0.46 : -0.46) * ff.width;
      const x = ff.mid.x + ff.along.x * a + ff.out.x * 0.15;
      const z = ff.mid.z + ff.along.z * a + ff.out.z * 0.15;
      g.beam(
        [x, t.y0, z],
        [x, t.y1, z],
        0.15,
        0.15,
        [ff.out.x, 0, ff.out.z],
        plain(PROP.greyMetal, 0.5),
      );
    }
  }
  if (spec.h < 35 && rng.chance(0.15)) fireEscape(g, b, t);
}

function fireEscape(g: GeoBuilder, b: Bld, t: Tier): void {
  const { spec } = b;
  const f = frontFrame(spec, t, OPPOSITE[spec.front]);
  const steel = plain(PROP.fireEscape, 0.5);
  const n3: V3 = [f.out.x, 0, f.out.z];
  const w = 3;
  const dep = 1.3;
  for (let k = 1; k < spec.floors; k++) {
    const y = b.windowY + (k - 1) * spec.floorH;
    if (y > t.y1 - 1) break;
    const cx = f.mid.x + f.out.x * (dep / 2);
    const cz = f.mid.z + f.out.z * (dep / 2);
    const yaw = Math.atan2(f.out.x, f.out.z);
    g.box(cx, y - 0.1, cz, w, 0.1, dep, yaw, steel, true);
    const dir = k % 2 ? 1 : -1;
    const ex = cx + f.out.x * 0.3;
    const ez = cz + f.out.z * 0.3;
    g.beam(
      [ex - f.along.x * dir * w * 0.45, y, ez - f.along.z * dir * w * 0.45],
      [ex + f.along.x * dir * w * 0.45, y + spec.floorH, ez + f.along.z * dir * w * 0.45],
      0.7,
      0.12,
      n3,
      steel,
    );
    g.beam(
      [cx + f.out.x * dep * 0.5, y + 1, cz + f.out.z * dep * 0.5],
      [
        cx + f.out.x * dep * 0.5 + f.along.x * w * 0.5,
        y + 1,
        cz + f.out.z * dep * 0.5 + f.along.z * w * 0.5,
      ],
      0.06,
      0.06,
      n3,
      steel,
    );
  }
}

export function storefront(g: GeoBuilder, b: Bld, side: Side): void {
  const { spec, rng } = b;
  const t = spec.tiers[0];
  if (!t || t.shape === 'cylinder') return;
  const f = frontFrame(spec, t, side);
  const gh = spec.groundFloorH;
  const margin = 0.5 + (t.shape === 'chamfer' ? t.chamfer : 0);
  const w = f.width - 2 * margin;
  if (w < 2) return;
  const a = {
    x: f.mid.x - f.along.x * (w / 2) + f.out.x * 0.06,
    z: f.mid.z - f.along.z * (w / 2) + f.out.z * 0.06,
  };
  const c = {
    x: f.mid.x + f.along.x * (w / 2) + f.out.x * 0.06,
    z: f.mid.z + f.along.z * (w / 2) + f.out.z * 0.06,
  };
  const shop = glow(rng.chance(0.55) ? NEON.windowWarm.hex : NEON.windowAmber.hex, 0.6, true);
  shop.seed = b.seed01;
  shop.windowY = t.y0 + 0.15;
  g.wall(a.x, a.z, c.x, c.z, t.y0 + 0.15, t.y0 + gh - 1.0, 0, shop);
  const depth = rng.range(1.5, 3);
  const y = t.y0 + gh - 0.85;
  const striped = rng.chance(0.3);
  const top = striped ? style(FACADE.awning, rng.pick(PROP.awnings)) : plain(PROP.canopy, 0.6);
  const p0 = { x: a.x, z: a.z };
  const p1 = { x: c.x, z: c.z };
  const q0 = { x: a.x + f.out.x * depth, z: a.z + f.out.z * depth };
  const q1 = { x: c.x + f.out.x * depth, z: c.z + f.out.z * depth };
  const drop = striped ? 0.5 : 0.2;
  const n: V3 = [f.out.x * 0.2, 1, f.out.z * 0.2];
  g.quad(
    [q0.x, y - drop, q0.z],
    [q1.x, y - drop, q1.z],
    [p1.x, y + 0.2, p1.z],
    [p0.x, y + 0.2, p0.z],
    n,
    [0, w, w, 0],
    top,
  );
  g.wall(q0.x, q0.z, q1.x, q1.z, y - drop - 0.35, y - drop, 0, top);
  g.quad(
    [p0.x, y - 0.05, p0.z],
    [p1.x, y - 0.05, p1.z],
    [q1.x, y - drop - 0.05, q1.z],
    [q0.x, y - drop - 0.05, q0.z],
    [0, -1, 0],
    [0, 0, 0, 0],
    glow(NEON.windowWarm.hex, 0.55),
  );
}

export function apartment(g: GeoBuilder, b: Bld): void {
  const { spec, rng } = b;
  const t = spec.tiers[0];
  if (!t) return;
  const slab = plain(scaleHex(b.wall, 1.2), 0.8);
  const rail = plain(scaleHex(b.wall, 1.05), 0.8);
  for (const side of ALL_SIDES) {
    const role = faceRole(spec, side);
    const f = frontFrame(spec, t, side);
    const yaw = Math.atan2(f.out.x, f.out.z);
    if (role === 'south' || role === 'north') {
      const dep = role === 'south' ? 1.4 : 1.6;
      const railH = 1.1;
      const cx = f.mid.x + f.out.x * (dep / 2);
      const cz = f.mid.z + f.out.z * (dep / 2);
      for (let k = 1; k < spec.floors; k++) {
        const y = b.windowY + (k - 1) * spec.floorH;
        if (y > t.y1 - 1) break;
        g.box(cx, y - 0.15, cz, f.width, 0.15, dep, yaw, slab, true);
        const ex = f.mid.x + f.out.x * dep;
        const ez = f.mid.z + f.out.z * dep;
        const ax = ex - f.along.x * f.width * 0.5;
        const az = ez - f.along.z * f.width * 0.5;
        const bx = ex + f.along.x * f.width * 0.5;
        const bz = ez + f.along.z * f.width * 0.5;
        g.wall(ax, az, bx, bz, y, y + (role === 'south' ? railH * 0.85 : railH), 0, rail);
      }
      if (spec.groundFloorH > 4 && role === 'south') {
        for (const off of finOffsets(f.width, 6)) {
          const p = {
            x: f.mid.x + f.along.x * off - f.out.x * 0.6,
            z: f.mid.z + f.along.z * off - f.out.z * 0.6,
          };
          g.box(p.x, t.y0, p.z, 0.7, spec.groundFloorH, 0.7, yaw, slab);
        }
      }
    } else if (spec.tags.dong !== undefined && spec.tags.dong < MAX_HALF_INT) {
      const digits = String(spec.tags.dong).length;
      const gh = Math.min(6, (t.y1 - t.y0) * 0.12);
      const total = gh * 0.62 * digits;
      if (total > f.width - 2) continue;
      const y0 = t.y1 - gh - 3;
      const ax = f.mid.x - f.along.x * total * 0.5 + f.out.x * 0.05;
      const az = f.mid.z - f.along.z * total * 0.5 + f.out.z * 0.05;
      const bx = f.mid.x + f.along.x * total * 0.5 + f.out.x * 0.05;
      const bz = f.mid.z + f.along.z * total * 0.5 + f.out.z * 0.05;
      const s = style(FACADE.dong, b.wall, {
        windowY: y0,
        cellW: spec.tags.dong,
        cellH: digits,
        winW: gh,
      });
      g.wall(ax, az, bx, bz, y0, y0 + gh, 0, s);
    }
  }
  const longX = t.w >= t.d;
  const len = longX ? t.w : t.d;
  const houses = Math.max(1, Math.round(len / 30));
  for (let i = 0; i < houses; i++) {
    const off = (i - (houses - 1) / 2) * (len / houses);
    const p = toWorldP(t.x, t.z, spec.rotY, longX ? off : 0, longX ? 0 : off);
    g.box(
      p.x,
      t.y1,
      p.z,
      longX ? 6 : 8,
      rng.range(3, 4.5),
      longX ? 8 : 6,
      spec.rotY,
      plain(scaleHex(b.wall, 1.1)),
    );
  }
  const p = toWorldP(t.x, t.z, spec.rotY, longX ? len * 0.3 : 0, longX ? 0 : len * 0.3);
  waterTank(g, p.x, t.y1, p.z, 1.6, 2.4, PROP.tankGrey);
}

// 먼 층에도 보이는 선택은 rng 대신 시드 해시로 한다(LOD0과 LOD1이 따로 지어져도 같게)
export function hillRoof(
  spec: BuildingSpec,
  flat: boolean,
): { roof: number; gable: number | null; pilotis: number; attic: boolean } {
  const pick = (k: number): number => seeded01(spec.seed * 31 + k);
  const t0 = spec.tiers[0];
  const top = spec.tiers[spec.tiers.length - 1];
  const r = pick(1);
  const roof =
    r < 0.45
      ? (HILL_ROOF.green[Math.floor(pick(6) * HILL_ROOF.green.length)] ?? HILL_ROOF.concrete)
      : r < 0.8
        ? HILL_ROOF.concrete
        : HILL_ROOF.tar;
  const gable =
    top && Math.max(top.w, top.d) <= 13 && pick(2) < 0.22
      ? pick(3) < 0.6
        ? HILL_ROOF.tile
        : HILL_ROOF.slate
      : null;
  const pilotis =
    t0 && flat && spec.floors >= 3 && t0.y1 - t0.y0 >= spec.floorH * 2.5 && pick(4) < 0.3
      ? spec.floorH
      : 0; // 1층을 비운 다세대 주차장
  return { roof, gable, pilotis, attic: !gable && pick(5) < 0.45 };
}

export function hillHouse(b: Bld, T: Targets): void {
  const { spec, rng } = b;
  const t0 = spec.tiers[0];
  const t = spec.tiers[spec.tiers.length - 1]; // 캡슐 더미면 맨 위 단에 옥상 소품
  if (!t0 || !t) return;
  let maxT = spec.baseY;
  for (const [sx, sz] of [
    [-0.5, -0.5],
    [0.5, -0.5],
    [0.5, 0.5],
    [-0.5, 0.5],
  ] as const) {
    const p = toWorldP(spec.x, spec.z, spec.rotY, sx * spec.w, sz * spec.d);
    maxT = Math.max(maxT, terrainHeight(p.x, p.z));
  }
  const plinth = maxT - spec.baseY > 0.4 ? Math.min(maxT + 0.2, t0.y1 - 2.4) : t0.y0;
  b.windowY = Math.max(spec.baseY, plinth);
  // windowY를 정한 뒤여야 LOD2 창 줄이 LOD0/1처럼 기단과 맞음
  if (!b.inL2 && !discards(T.l2)) lowBox(b, T.l2);
  const parts = spec.tiers.map((u) => ({ u, o: tierOutline(u, spec.rotY, 8) }));
  const top = parts[parts.length - 1];
  const { roof, gable, pilotis, attic } = hillRoof(spec, plinth <= t0.y0 + 0.01);
  b.roof = roof;
  const shells = (g: GeoBuilder, lv: 0 | 1): void => {
    parts.forEach(({ u, o }, i) => {
      if (i === 0 && pilotis > 0) {
        const lift = u.y0 + pilotis;
        shell(g, b, { ...u, y0: lift }, o, i, lift);
        piloti(g, b, u, o, lift, lv);
      } else shell(g, b, u, o, i, i === 0 ? plinth : u.y0);
    });
    if (top && gable) gableRoof(g, top.u, spec.rotY, plain(gable, 0.8));
    if (top && attic) {
      const p = toWorldP(top.u.x, top.u.z, spec.rotY, -0.22 * top.u.w, 0.2 * top.u.d);
      g.box(p.x, top.u.y1, p.z, 3.2, 2.4, 2.8, spec.rotY, plain(scaleHex(b.wall, 1.08)));
      g.box(p.x, top.u.y1 + 2.4, p.z, 3.6, 0.12, 3.2, spec.rotY, plain(b.roof, 0.9));
      if (lv === 0) {
        const d = toWorldP(p.x, p.z, spec.rotY, 0.6, -1.42);
        g.box(d.x, top.u.y1, d.z, 0.9, 1.9, 0.06, spec.rotY, plain(PROP.greyMetal, 0.5)); // 철문
      }
    }
  };
  if (!discards(T.l1)) shells(T.l1, 1);
  const g = T.l0;
  if (discards(g)) return;
  shells(g, 0);
  for (const { u, o } of parts)
    if (!(gable && u === top?.u)) parapet(g, o, u.y1, 0.6, plain(scaleHex(b.wall, 1.1)));
  if (gable) return;
  if (rng.chance(0.75)) {
    const p = toWorldP(
      t.x,
      t.z,
      spec.rotY,
      rng.range(-0.25, 0.25) * t.w,
      rng.range(-0.25, 0.25) * t.d,
    );
    waterTank(g, p.x, t.y1, p.z, 0.8, rng.range(1.1, 1.6), rng.pick(PROP.hillTanks));
  }
  if (rng.chance(0.3)) {
    const p = toWorldP(t.x, t.z, spec.rotY, 0.22 * t.w, -0.2 * t.d);
    g.box(p.x, t.y1, p.z, 2.0, 0.42, 1.6, spec.rotY + 0.3, plain(PROP.platform, 0.85)); // 평상
  }
  const k = rng.int(0, 3);
  for (let i = 0; i < k; i++) {
    const p = toWorldP(t.x, t.z, spec.rotY, rng.range(-0.4, 0.4) * t.w, rng.range(-0.4, 0.4) * t.d);
    g.box(
      p.x,
      t.y1,
      p.z,
      0.5,
      0.45,
      0.5,
      rng.range(0, 3),
      plain(rng.chance(0.5) ? PROP.planters[0] : PROP.planters[1]),
    );
  }
  if (rng.chance(0.3)) {
    const a = toWorldP(t.x, t.z, spec.rotY, -0.35 * t.w, 0.35 * t.d);
    const c = toWorldP(t.x, t.z, spec.rotY, 0.35 * t.w, 0.35 * t.d);
    const pole = plain(PROP.pole);
    g.beam([a.x, t.y1, a.z], [a.x, t.y1 + 1.8, a.z], 0.06, 0.06, [1, 0, 0], pole);
    g.beam([c.x, t.y1, c.z], [c.x, t.y1 + 1.8, c.z], 0.06, 0.06, [1, 0, 0], pole);
    g.beam([a.x, t.y1 + 1.7, a.z], [c.x, t.y1 + 1.7, c.z], 0.03, 0.03, [0, 1, 0], pole);
  }
  if (rng.chance(0.45) && spec.floors >= 2 && pilotis === 0) {
    const side: Side = rng.chance(0.5) ? 'px' : 'nx';
    const f = frontFrame(spec, t, side);
    const s0 = {
      x: f.mid.x + f.out.x * 0.7 - f.along.x * t.d * 0.4,
      z: f.mid.z + f.out.z * 0.7 - f.along.z * t.d * 0.4,
    };
    const s1 = {
      x: f.mid.x + f.out.x * 0.7 + f.along.x * t.d * 0.35,
      z: f.mid.z + f.out.z * 0.7 + f.along.z * t.d * 0.35,
    };
    g.beam(
      [s0.x, b.windowY, s0.z],
      [s1.x, b.windowY + spec.floorH, s1.z],
      1.0,
      0.25,
      [f.out.x, 0, f.out.z],
      plain(PROP.outsideStair),
    );
  }
}

// 필로티: 1층은 기둥과 뒤쪽 계단실만 남기고 비운다(천장, 바닥, 주차 차)
function piloti(g: GeoBuilder, b: Bld, u: Tier, o: Outline, lift: number, lv: 0 | 1): void {
  const { spec } = b;
  const dark = plain(PROP.rustShade, 0.9);
  g.cap(o.pts, lift - 0.02, dark, true);
  const h = lift - u.y0;
  g.box(u.x, u.y0, u.z, u.w - 0.1, 0.04, u.d - 0.1, spec.rotY, plain(PROP.rawConcrete, 0.9));
  const core = toWorldP(u.x, u.z, spec.rotY, 0, u.d * 0.33);
  g.box(core.x, u.y0, core.z, u.w - 0.2, h, u.d * 0.34, spec.rotY, plain(b.wall, 0.85)); // 계단실과 현관
  for (const [sx, sz] of [
    [-1, -1],
    [1, -1],
    [0, -1],
  ] as const) {
    const c = toWorldP(u.x, u.z, spec.rotY, sx * (u.w / 2 - 0.3), sz * (u.d / 2 - 0.3));
    g.box(c.x, u.y0, c.z, 0.5, h, 0.5, spec.rotY, plain(scaleHex(b.wall, 1.1), 0.8));
  }
  if (lv !== 0) return;
  for (const sx of [-0.25, 0.25]) {
    if (seeded01(spec.seed * 7 + sx * 8) < 0.35) continue;
    const c = toWorldP(u.x, u.z, spec.rotY, sx * u.w, -u.d * 0.12);
    const col =
      PLAZA.cars[Math.floor(seeded01(spec.seed + sx) * PLAZA.cars.length)] ?? PLAZA.cars[0];
    g.box(c.x, u.y0, c.z, 1.8, 1.4, 4.2, spec.rotY, plain(col, 0.4));
  }
}

// 박공지붕: 긴 변을 따라 용마루, 처마는 벽 밖으로 조금 낸다
function gableRoof(g: GeoBuilder, u: Tier, rotY: number, s: Style): void {
  const alongX = u.w >= u.d;
  const L = (alongX ? u.w : u.d) / 2 + 0.3;
  const W = (alongX ? u.d : u.w) / 2 + 0.35;
  const H = Math.min(W * 0.75, 3);
  const y = u.y1;
  const P = (a: number, c: number, dy: number): V3 => {
    const p = toWorldP(u.x, u.z, rotY, alongX ? a : c, alongX ? c : a);
    return [p.x, y + dy, p.z];
  };
  const out = (a: V3, b: V3, c: V3, d: V3, hint: V3): void => {
    const n = normalOf(a, b, c);
    if (n[0] * hint[0] + n[1] * hint[1] + n[2] * hint[2] >= 0)
      g.quad(a, b, c, d, n, [a[0], b[0], c[0], d[0]], s);
    else g.quad(a, d, c, b, [-n[0], -n[1], -n[2]], [a[0], d[0], c[0], b[0]], s);
  };
  for (const sd of [-1, 1]) {
    const e = toWorldP(0, 0, rotY, alongX ? 0 : sd, alongX ? sd : 0);
    out(P(-L, sd * W, -0.25), P(L, sd * W, -0.25), P(L, 0, H), P(-L, 0, H), [e.x, 1, e.z]);
    const f = toWorldP(0, 0, rotY, alongX ? sd : 0, alongX ? 0 : sd);
    const a = P(sd * (L - 0.3), -W + 0.35, 0);
    const b2 = P(sd * (L - 0.3), W - 0.35, 0);
    const c = P(sd * (L - 0.3), 0, H - 0.2);
    const n = normalOf(a, b2, c);
    const flip = n[0] * f.x + n[2] * f.z < 0;
    const nn: V3 = flip ? [-n[0], -n[1], -n[2]] : n;
    const i0 = g.vertex(a, nn, a[0], s);
    const i1 = g.vertex(flip ? c : b2, nn, 0, s);
    const i2 = g.vertex(flip ? b2 : c, nn, 0, s);
    g.tri(i0, i1, i2);
  }
}

function normalOf(a: V3, b: V3, c: V3): V3 {
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  const x = uy * vz - uz * vy;
  const y = uz * vx - ux * vz;
  const z = ux * vy - uy * vx;
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}
