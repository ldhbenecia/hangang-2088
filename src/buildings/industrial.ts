import { face, frame } from './seoul';
import { createRng } from '../core/random';
import { NEON } from '../core/palette';
import type { BuildingSpec, Tier } from '../city/types';
import { UNIT_CYL8, type GeoBuilder, type Style, type V3 } from './builder';
import { scaleHex, baseArchetype, seeded01 } from './params';
import { edgeNormal, glow, plain, toWorldP } from './shapes';
import { PROP } from './colors';
import { type Targets, type Bld, discards } from './bld';
export function warehouseRoof(g: GeoBuilder, b: Bld): void {
  const { spec } = b;
  const t = spec.tiers[0];
  if (!t) return;
  const longX = t.w >= t.d;
  const span = longX ? t.d : t.w;
  const rise = span * 0.1;
  const y = t.y1;
  const hw = t.w / 2;
  const hd = t.d / 2;
  const P = frame(t.x, t.z, spec.rotY);
  const roof = plain(scaleHex(b.wall, 0.85), spec.district === 'industrial' ? 0.9 : 0.55);
  if (spec.district === 'industrial' && seeded01(spec.seed + 71) < 0.45)
    return sawtooth(g, t, P, roof);
  if (longX) {
    const n1 = toWorldP(0, 0, spec.rotY, 0, 1);
    const n2 = toWorldP(0, 0, spec.rotY, 0, -1);
    g.quad(
      P(-hw, y, hd),
      P(hw, y, hd),
      P(hw, y + rise, 0),
      P(-hw, y + rise, 0),
      [n1.x * 0.2, 1, n1.z * 0.2],
      [0, 0, 0, 0],
      roof,
    );
    g.quad(
      P(hw, y, -hd),
      P(-hw, y, -hd),
      P(-hw, y + rise, 0),
      P(hw, y + rise, 0),
      [n2.x * 0.2, 1, n2.z * 0.2],
      [0, 0, 0, 0],
      roof,
    );
    gable(g, P(hw, y, hd), P(hw, y, -hd), P(hw, y + rise, 0), roof);
    gable(g, P(-hw, y, -hd), P(-hw, y, hd), P(-hw, y + rise, 0), roof);
  } else {
    const n1 = toWorldP(0, 0, spec.rotY, 1, 0);
    const n2 = toWorldP(0, 0, spec.rotY, -1, 0);
    g.quad(
      P(hw, y, hd),
      P(hw, y, -hd),
      P(0, y + rise, -hd),
      P(0, y + rise, hd),
      [n1.x * 0.2, 1, n1.z * 0.2],
      [0, 0, 0, 0],
      roof,
    );
    g.quad(
      P(-hw, y, -hd),
      P(-hw, y, hd),
      P(0, y + rise, hd),
      P(0, y + rise, -hd),
      [n2.x * 0.2, 1, n2.z * 0.2],
      [0, 0, 0, 0],
      roof,
    );
    gable(g, P(-hw, y, hd), P(hw, y, hd), P(0, y + rise, hd), roof);
    gable(g, P(hw, y, -hd), P(-hw, y, -hd), P(0, y + rise, -hd), roof);
  }
}

// 톱날 지붕: 한쪽은 경사면, 다른 쪽은 세로 채광창
function sawtooth(g: GeoBuilder, t: Tier, P: ReturnType<typeof frame>, roof: Style): void {
  const n = Math.max(2, Math.round(t.d / 6.5));
  const step = t.d / n;
  const hw = t.w / 2;
  const y = t.y1;
  const top = y + step * 0.42;
  const glass = plain(PROP.skylight, 0.15);
  for (let i = 0; i < n; i++) {
    const a = -t.d / 2 + i * step;
    const c = a + step;
    const inside = P(0, y - 1, a + step * 0.6);
    face(g, [P(-hw, y, a), P(hw, y, a), P(hw, top, c), P(-hw, top, c)], roof, inside);
    face(g, [P(-hw, y, c), P(hw, y, c), P(hw, top, c), P(-hw, top, c)], glass, inside);
    gable(g, P(hw, y, c), P(hw, y, a), P(hw, top, c), roof);
    gable(g, P(-hw, y, a), P(-hw, y, c), P(-hw, top, c), roof);
  }
}

export function gable(g: GeoBuilder, a: V3, c: V3, top: V3, s: Style): void {
  const n = edgeNormal({ x: a[0], z: a[2] }, { x: c[0], z: c[2] });
  const N: V3 = [n.x, 0, n.z];
  const len = Math.hypot(c[0] - a[0], c[2] - a[2]) || 1;
  const uTop = ((top[0] - a[0]) * (c[0] - a[0]) + (top[2] - a[2]) * (c[2] - a[2])) / len;
  const i0 = g.vertex(a, N, 0, s);
  const i1 = g.vertex(c, N, len, s);
  const i2 = g.vertex(top, N, uTop, s);
  g.tri(i0, i1, i2);
}

export function industrialStacks(spec: BuildingSpec, T: Targets): void {
  if (baseArchetype(spec) !== 'warehouse') return;
  const rng = createRng(spec.seed ^ 0x5a5a);
  const t = spec.tiers[0];
  if (!t || !rng.chance(0.3)) return;
  const p = toWorldP(t.x, t.z, spec.rotY, t.w * 0.35, t.d * 0.3);
  const h = rng.range(25, 50);
  const r = rng.range(1.2, 2);
  const body = plain(PROP.chimney, 0.8);
  // 창고보다 높아 스카이라인에 보이므로 LOD2에도 둠
  for (const g of [T.l0, T.l1, T.l2]) {
    if (discards(g)) continue;
    g.place(UNIT_CYL8, p.x, t.y0, p.z, r, h, r, 0, body);
    g.place(
      UNIT_CYL8,
      p.x,
      t.y0 + h - 5,
      p.z,
      r * 1.02,
      2,
      r * 1.02,
      0,
      plain(PROP.chimneyBand, 0.7),
    );
    g.box(p.x, t.y0 + h, p.z, 0.6, 0.6, 0.6, 0, glow(NEON.neonRed.hex, 2.5));
  }
}

// 짓다 만 초고층: 먼저 올라간 코어, 아래 몇 층만 두른 외벽, 맨 슬래브, 위로 삐져나온 기둥, 멈춘 크레인. 불은 크레인 경고등뿐
export function skeletonFrame(b: Bld, T: Targets): void {
  const { spec } = b;
  const t = spec.tiers[0];
  if (!t) return;
  const rng = createRng(spec.seed ^ 0x51e1);
  const fh = spec.floorH;
  const floors = Math.max(4, Math.floor((t.y1 - t.y0) / fh) - 1); // 코어만 맨 위(t.y1)까지
  const clad = Math.floor(floors * rng.range(0.12, 0.25));
  const slabs = floors - rng.int(1, 3);
  const concrete = plain(PROP.rawConcrete, 0.95);
  const shell = plain(scaleHex(b.wall, 0.55), 0.9);
  const steel = plain(PROP.craneSteel, 0.6);
  const lamp = glow(NEON.neonRed.hex, 2.5);
  const cols: { x: number; z: number; top: number }[] = [];
  for (const u of [-0.46, 0, 0.46]) {
    for (const v of [-0.46, 0, 0.46]) {
      if (u === 0 && v === 0) continue;
      const p = toWorldP(t.x, t.z, spec.rotY, u * t.w, v * t.d);
      cols.push({ ...p, top: t.y0 + (slabs + rng.int(0, 2)) * fh });
    }
  }
  const coreTop = t.y1;
  const yaw = rng.range(0, Math.PI * 2);
  const dx = Math.cos(yaw);
  const dz = Math.sin(yaw);
  const jibY = coreTop + Math.max(spec.spireH, 12);
  const jib = Math.hypot(t.w, t.d) / 2 + 2; // 필지 밖 이웃 위로 넘지 않게
  const levels: [GeoBuilder, 0 | 1 | 2][] = [
    [T.l0, 0],
    [T.l1, 1],
    [T.l2, 2],
  ];
  for (const [g, lv] of levels) {
    if (discards(g)) continue;
    g.box(t.x, t.y0, t.z, t.w * 0.28, coreTop - t.y0, t.d * 0.28, spec.rotY, concrete);
    if (clad > 0) g.box(t.x, t.y0, t.z, t.w, clad * fh, t.d, spec.rotY, shell);
    const step = lv === 2 ? 3 : 1;
    for (let i = Math.max(clad, 1); i <= slabs; i += step) {
      g.box(t.x, t.y0 + i * fh - 0.35, t.z, t.w, 0.35, t.d, spec.rotY, concrete);
    }
    if (lv < 2) {
      const y0 = t.y0 + clad * fh;
      for (const c of cols)
        g.beam([c.x, y0, c.z], [c.x, c.top, c.z], 0.9, 0.9, [1, 0, 0], concrete);
    }
    g.beam([t.x, coreTop, t.z], [t.x, jibY, t.z], 1.6, 1.6, [1, 0, 0], steel);
    const tip: V3 = [t.x + dx * jib, jibY, t.z + dz * jib];
    g.beam([t.x - dx * jib * 0.4, jibY, t.z - dz * jib * 0.4], tip, 1.2, 1.2, [0, 1, 0], steel);
    const back = jib * 0.36;
    g.box(t.x - dx * back, jibY - 3, t.z - dz * back, 3, 3, 3, yaw, plain(PROP.craneWeight));
    g.box(t.x, jibY + 0.8, t.z, 0.9, 0.9, 0.9, 0, lamp);
    g.box(tip[0], jibY + 0.6, tip[2], 0.8, 0.8, 0.8, 0, lamp);
  }
}
