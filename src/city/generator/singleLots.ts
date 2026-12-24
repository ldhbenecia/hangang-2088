import type { Rng } from '../../core/random';
import { TEHERAN, zoneAt, zoneById, zoneSide } from '../districts';
import { LANDMARK_DEFS } from '../landmarks';
import { onBridge } from '../highways';
import { clamp, obbCorners, obbOverlap, toLocal, type Obb } from '../math';
import {
  TALL_GROUND,
  TALL_H,
  bankPoint,
  RIVER,
  riverFrame,
  riverSignedDistance,
  terrainHeight,
} from '../river';
import { PALACE_BUILDINGS, palaceCenter } from '../palace';
import { plazaWallLots } from '../plaza';
import type { Bridge, DistrictZone, LandmarkId, Vec2 } from '../types';
import { type MegaPlan, MAX_SLENDER, crowdsLandmark, TOWER_GAP } from './megaPlan';
import { LotBook } from './lotBook';
import { onRange, riverSweep } from './ground';

export const MEDIA_SLABS = 8;

const MEDIA_MIN_FACE = 40;

const SLAB_DEPTH = 14;

const SLAB_GAP = 16;

const ROW_PITCH = 72;

export function placeLandmarks(book: LotBook, sites: ReadonlyMap<LandmarkId, Obb>): void {
  for (const def of LANDMARK_DEFS) {
    const obb = sites.get(def.id);
    if (!def.fallback || !obb) continue;
    const zone = zoneAt(obb.x, obb.z);
    if (!book.accept(obb, zone, obb))
      throw new Error(`landmark ${def.id}: site rejected by the lot pass`);
    book.addSingle(zone, obb, { landmark: def }, { w: def.w, d: def.d, rotY: def.rotY });
  }
}

export function plazaWalls(book: LotBook): void {
  for (const { obb, name } of plazaWallLots()) {
    const zone = zoneAt(obb.x, obb.z);
    if (book.accept(obb, zone)) book.addSingle(zone, obb, { plazaWall: name });
  }
}

export function towerField(book: LotBook, zone: DistrictZone, plan: MegaPlan, rng: Rng): void {
  let x0 = Infinity;
  let x1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  for (const p of zone.polygon) {
    x0 = Math.min(x0, p.x);
    x1 = Math.max(x1, p.x);
    z0 = Math.min(z0, p.z);
    z1 = Math.max(z1, p.z);
  }
  const sites: (Vec2 & { r: number })[] = [];
  for (let x = x0; x <= x1; x += 10) {
    for (let z = z0; z <= z1; z += 10) {
      if (zoneAt(x, z).id !== zone.id) continue;
      sites.push({ x, z, r: Math.hypot(x - plan.peak.x, z - plan.peak.z) + rng.range(0, 6) });
    }
  }
  sites.sort((a, b) => a.r - b.r);
  const placed: Obb[] = [];
  // 놓인 타워 아래 자리, 같거나 작은 발자국에서 이미 실패한 자리는 다시 시험하지 않는다
  const dead = new Uint8Array(sites.length);
  const failW = new Float64Array(sites.length).fill(Infinity);
  const failD = new Float64Array(sites.length).fill(Infinity);
  let apex: Obb | undefined; // 놓인 랜드마크(tier 0). 못 놓이면 주변을 비우지 않는다
  plan.tiers.forEach((tier, t) => {
    const hs = Array.from({ length: tier.count }, () => rng.range(tier.h[0], tier.h[1])).sort(
      (a, b) => b - a,
    );
    for (const h of hs) {
      // 초안이 필지를 4 % 줄이고 깊이가 15 %까지 짧아질 수 있어 그만큼 크게 잡는다
      const side = Math.max(rng.range(tier.size[0], tier.size[1]), h / (MAX_SLENDER * 0.8));
      const depth = side * (t === 0 ? rng.range(0.95, 1) : rng.range(0.85, 1));
      for (let si = 0; si < sites.length; si++) {
        if (dead[si]) continue;
        if (side / 2 >= (failW[si] as number) && depth / 2 >= (failD[si] as number)) continue;
        const site = sites[si] as Vec2;
        const o: Obb = {
          x: site.x,
          z: site.z,
          hw: side / 2,
          hd: depth / 2,
          rotY: zone.gridAngle,
        };
        if (placed.some((q) => obbOverlap(q, o, TOWER_GAP))) continue;
        if (t > 0 && apex && crowdsLandmark(plan, apex, o.x, o.z, h)) continue;
        if (
          h > TALL_H &&
          onRange(o.x, o.z, Math.hypot(o.hw, o.hd)) &&
          obbCorners(o).some((c) => terrainHeight(c.x, c.z) > TALL_GROUND)
        )
          continue;
        if (!book.accept(o, zone)) {
          failW[si] = o.hw;
          failD[si] = o.hd;
          continue;
        }
        placed.push(o);
        if (t === 0) apex ??= o;
        sites.forEach((q, qi) => {
          const l = toLocal(q.x - o.x, q.z - o.z, o.rotY);
          if (Math.abs(l.x) < o.hw && Math.abs(l.z) < o.hd) dead[qi] = 1;
        });
        book.addSingle(zone, o, { tower: { h, tier: t } });
        break;
      }
    }
  });
}

export function bankRows(
  book: LotBook,
  zone: DistrictZone,
  bank: { x0: number; x1: number; o0: number; o1: number },
  rng: Rng,
): void {
  const side = zoneSide(zone.id) === 'north' ? -1 : 1;
  const first = Math.max(bank.o0, RIVER.bandWidth) + 4 + SLAB_DEPTH / 2;
  let run = 0;
  let seq: number;
  for (let o = first; o + SLAB_DEPTH / 2 <= bank.o1; o += ROW_PITCH) {
    run++;
    seq = 0;
    const mid = (bank.x0 + bank.x1) / 2;
    let seed: Vec2 | null = null;
    for (let x = bank.x0; x <= bank.x1; x += 10) {
      const p = bankPoint(x, side, o);
      if (p.x < bank.x0 || p.x > bank.x1) continue;
      if (!seed || Math.abs(p.x - mid) < Math.abs(seed.x - mid)) seed = p;
    }
    if (!seed) continue;
    const row = bankContour(seed, o, bank.x0, bank.x1);
    let s0 = rng.range(0, SLAB_GAP);
    const arc = [0];
    for (let i = 1; i < row.length; i++) {
      const a = row[i - 1] as Vec2;
      const b = row[i] as Vec2;
      arc.push((arc[i - 1] as number) + Math.hypot(b.x - a.x, b.z - a.z));
    }
    const at = (sx: number): Vec2 => {
      let i = 1;
      while (i < row.length - 1 && (arc[i] as number) < sx) i++;
      const a = row[i - 1] as Vec2;
      const b = row[i] as Vec2;
      const t = clamp(
        (sx - (arc[i - 1] as number)) / ((arc[i] as number) - (arc[i - 1] as number) || 1),
        0,
        1,
      );
      return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
    };
    const total = arc[arc.length - 1] as number;
    while (s0 < total) {
      const want = rng.range(45, 70);
      if (s0 + want > total) break;
      const a = at(s0);
      const b = at(s0 + want);
      s0 += want + SLAB_GAP;
      const c = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      const rotY = Math.atan2(-(b.z - a.z), b.x - a.x);
      const obb: Obb = { x: c.x, z: c.z, hw: len / 2, hd: SLAB_DEPTH / 2, rotY };
      if (!book.accept(obb, zone)) {
        run++;
        continue;
      }
      book.addSingle(zone, obb, { rowGap: ROW_PITCH - SLAB_DEPTH, aptRun: run, aptSeq: seq++ });
    }
  }
}

export function palaceHalls(book: LotBook, zone: DistrictZone): void {
  for (const b of PALACE_BUILDINGS) {
    const c = palaceCenter(b);
    const obb: Obb = { x: c.x, z: c.z, hw: b.w / 2, hd: b.d / 2, rotY: 0 };
    if (!book.accept(obb, zone)) continue;
    book.addSingle(
      zone,
      obb,
      { tower: { h: b.h, tier: 0 }, palace: b },
      { w: b.w, d: b.d, rotY: 0 },
    );
  }
}

export function mediaRow(book: LotBook, zone: DistrictZone, rng: Rng): void {
  const [ta, tb] = TEHERAN;
  const len = Math.hypot(tb.x - ta.x, tb.z - ta.z);
  const ux = (tb.x - ta.x) / len;
  const uz = (tb.z - ta.z) / len;
  const rotY = Math.atan2(-uz, ux);
  const depth = 24;
  const off = 25 + 6 + depth / 2; // 도로 반폭 + 인도 + 슬래브 반깊이
  let prefer = 1;
  let placed = 0;
  const lastEnd = { [-1]: -Infinity, [1]: -Infinity } as Record<number, number>;
  for (let s0 = 30; s0 < len - 30 && placed < MEDIA_SLABS; s0 += 8) {
    const w = rng.range(MEDIA_MIN_FACE + 2, 56);
    let obb: Obb | null = null;
    let side = prefer;
    for (const sd of [prefer, -prefer]) {
      if (s0 - w / 2 < (lastEnd[sd] as number) + 12) continue;
      const c = { x: ta.x + ux * s0 - uz * off * sd, z: ta.z + uz * s0 + ux * off * sd };
      const o: Obb = { x: c.x, z: c.z, hw: w / 2, hd: depth / 2, rotY };
      if (book.accept(o, zone)) {
        obb = o;
        side = sd;
        break;
      }
    }
    if (!obb) continue;
    book.addSingle(zone, obb, { media: true }, { w, d: depth, rotY });
    placed++;
    lastEnd[side] = s0 + w / 2;
    prefer = -side;
  }
}

export function riversidePavilions(book: LotBook, bridges: readonly Bridge[], rng: Rng): void {
  const riverside = zoneById('riverside');
  for (const side of [-1, 1] as const) {
    for (const x of riverSweep(50, 90)) {
      if (!rng.chance(0.55)) continue;
      const f = riverFrame(x);
      const p = bankPoint(x, side, 9.5);
      if (onBridge(bridges, p, 30)) continue;
      const rotY = Math.atan2(-f.along.z, f.along.x);
      const obb: Obb = { x: p.x, z: p.z, hw: rng.range(3, 6), hd: rng.range(2, 3.5), rotY };
      if (!book.accept(obb, riverside)) continue;
      book.addSingle(riverside, obb, {});
    }
  }
}

// 강까지 거리가 o인 등고선을 4 m 간격으로 따라간다(굽이 안쪽에서 법선 오프셋이 몰리지 않게)
function bankContour(seed: Vec2, o: number, x0: number, x1: number): Vec2[] {
  const f = (x: number, z: number): number => riverSignedDistance(x, z);
  const trace = (east: boolean): Vec2[] => {
    const out: Vec2[] = [];
    let p = seed;
    let dir: Vec2 | null = null;
    for (let k = 0; k < 1500; k++) {
      const gx = (f(p.x + 1, p.z) - f(p.x - 1, p.z)) / 2;
      const gz = (f(p.x, p.z + 1) - f(p.x, p.z - 1)) / 2;
      const gl = Math.hypot(gx, gz) || 1;
      let t = { x: -gz / gl, z: gx / gl };
      const flip = dir ? t.x * dir.x + t.z * dir.z < 0 : east ? t.x < 0 : t.x > 0;
      if (flip) t = { x: -t.x, z: -t.z };
      dir = t;
      const q = { x: p.x + t.x * 4, z: p.z + t.z * 4 };
      const err = o - f(q.x, q.z);
      p = { x: q.x + (gx / gl) * err, z: q.z + (gz / gl) * err };
      if (p.x < x0 || p.x > x1) break;
      out.push(p);
    }
    return out;
  };
  return [...trace(false).reverse(), seed, ...trace(true)];
}
