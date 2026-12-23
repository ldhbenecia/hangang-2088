import type { Rng } from '../core/random';
import { NEON } from '../core/palette';
import { baseKindOf } from '../city/layout';
import type { Tier } from '../city/types';
import { type Bld, tierStacks } from './bld';
import { UNIT_CYL12, UNIT_CYL8, UNIT_ICO, type GeoBuilder, type Style, type V3 } from './builder';
import { PROP } from './colors';
import { SUBSTATION_H } from './datacenter';
import { scaleHex, seeded01 } from './params';
import { face } from './seoul';
import { penthouse, ROOF, ROOF_EDGE, roofPlan, SOLAR_PITCH, UNIT_PITCH } from './roofPlan';
import { band, circleOutline, glow, plain, tierOutline, toWorldP } from './shapes';

// 가까이서만 보이는 옥상 설비. 첫 프레임 뒤에 lateDetail이 붙인다
const FAN_PITCH = 7; // m
const SOLAR_HEX = 0x141c2c;
const SHRUB_HEX = 0x24381e;

export function roofMechanical(g: GeoBuilder, b: Bld): void {
  const { spec, rng } = b;
  const metal = plain(PROP.roofPlant, 0.5);
  for (const tiers of tierStacks(spec)) {
    const t = tiers[tiers.length - 1];
    if (!t || t.shape === 'cylinder') continue;
    roofKit(g, b, t);
    if (spec.spireH === 0 && rng.chance(0.6)) antenna(g, b, t, rng.range(5, 16), metal);
    if (
      Math.min(t.w, t.d) > 20 &&
      (rng.chance(0.005) ||
        (baseKindOf(spec.district) === 'core' && seeded01(spec.seed + 99) < 0.04))
    )
      crane(g, t, spec.rotY, rng);
  }
}

// 중계기 기둥: 기둥 하나에 세로 안테나 판 둘
function antenna(g: GeoBuilder, b: Bld, t: Tier, h: number, metal: Style): void {
  const { spec, rng } = b;
  const p = toWorldP(t.x, t.z, spec.rotY, rng.range(-0.3, 0.3) * t.w, t.d * 0.42);
  g.beam([p.x, t.y1, p.z], [p.x, t.y1 + h, p.z], 0.22, 0.22, [1, 0, 0], metal);
  for (let k = 0; k < 2; k++) {
    const a = spec.rotY + k * Math.PI;
    g.box(
      p.x + Math.sin(a) * 0.5,
      t.y1 + h - 2.4,
      p.z + Math.cos(a) * 0.5,
      0.35,
      2,
      0.14,
      a,
      plain(PROP.acUnit, 0.5),
    );
  }
}

// 위에서만 보이는 팬: 어두운 팔각 면
function fan(g: GeoBuilder, x: number, y: number, z: number, r: number): void {
  g.cap(circleOutline(x, z, r, 8).pts, y, plain(PROP.serverFan, 0.6));
}

// 옥상 바닥 그림(roofPlan)과 같은 자리에 서는 입체 소품
export function roofKit(
  g: GeoBuilder,
  b: Bld,
  t: Tier,
): { x: number; y: number; z: number } | null {
  const plan = roofPlan(b, t);
  if (!plan) return null;
  const { spec, rng } = b;
  const y = t.y1;
  const P = (u: number, v: number): { x: number; z: number } => toWorldP(t.x, t.z, spec.rotY, u, v);
  const single = plan.split >= t.w / 2; // 기계실 없이 한 쓰임으로 덮은 옥상
  const ph = single ? { x: 0, z: 0, w: 0, d: 0 } : penthouse(t, plan.split);
  const c = P(ph.x, ph.z);
  const top = single ? 0 : rng.range(3, 5.5);
  if (!single) g.box(c.x, y, c.z, ph.w, top, ph.d, spec.rotY, plain(scaleHex(b.roof, 1.05), 0.7));
  if (!single && spec.archetype !== 'sangga' && rng.chance(0.4))
    for (const s of [-1, 1]) {
      const q = P(ph.x + s * ph.w * 0.22, ph.z);
      const r = Math.min(2, ph.w * 0.2, ph.d * 0.4);
      g.place(UNIT_CYL8, q.x, y + top, q.z, r, 2.2, r, 0, plain(PROP.tankGrey, 0.5)); // 냉각탑
      fan(g, q.x, y + top + 2.22, q.z, r * 0.8);
    }
  for (const [kind, x0, x1] of [
    [plan.a, -t.w / 2 + ROOF_EDGE, Math.min(plan.split, t.w / 2) - ROOF_EDGE],
    [plan.b, plan.split + ROOF_EDGE, t.w / 2 - ROOF_EDGE],
  ] as const) {
    const w = x1 - x0;
    const z0 = -t.d / 2 + ROOF_EDGE;
    const d = t.d - 2 * ROOF_EDGE;
    if (w < 2 || d < 2) continue;
    if (kind === ROOF.plant) {
      const n = Math.min(4, Math.floor(w / UNIT_PITCH));
      for (let i = 0; i < n; i++) {
        const q = P(x0 + (i + 0.5) * UNIT_PITCH, z0 + 1.4);
        g.box(q.x, y + 0.25, q.z, 2.4, 1.5, 1.6, spec.rotY, plain(PROP.acUnit, 0.5));
        fan(g, q.x, y + 1.77, q.z, 0.6);
      }
    } else if (kind === ROOF.solar) {
      const n = Math.min(10, Math.floor(d / SOLAR_PITCH));
      for (let i = 0; i < n; i++) {
        const v = z0 + i * SOLAR_PITCH;
        if (v + 2.4 > ph.z - ph.d / 2 && v < ph.z + ph.d / 2) continue; // 기계실과 겹치는 줄
        const at = (u: number, k: number, h: number): V3 => {
          const q = P(u, v + k);
          return [q.x, y + h, q.z];
        };
        face(
          g,
          [at(x0, 0.3, 0.3), at(x1, 0.3, 0.3), at(x1, 2.2, 1.1), at(x0, 2.2, 1.1)],
          plain(SOLAR_HEX, 0.2),
          at((x0 + x1) / 2, 1, -5),
        );
      }
    } else if (kind === ROOF.garden) {
      const q = P(x0 + w * 0.4, z0 + 2.5);
      const r = Math.min(1.6, w * 0.3);
      g.place(UNIT_ICO, q.x, y + r * 0.6, q.z, r, r * 0.8, r, 0, plain(SHRUB_HEX, 0.95));
    }
  }
  return { ...c, y: y + top }; // 기계실 지붕
}

function crane(g: GeoBuilder, t: Tier, rotY: number, rng: Rng): void {
  const steel = plain(PROP.craneSteel, 0.6);
  const p = toWorldP(t.x, t.z, rotY, t.w * 0.25, -t.d * 0.2);
  const h = rng.range(18, 30);
  g.beam([p.x, t.y1, p.z], [p.x, t.y1 + h, p.z], 1.6, 1.6, [1, 0, 0], steel);
  const yaw = rng.range(0, Math.PI * 2);
  const dx = Math.cos(yaw);
  const dz = Math.sin(yaw);
  g.beam(
    [p.x - dx * 10, t.y1 + h, p.z - dz * 10],
    [p.x + dx * 40, t.y1 + h, p.z + dz * 40],
    1.2,
    1.2,
    [0, 1, 0],
    steel,
  );
  g.box(p.x - dx * 9, t.y1 + h - 3, p.z - dz * 9, 3, 3, 3, yaw, plain(PROP.craneWeight));
}

export function helipad(g: GeoBuilder, b: Bld): void {
  const t = b.spec.tiers[b.spec.tiers.length - 1];
  if (!t) return;
  const r = t.w / 2 - 1.5;
  g.place(UNIT_CYL12, t.x, t.y1, t.z, r, 0.6, r, 0, plain(PROP.helipad, 0.6));
  const o = tierOutline({ ...t, w: 2 * r, d: 2 * r }, 0, 24);
  band(g, o, t.y1 + 0.6, 0.15, 0.05, glow(NEON.neonTeal.hex, 1.2));
}

export function warehouseProps(g: GeoBuilder, b: Bld): void {
  const { spec, rng } = b;
  const t = spec.tiers[0];
  if (!t) return;
  const metal = plain(PROP.greyMetal, 0.5);
  const n = rng.int(2, 6);
  for (let i = 0; i < n; i++) {
    const p = toWorldP(t.x, t.z, spec.rotY, rng.range(-0.4, 0.4) * t.w, rng.range(-0.4, 0.4) * t.d);
    g.place(UNIT_CYL8, p.x, t.y1, p.z, 0.6, rng.range(1.5, 3), 0.6, 0, metal);
  }
}

function serverFans(g: GeoBuilder, b: Bld, t: Tier): void {
  const nu = Math.floor((t.w - 4) / FAN_PITCH); // 셰이더 roofPaint의 격자와 같다
  const nv = Math.floor((t.d - 4) / FAN_PITCH);
  for (let i = 0; i < nu; i++)
    for (let j = 0; j < nv; j++) {
      const p = toWorldP(
        t.x,
        t.z,
        b.spec.rotY,
        (i - (nu - 1) / 2) * FAN_PITCH,
        (j - (nv - 1) / 2) * FAN_PITCH,
      );
      g.place(UNIT_CYL8, p.x, t.y1, p.z, 2.6, 1.3, 2.6, 0, plain(scaleHex(b.roof, 1.1), 0.6));
      fan(g, p.x, t.y1 + 1.32, p.z, 2.1);
    }
}

// 옥상: 서버 블록은 냉각 팬 격자와 가끔 냉각탑, 벽을 따라 배관. 변전 설비는 변압기 줄
export function serverRoof(g: GeoBuilder, b: Bld): void {
  const { spec, rng } = b;
  const t = spec.tiers[0];
  if (!t) return;
  const P = (u: number, v: number): { x: number; z: number } => toWorldP(t.x, t.z, spec.rotY, u, v);
  if (spec.h < SUBSTATION_H) {
    const box = plain(PROP.transformer, 0.6);
    const n = Math.max(2, Math.floor(t.w / 6));
    for (let i = 0; i < n; i++) {
      const p = P(-t.w / 2 + (t.w * (i + 0.5)) / n, 0);
      g.box(p.x, t.y1, p.z, 2.6, 2.4, 3.4, spec.rotY, box);
      g.place(UNIT_CYL8, p.x, t.y1 + 2.4, p.z, 0.25, 1.4, 0.25, 0, plain(PROP.greyMetal, 0.5));
    }
    return;
  }
  if (roofPlan(b, t)?.a !== ROOF.chiller) roofKit(g, b, t);
  else serverFans(g, b, t);
  if (rng.chance(0.35)) {
    const tower = plain(scaleHex(PROP.serverRoof, 0.9), 0.8);
    for (const s of [-1, 1]) {
      const p = P(s * t.w * 0.3, t.d * 0.3);
      g.place(UNIT_CYL12, p.x, t.y1, p.z, 3.2, rng.range(6, 9), 3.2, 0, tower);
    }
  }
  const duct = plain(PROP.duct, 0.6);
  const side = rng.chance(0.5) ? 1 : -1;
  for (const y of [5, 7.5]) {
    const a = P(-t.w / 2, side * (t.d / 2 + 0.8));
    const c = P(t.w / 2, side * (t.d / 2 + 0.8));
    g.beam([a.x, t.y0 + y, a.z], [c.x, t.y0 + y, c.z], 1.1, 1.1, [0, 1, 0], duct);
  }
}
