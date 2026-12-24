import { NEON } from '../core/palette';
import { buildingContaining } from '../city/layout';
import type { BuildingSpec, Layout, Tier } from '../city/types';
import { UNIT_ICO, type GeoBuilder, type V3 } from './builder';
import { PROP } from './colors';
import { formSpec } from './futureForm';
import { FACADE, seeded01 } from './params';
import { ROOF } from './roofPlan';
import { face, frame } from './seoul';
import { band, glow, plain, rectOutline, style, toWorldP } from './shapes';

const GREEN_BACK = 0x2c3a2c;
const LEAVES = [0x16281a, 0x1c3018, 0x24301a, 0x142418];
const VINE_TOP = 35; // m, 이 위는 덤불 하나로 줄인다
const NEAR_TOP = 80; // m, 거리에서 덤불이 읽히는 높이
const SOLAR_BLUE = 0x141c2c;

// 외벽 부가물: 외골격, 모서리 빛 이음매, 바깥 엘리베이터, 덕트, 수직 정원, 태양광 차양(ART_DIRECTION 4.6). 모두 모서리 쪽에 둬 면 가운데 간판을 피한다
type KitKind = 'exo' | 'seams' | 'lift' | 'ducts' | 'green' | 'solar';

interface Kit {
  kind: KitKind;
  id: number;
  v: number; // 엘리베이터 자리(면 앞뒤 × 좌우), 나머지는 0
}

const TOWERS = new Set(['setbackTower', 'officeSlab', 'cantileverTower']);
const LIFT_OUT = 2.2; // m, 샤프트가 벽 밖으로 나오는 깊이

const boxTiers = (s: BuildingSpec): Tier[] => s.tiers.filter((t) => t.shape !== 'cylinder');
const cut = (t: Tier): number =>
  t.shape === 'chamfer' ? Math.min(t.chamfer, t.w * 0.225, t.d * 0.225) : 0; // rectOutline과 같은 제한

const EXO_MIN = 20; // m, 이보다 낮은 단에는 외골격을 두르지 않는다
const shadeFrom = (s: BuildingSpec): number => s.baseY + s.groundFloorH + s.floorH * 1.9; // m, 맨 아래 차양

// 수직 정원 띠의 크기. 너무 낮거나 좁은 단에는 두지 않는다
function greenStrip(s: BuildingSpec, t: Tier): { y0: number; h: number; w: number } | null {
  const y0 = t.y0 + (t === s.tiers[0] ? s.groundFloorH + 1 : 1);
  const h = t.y1 - 1 - y0;
  const w = Math.min(9, t.w * 0.26);
  return h < 8 || w < 3 ? null : { y0, h, w };
}

export function planKits(L: Layout, skip: ReadonlySet<number>): Kit[] {
  const out: Kit[] = [];
  for (const raw of L.buildings) {
    if (raw.tags.landmark || raw.tags.palacePart || skip.has(raw.id)) continue;
    const s = formSpec(raw);
    const p = seeded01(s.seed + 611);
    if (TOWERS.has(s.archetype) && s.h >= 90 && boxTiers(s).length > 0) {
      if (p < 0.22) {
        if (boxTiers(s).some((t) => t.y1 - t.y0 >= EXO_MIN))
          out.push({ kind: 'exo', id: s.id, v: 0 });
      } else if (p < 0.5) out.push({ kind: 'seams', id: s.id, v: 0 });
      else if (p < 0.8) {
        const v = [0, 1, 2, 3].find((i) => liftFits(L, s, i));
        if (v !== undefined) out.push({ kind: 'lift', id: s.id, v });
      } else if (boxTiers(s).some((t) => greenStrip(s, t)))
        out.push({ kind: 'green', id: s.id, v: 0 });
    } else if (s.h >= 24 && s.h < 90 && s.tiers[0]?.shape === 'box' && p < 0.15) {
      out.push({ kind: 'ducts', id: s.id, v: 0 });
    } else if (TOWERS.has(s.archetype) && s.h >= 24 && s.tiers[0]?.shape === 'box' && p < 0.6) {
      if (p >= 0.38 && shadeFrom(s) < s.tiers[0].y1 - 2)
        out.push({ kind: 'solar', id: s.id, v: 0 });
      else if (p < 0.38 && boxTiers(s).some((t) => greenStrip(s, t)))
        out.push({ kind: 'green', id: s.id, v: 0 });
    }
  }
  return out;
}

function liftAt(
  s: BuildingSpec,
  v: number,
): { t: Tier; lx: number; lz: number; out: number; y1: number } | null {
  const t = s.tiers[0];
  if (!t || t.shape !== 'box' || t.y1 - t.y0 < 60) return null;
  const side = (seeded01(s.seed + 613) < 0.5 ? 1 : -1) * (v & 1 ? -1 : 1);
  const out = v & 2 ? 1 : -1;
  return { t, lx: t.w * 0.3 * side, lz: out * (t.d / 2 + LIFT_OUT / 2), out, y1: t.y1 };
}

function liftFits(L: Layout, s: BuildingSpec, v: number): boolean {
  const a = liftAt(s, v);
  if (!a) return false;
  for (const ahead of [0, 15, 30]) {
    const c = toWorldP(a.t.x, a.t.z, s.rotY, a.lx, a.lz + a.out * (LIFT_OUT / 2 + ahead)); // 앞이 트여야 보인다
    for (const y of [a.t.y0 + 10, (a.t.y0 + a.y1) / 2, a.y1 - 2]) {
      const hit = buildingContaining(L, c.x, y, c.z);
      if (hit !== null && hit !== s.id) return false;
    }
  }
  return true;
}

const corners = (t: Tier, rotY: number, inset: number): { x: number; z: number }[] =>
  [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([sx, sz]) =>
    toWorldP(
      t.x,
      t.z,
      rotY,
      (sx as number) * (t.w / 2 - inset - cut(t) / 2),
      (sz as number) * (t.d / 2 - inset - cut(t) / 2),
    ),
  );

const accent = (seed: number): number =>
  [NEON.neonCyan.hex, NEON.neonAmber.hex, NEON.neonMagenta.hex][
    Math.floor(seeded01(seed + 617) * 3)
  ] ?? NEON.neonCyan.hex;

function exo(g: GeoBuilder, s: BuildingSpec): void {
  const steel = plain(PROP.exoSteel, 0.45);
  const seam = glow(accent(s.seed), 1.2);
  const step = (s.floorH || 3.6) * 4;
  for (const t of boxTiers(s)) {
    if (t.y1 - t.y0 < EXO_MIN) continue;
    for (const c of corners(t, s.rotY, -1))
      g.box(c.x, t.y0, c.z, 2.6, t.y1 - t.y0, 2.6, s.rotY, steel);
    const o = rectOutline(t.x, t.z, t.w, t.d, s.rotY, cut(t));
    let k = 0;
    for (let y = t.y0 + step; y < t.y1 - 2; y += step, k++)
      band(g, o, y, 1.2, 1.6, k % 3 === 2 ? seam : steel);
  }
}

function seams(g: GeoBuilder, s: BuildingSpec): void {
  const lit = glow(accent(s.seed), 2);
  for (const t of boxTiers(s)) {
    for (const c of corners(t, s.rotY, -0.2))
      g.box(c.x, t.y0 + 0.5, c.z, 0.9, t.y1 - t.y0 - 0.5, 0.9, s.rotY, lit);
  }
}

function lift(g: GeoBuilder, s: BuildingSpec, v: number): void {
  const a = liftAt(s, v);
  if (!a) return;
  const shaft = glow(PROP.liftShaft, 1); // 유리 샤프트가 밤에 은은히 비침
  const rail = glow(NEON.neonCyan.hex, 1.8);
  const cab = glow(NEON.windowWarm.hex, 2.6);
  const y0 = a.t.y0 + 2;
  const P = (dx: number, dz: number): { x: number; z: number } =>
    toWorldP(a.t.x, a.t.z, s.rotY, a.lx + dx, a.lz + dz);
  const c = P(0, 0);
  g.box(c.x, y0, c.z, 3.4, a.y1 + 3 - y0, LIFT_OUT, s.rotY, shaft);
  for (const dx of [-1.85, 1.85]) {
    const r = P(dx, a.out * LIFT_OUT * 0.1);
    g.box(r.x, y0, r.z, 0.5, a.y1 + 3 - y0, 0.5, s.rotY, rail);
  }
  const f = P(0, a.out * (LIFT_OUT / 2 + 0.15));
  for (const k of [0, 1]) {
    const y = y0 + (a.y1 - y0) * (0.2 + 0.55 * seeded01(s.seed + 620 + k));
    g.box(f.x, y, f.z, 3, 4, 0.4, s.rotY, cab);
  }
}

function ducts(g: GeoBuilder, s: BuildingSpec): void {
  const t = s.tiers[0];
  if (!t) return;
  const metal = plain(PROP.duct, 0.5);
  const side = seeded01(s.seed + 623) < 0.5 ? 1 : -1;
  const n = 2;
  const top = s.tiers[s.tiers.length - 1]?.y1 ?? t.y1;
  for (let i = 0; i < n; i++) {
    const r = 0.35 + 0.2 * seeded01(s.seed + 627 + i);
    const p = toWorldP(t.x, t.z, s.rotY, side * (t.w / 2 - 1.2 - i * 2.6), t.d / 2 + r + 0.1);
    const y1 = (i === 0 ? top : t.y1) + 1.5;
    const c = [
      [-r, -r],
      [-r, r],
      [r, r],
      [r, -r],
    ].map(([u, v]) => toWorldP(p.x, p.z, s.rotY, u as number, v as number));
    for (let k = 0; k < 3; k++) {
      const a = c[k] as { x: number; z: number };
      const e = c[k + 1] as { x: number; z: number };
      g.wall(a.x, a.z, e.x, e.z, t.y0 + 3, y1, 0, metal); // 벽 쪽 면은 뺀다
    }
    g.box(p.x, y1, p.z, r * 2.8, 0.9, r * 2.8, s.rotY, metal); // 꼭대기 배기 갓
  }
}

// 벽을 따라 올라가는 식재 띠. 면 한쪽 모서리에 붙여 간판 자리를 비운다. 무늬는 옥상 텃밭 그림(roofPaint)을 벽에 편다
function greenWall(g: GeoBuilder, s: BuildingSpec): void {
  const side = seeded01(s.seed + 631) < 0.5 ? 1 : -1;
  const back = plain(PROP.greyMetal, 0.7);
  for (const t of boxTiers(s)) {
    const strip = greenStrip(s, t);
    if (!strip) continue;
    const { y0, h, w } = strip;
    for (const out of [1, -1]) {
      const lx = side * out * (t.w / 2 - cut(t) - w / 2 - 0.6);
      const c = toWorldP(t.x, t.z, s.rotY, lx, out * (t.d / 2 + 0.2));
      g.box(c.x, y0, c.z, w, h, 0.4, s.rotY, back);
      const a = toWorldP(t.x, t.z, s.rotY, lx - (out * w) / 2, out * (t.d / 2 + 0.43));
      const b = toWorldP(t.x, t.z, s.rotY, lx + (out * w) / 2, out * (t.d / 2 + 0.43));
      const leaf = style(FACADE.roof, GREEN_BACK, {
        cellW: w,
        cellH: h,
        winW: ROOF.garden * 9,
        winH: w,
        windowY: y0 + h / 2,
        seed: seeded01(s.seed + 633),
      });
      g.wall(a.x, a.z, b.x, b.z, y0, y0 + h, -w / 2, leaf);
    }
  }
}

// 가까이서는 띠 위에 층마다 화분 선반과 덤불을 내민다. 없으면 칠한 줄로 보인다
export function emitKitNear(g: GeoBuilder, raw: BuildingSpec, k: Kit): void {
  if (k.kind !== 'green') return;
  const s = formSpec(raw);
  const side = seeded01(s.seed + 631) < 0.5 ? 1 : -1;
  const tray = plain(PROP.greyMetal, 0.7);
  for (const t of boxTiers(s)) {
    const strip = greenStrip(s, t);
    if (!strip) continue;
    const { y0, h, w } = strip;
    for (const out of [1, -1]) {
      const lx = side * out * (t.w / 2 - cut(t) - w / 2 - 0.6);
      for (
        let y = y0 + 0.4, i = 0;
        y < Math.min(y0 + h - 1.6, s.baseY + NEAR_TOP);
        y += s.floorH * 2, i++
      ) {
        const c = toWorldP(t.x, t.z, s.rotY, lx, out * (t.d / 2 + 0.75));
        g.box(c.x, y, c.z, w, 0.3, 0.7, s.rotY, tray);
        const q = (n: number): number => seeded01(s.seed + 643 + i * 13 + out + n * 97);
        const at = (u: number, v: number) =>
          toWorldP(t.x, t.z, s.rotY, lx + u * w, out * (t.d / 2 + v));
        const leaf = (n: number) =>
          plain(LEAVES[Math.floor(q(n) * LEAVES.length)] ?? GREEN_BACK, 0.95);
        if (y > s.baseY + VINE_TOP) {
          const b = at((q(0) - 0.5) * 0.3, 0.8);
          g.place(UNIT_ICO, b.x, y + 0.75, b.z, w * 0.45, 0.8 + q(6) * 0.6, 0.65, s.rotY, leaf(0));
          continue;
        }
        for (const [n, u] of [-0.3, 0.02, 0.32].entries()) {
          const b = at(u + (q(n) - 0.5) * 0.12, 0.8);
          const r = w * (0.17 + q(n + 3) * 0.09);
          g.place(UNIT_ICO, b.x, y + 0.55, b.z, r, 0.5 + q(n + 6) * 0.8, 0.6, s.rotY, leaf(n));
        }
        // 화분 밖으로 늘어진 덩굴. 거리에서 올려다보면 이것이 먼저 보인다
        for (const [n, u] of [-0.4, -0.12, 0.16, 0.42].entries()) {
          const len = 0.8 + q(n + 9) * 2.2;
          const v = at(u + (q(n + 13) - 0.5) * 0.1, 1.14);
          g.box(v.x, y + 0.35 - len, v.z, w * 0.13, len, 0.12, s.rotY, leaf(n + 4), true);
        }
      }
    }
  }
}

// 두 층마다 해 쪽으로 기운 태양광 차양. 면의 한쪽 절반만 덮는다
function solarShades(g: GeoBuilder, s: BuildingSpec): void {
  const t = s.tiers[0];
  if (!t) return;
  const panel = plain(SOLAR_BLUE, 0.2);
  const side = seeded01(s.seed + 637) < 0.5 ? 1 : -1;
  const w = t.w * 0.46;
  const P = frame(t.x, t.z, s.rotY);
  const u0 = side > 0 ? 0.4 : -w - 0.4;
  for (let y = shadeFrom(s); y < t.y1 - 2; y += s.floorH * 2) {
    const q: V3[] = [
      P(u0, y, t.d / 2),
      P(u0 + w, y, t.d / 2),
      P(u0 + w, y - 0.55, t.d / 2 + 1.3),
      P(u0, y - 0.55, t.d / 2 + 1.3),
    ];
    face(g, q, panel, P(u0, y - 9, t.d / 2));
    face(g, q, panel, P(u0, y + 9, t.d / 2)); // 거리에서는 아랫면이 보인다
  }
}

export function emitKit(g: GeoBuilder, s: BuildingSpec, k: Kit): void {
  const f = formSpec(s);
  if (k.kind === 'exo') exo(g, f);
  else if (k.kind === 'seams') seams(g, f);
  else if (k.kind === 'lift') lift(g, f, k.v);
  else if (k.kind === 'green') greenWall(g, f);
  else if (k.kind === 'solar') solarShades(g, f);
  else ducts(g, f);
}
