import { terrainHeight } from '../city/layout';
import type { BuildingSpec, Side, Tier } from '../city/types';
import { TANK_BODY, TANK_LID, type GeoBuilder, type V3 } from './builder';
import { scaleHex, seeded01 } from './params';
import { parapet, plain, tierOutline, toWorldP, type Outline, type P2 } from './shapes';
import type { Style } from './builder';
import { HILL_ROOF, PROP } from './colors';
import { type Targets, type Bld, discards } from './bld';
import { shell, lowBox } from './facade';

export function frontFrame(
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

export function waterTank(
  g: GeoBuilder,
  x: number,
  y: number,
  z: number,
  r: number,
  h: number,
  hex: number,
): void {
  g.box(x, y, z, r * 1.9, 0.5, r * 1.9, 0, plain(PROP.tankBase, 0.7));
  g.place(TANK_BODY, x, y + 0.5, z, r, h, r, 0, plain(hex, 0.55));
  g.place(TANK_LID, x, y + 0.5 + h, z, r * 1.02, r * 0.35, r * 1.02, 0, plain(hex, 0.55));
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

// 비탈에서 1층 바닥을 받치는 기단의 윗면
export function hillPlinth(spec: BuildingSpec, t0: Tier): number {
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
  return maxT - spec.baseY > 0.4 ? Math.min(maxT + 0.2, t0.y1 - 2.4) : t0.y0;
}

export function hillHouse(b: Bld, T: Targets): void {
  const { spec, rng } = b;
  const t0 = spec.tiers[0];
  const t = spec.tiers[spec.tiers.length - 1]; // 캡슐 더미면 맨 위 단에 옥상 소품
  if (!t0 || !t) return;
  const plinth = hillPlinth(spec, t0);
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
        piloti(g, b, u, o, lift);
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
    if (!b.shopSides.has(side)) outsideStair(g, b, t, side);
  }
}

// 바닥에서 2층 문까지: 옆판, 디딤판, 바깥쪽 난간, 참
function outsideStair(g: GeoBuilder, b: Bld, t: Tier, side: Side): void {
  const f = frontFrame(b.spec, t, side);
  const soil = [-3.5, 0, 3.5].map((a) =>
    terrainHeight(f.mid.x + f.out.x * 0.6 + f.along.x * a, f.mid.z + f.out.z * 0.6 + f.along.z * a),
  );
  const ground = Math.max(t.y0, Math.min(...soil)); // 비탈에서도 계단 밑이 뜨지 않게
  // 주택의 windowY는 1층 바닥이고, 상가는 2층 바닥이다
  const top = b.windowY - ground > 2.4 ? b.windowY : b.windowY + b.spec.floorH;
  const rise = top - ground;
  if (top > t.y1 - 2.2) return;
  const landing = 1.3;
  const run = Math.min(rise * 1.45, f.width - landing - 1.2);
  if (run < rise * 0.9) return; // 벽이 짧아 너무 가파르다
  const steel = plain(PROP.outsideStair, 0.6);
  const p = (a: number, o: number, y: number): V3 => [
    f.mid.x + f.along.x * a + f.out.x * o,
    y,
    f.mid.z + f.along.z * a + f.out.z * o,
  ];
  const yaw = Math.atan2(-f.along.z, f.along.x);
  const a0 = -(run + landing) / 2;
  const a1 = a0 + run;
  const [near, far, mid] = [0.12, 1.12, 0.62]; // m, 벽에서
  const up: V3 = [f.out.x, 0, f.out.z];
  const n = Math.round(rise / 0.26);
  for (let i = 1; i < n; i++) {
    const c = p(a0 + (run * (i - 0.5)) / n, mid, ground + (rise * i) / n - 0.05);
    g.box(c[0], c[1], c[2], run / n + 0.03, 0.05, far - near, yaw, steel);
  }
  for (const o of [near, far])
    g.beam(p(a0, o, ground + 0.02), p(a1, o, top - 0.12), 0.05, 0.26, up, steel);
  const deck = p(a1 + landing / 2, mid, top - 0.1);
  g.box(deck[0], deck[1], deck[2], landing, 0.1, far - near + 0.05, yaw, steel);
  const rail = 0.95;
  const end = a1 + landing;
  g.beam(p(a0, far, ground + rail), p(a1, far, top + rail), 0.05, 0.05, up, steel);
  g.beam(p(a1, far, top + rail), p(end, far, top + rail), 0.05, 0.05, up, steel);
  for (const k of [0, 0.25, 0.5, 0.75, 1]) {
    const y = ground + rise * k;
    g.beam(p(a0 + run * k, far, y), p(a0 + run * k, far, y + rail), 0.04, 0.04, up, steel);
  }
  g.beam(p(end, far, ground), p(end, far, top + rail), 0.07, 0.07, up, steel); // 참을 받치는 기둥
  const door = p(a1 + landing / 2, 0.03, top);
  g.box(door[0], door[1], door[2], 0.95, 2.05, 0.08, yaw, plain(PROP.rustShade, 0.6));
}

// 필로티: 1층은 기둥과 뒤쪽 계단실만 남기고 비운다(천장, 바닥). 주차 칸은 lateDetail이 채운다
function piloti(g: GeoBuilder, b: Bld, u: Tier, o: Outline, lift: number): void {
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
