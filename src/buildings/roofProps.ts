import type { Rng } from '../core/random';
import { NEON } from '../core/palette';
import { baseKindOf } from '../city/layout';
import type { Tier } from '../city/types';
import { type Bld, tierStacks } from './bld';
import { UNIT_CYL12, UNIT_CYL8, type GeoBuilder } from './builder';
import { PROP } from './colors';
import { SUBSTATION_H } from './datacenter';
import { scaleHex, seeded01 } from './params';
import { band, glow, plain, tierOutline, toWorldP } from './shapes';

// 가까이서만 보이는 옥상 설비. 첫 프레임 뒤에 lateDetail이 붙인다
const FAN_PITCH = 7; // m

export function roofMechanical(g: GeoBuilder, b: Bld): void {
  const { spec, rng } = b;
  const stacks = tierStacks(spec);
  const dark = plain(scaleHex(b.roof, 0.8), 0.7);
  const metal = plain(PROP.roofPlant, 0.5);
  for (const tiers of stacks) {
    const t = tiers[tiers.length - 1];
    if (!t) continue;
    const y = t.y1;
    const r = Math.min(t.w, t.d);
    if (t.shape === 'cylinder') continue;
    const pw = t.w * rng.range(0.35, 0.6);
    const pd = t.d * rng.range(0.35, 0.6);
    g.box(t.x, y, t.z, pw, rng.range(3, 6), pd, spec.rotY, dark);
    const n = rng.int(2, 6);
    for (let i = 0; i < n; i++) {
      const p = toWorldP(
        t.x,
        t.z,
        spec.rotY,
        rng.range(-0.4, 0.4) * t.w,
        rng.range(-0.4, 0.4) * t.d,
      );
      g.box(p.x, y, p.z, 2.2, 1.4, 1.6, spec.rotY, metal);
    }
    if (spec.spireH === 0 && rng.chance(0.6)) {
      const k = rng.int(1, 3);
      for (let i = 0; i < k; i++) {
        const p = toWorldP(
          t.x,
          t.z,
          spec.rotY,
          rng.range(-0.3, 0.3) * t.w,
          rng.range(-0.3, 0.3) * t.d,
        );
        const h = rng.range(4, 20);
        g.beam([p.x, y, p.z], [p.x, y + h, p.z], 0.25, 0.25, [1, 0, 0], metal);
      }
    }
    if (
      r > 20 &&
      (rng.chance(0.005) ||
        (baseKindOf(spec.district) === 'core' && seeded01(spec.seed + 99) < 0.04))
    ) {
      crane(g, t, spec.rotY, rng);
    }
  }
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
  const fan = plain(PROP.serverFan, 0.5);
  const nu = Math.min(6, Math.floor((t.w - 4) / FAN_PITCH));
  const nv = Math.min(4, Math.floor((t.d - 4) / FAN_PITCH));
  for (let i = 0; i < nu; i++) {
    for (let j = 0; j < nv; j++) {
      const p = P((i - (nu - 1) / 2) * FAN_PITCH, (j - (nv - 1) / 2) * FAN_PITCH);
      g.place(UNIT_CYL12, p.x, t.y1, p.z, 2.4, 1.2, 2.4, 0, fan);
    }
  }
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
