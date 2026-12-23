import { MATERIAL, NEON } from '../core/palette';
import type { Side, Tier } from '../city/types';
import { UNIT_SPIRE, type GeoBuilder, type V3 } from './builder';
import { braceLevels, columnOffsets, finOffsets, seeded01, scaleHex } from './params';
import { glow, offsetOutline, plain, rectOutline, toWorldP, walls } from './shapes';
import { type Bld } from './bld';
import { shell } from './facade';

export function spire(g: GeoBuilder, b: Bld): void {
  const { spec } = b;
  const top = spec.tiers[spec.tiers.length - 1];
  if (!top) return;
  const r = Math.min(top.w, top.d) * 0.14;
  g.place(
    UNIT_SPIRE,
    top.x,
    top.y1,
    top.z,
    r,
    spec.spireH,
    r,
    spec.rotY,
    plain(scaleHex(b.wall, 1.2), 0.4),
  );
  g.box(
    top.x,
    top.y1 + spec.spireH - 1.2,
    top.z,
    0.9,
    1.2,
    0.9,
    spec.rotY,
    glow(NEON.neonRed.hex, 2.5),
  );
}

export function bracing(g: GeoBuilder, b: Bld, lv: 0 | 1): void {
  const { spec } = b;
  const steel = plain(MATERIAL.bracing, 0.45);
  const lit =
    seeded01(spec.seed + 3) < 0.3
      ? glow(seeded01(spec.seed + 5) < 0.5 ? NEON.neonCyan.hex : NEON.neonOrange.hex, 3)
      : null;
  const size = 0.8;
  for (const t of spec.tiers) {
    const off = 0.8 + size / 2;
    const ys = braceLevels(t.y0 + spec.groundFloorH, t.y1);
    for (const side of ['pz', 'px', 'nz', 'nx'] as Side[]) {
      const alongX = side === 'pz' || side === 'nz';
      const half = alongX ? t.d / 2 : t.w / 2;
      const width = alongX ? t.w : t.d;
      const sgn = side === 'pz' || side === 'px' ? 1 : -1;
      const pt = (along: number, y: number): V3 => {
        const p = alongX
          ? toWorldP(t.x, t.z, spec.rotY, along, sgn * (half + off))
          : toWorldP(t.x, t.z, spec.rotY, sgn * (half + off), along);
        return [p.x, y, p.z];
      };
      const nrm = toWorldP(0, 0, spec.rotY, alongX ? 0 : sgn, alongX ? sgn : 0);
      const n3: V3 = [nrm.x, 0, nrm.z];
      const cols = columnOffsets(width + 2 * off, 24);
      for (const c of cols) g.beam(pt(c, t.y0), pt(c, t.y1), size, size, n3, steel);
      for (const y of ys)
        g.beam(pt(cols[0] ?? 0, y), pt(cols[cols.length - 1] ?? 0, y), size, size * 0.8, n3, steel);
      for (let k = 0; k < ys.length - 1; k++) {
        const ya = ys[k] ?? 0;
        const yb = ys[k + 1] ?? 0;
        for (let c = 0; c < cols.length - 1; c++) {
          const ca = cols[c] ?? 0;
          const cb = cols[c + 1] ?? 0;
          g.beam(pt(ca, ya), pt(cb, yb), size * 0.8, size * 0.8, n3, steel);
          g.beam(pt(cb, ya), pt(ca, yb), size * 0.8, size * 0.8, n3, steel);
          if (lit && lv === 0) {
            const o = 0.5;
            const pa = pt(ca, ya);
            const pb = pt(cb, yb);
            g.beam(
              [pa[0] + n3[0] * o, pa[1], pa[2] + n3[2] * o],
              [pb[0] + n3[0] * o, pb[1], pb[2] + n3[2] * o],
              0.18,
              0.18,
              n3,
              lit,
            );
          }
        }
      }
      if (lit && lv === 1) {
        for (const c of [cols[0] ?? 0, cols[cols.length - 1] ?? 0]) {
          const p = pt(c, 0);
          g.beam(
            [p[0] + n3[0] * 0.5, t.y0 + spec.groundFloorH, p[2] + n3[2] * 0.5],
            [p[0] + n3[0] * 0.5, t.y1, p[2] + n3[2] * 0.5],
            0.25,
            0.25,
            n3,
            lit,
          );
        }
      }
    }
  }
}

export function cantilever(g: GeoBuilder, b: Bld): void {
  const { spec } = b;
  const c = spec.cantilever;
  const body = spec.tiers[1];
  if (!c || !body) return;
  const alongX = c.side === 'pz' || c.side === 'nz';
  const half = alongX ? body.d / 2 : body.w / 2;
  const sgn = c.side === 'pz' || c.side === 'px' ? 1 : -1;
  const depth = c.out + 2;
  const centerOff = sgn * (half - 2 + depth / 2);
  const ctr = alongX
    ? toWorldP(body.x, body.z, spec.rotY, 0, centerOff)
    : toWorldP(body.x, body.z, spec.rotY, centerOff, 0);
  const w = alongX ? c.width : depth;
  const d = alongX ? depth : c.width;
  const o = rectOutline(ctr.x, ctr.z, w, d, spec.rotY);
  const t: Tier = { x: ctr.x, z: ctr.z, w, d, y0: c.y0, y1: c.y1, shape: 'box', chamfer: 0 };
  shell(g, b, t, o, 1);
  g.cap(offsetOutline(o, -0.3).pts, c.y0 - 0.02, glow(NEON.windowWarm.hex, 1.5), true);
}

export function skybridge(g: GeoBuilder, b: Bld): void {
  const { spec } = b;
  const sb = spec.skybridge;
  const a = spec.tiers[0];
  const c = spec.twin?.[0];
  if (!sb || !a || !c) return;
  const lenX = Math.max(0, Math.hypot(c.x - a.x, c.z - a.z) - a.w / 2 - c.w / 2) + 1;
  const mid = { x: (a.x + c.x) / 2, z: (a.z + c.z) / 2 };
  const o = rectOutline(mid.x, mid.z, lenX, sb.width, spec.rotY);
  walls(g, o, sb.y0, sb.y1, () => glow(NEON.neonCyan.hex, 1.4));
  g.cap(o.pts, sb.y1, plain(b.roof));
  g.cap(o.pts, sb.y0, plain(b.roof), true);
}

export function fins(g: GeoBuilder, b: Bld): void {
  const { spec } = b;
  const t = spec.tiers[0];
  if (!t || t.shape === 'chamfer') return;
  const spacing = 1.5 + seeded01(spec.seed + 11) * 1.5;
  const depth = 0.5 + seeded01(spec.seed + 13) * 0.5;
  const finStyle = plain(scaleHex(b.wall, 1.25), 0.6);
  const longX = t.w >= t.d;
  for (const sgn of [1, -1]) {
    const width = longX ? t.w : t.d;
    for (const off of finOffsets(width, spacing)) {
      const lx = longX ? off : sgn * (t.w / 2 + depth / 2);
      const lz = longX ? sgn * (t.d / 2 + depth / 2) : off;
      const p = toWorldP(t.x, t.z, spec.rotY, lx, lz);
      g.box(
        p.x,
        b.windowY,
        p.z,
        longX ? 0.3 : depth,
        t.y1 - b.windowY,
        longX ? depth : 0.3,
        spec.rotY,
        finStyle,
      );
    }
  }
}
