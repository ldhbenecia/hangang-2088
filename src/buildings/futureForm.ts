import type { BuildingSpec, Tier } from '../city/types';
import { seeded01 } from './params';
import { toWorldP } from './shapes';

// 2088 타워 형태(ART_DIRECTION 4.6). 원래 tier 부피 안에서만 깎아서 충돌, 피킹, 카메라 판정은 layout 그대로 맞다
type FutureKind = 'stack' | 'void' | 'taper' | 'overhang';

export const FUTURE_MIN_H = 60; // m
const FUTURE_SHARE = 0.7;
const FORM_ARCHETYPES = new Set(['setbackTower', 'officeSlab']);
const MIN_BODY = 45; // m, 첫 tier가 이보다 낮으면 그대로

export function futureKind(spec: BuildingSpec): FutureKind | null {
  if (spec.h < FUTURE_MIN_H || !FORM_ARCHETYPES.has(spec.archetype)) return null;
  const { tags } = spec;
  if (tags.landmark || tags.mediaFace || spec.twin || spec.cantilever || spec.skybridge)
    return null;
  const t0 = spec.tiers[0];
  if (!t0 || t0.y1 - t0.y0 < MIN_BODY || spec.tiers.some((t) => t.shape === 'cylinder')) {
    return null;
  }
  const p = seeded01(spec.seed + 71);
  if (p >= FUTURE_SHARE) return null;
  const k = p / FUTURE_SHARE;
  return k < 0.35 ? 'stack' : k < 0.6 ? 'void' : k < 0.8 ? 'taper' : 'overhang';
}

interface Ctx {
  spec: BuildingSpec;
  t0: Tier;
  r: (n: number) => number;
  snap: (y: number) => number;
}

// 비율 sw, sd와 로컬 중심 이동(ox, oz; t0 크기 비율)로 t0 안쪽 직사각형
function sub(c: Ctx, y0: number, y1: number, sw = 1, sd = 1, ox = 0, oz = 0, chamfer = 0): Tier {
  const { t0, spec } = c;
  const p = toWorldP(t0.x, t0.z, spec.rotY, ox * t0.w, oz * t0.d);
  return {
    x: p.x,
    z: p.z,
    w: t0.w * sw,
    d: t0.d * sd,
    y0,
    y1,
    shape: chamfer > 0.05 ? 'chamfer' : 'box',
    chamfer: chamfer > 0.05 ? chamfer : 0,
  };
}

// 위 tier(셋백)가 꼭대기 모듈 밖으로 나오지 않게 하는 최소 비율
function minScale(spec: BuildingSpec): [number, number] {
  const t0 = spec.tiers[0] as Tier;
  const t1 = spec.tiers[1];
  if (!t1) return [0, 0];
  return [Math.min(1, t1.w / t0.w + 0.04), Math.min(1, t1.d / t0.d + 0.04)];
}

function splits(c: Ctx, from: number, to: number, floors: number): number[] {
  const n = Math.max(1, Math.round((to - from) / (c.spec.floorH * floors)));
  const minGap = c.spec.floorH * 1.5;
  const out = [from];
  for (let i = 1; i < n; i++) {
    const y = c.snap(from + ((to - from) * i) / n);
    if (y - (out[out.length - 1] as number) > minGap && to - y > minGap) out.push(y);
  }
  out.push(to);
  return out;
}

function stack(c: Ctx, podium: number): Tier[] {
  const { t0 } = c;
  const [mw, md] = minScale(c.spec);
  const ys = splits(c, podium, t0.y1, 6 + Math.floor(c.r(1) * 4));
  const out = [sub(c, t0.y0, podium)];
  const sx = c.r(2) < 0.5 ? 1 : -1;
  for (let i = 0; i + 1 < ys.length; i++) {
    const last = i + 2 === ys.length;
    const sw = Math.max(0.66 + 0.28 * c.r(10 + i), last ? mw : 0);
    const sd = Math.max(0.66 + 0.28 * c.r(30 + i), last ? md : 0);
    const alt = i % 2 === 0 ? sx : -sx;
    const ox = last ? 0 : (alt * (1 - sw)) / 2;
    const oz = last ? 0 : ((c.r(50 + i) < 0.5 ? 1 : -1) * (1 - sd)) / 2;
    out.push(sub(c, ys[i] as number, ys[i + 1] as number, sw, sd, ox, oz));
  }
  return out;
}

function voids(c: Ctx, podium: number): Tier[] {
  const { t0, spec } = c;
  const span = t0.y1 - podium;
  const gap = spec.floorH * (2 + Math.floor(c.r(3) * 2));
  const at = [0.45 + 0.2 * c.r(4)];
  if (span > 150) at.push(0.78 + 0.08 * c.r(5));
  const out = [sub(c, t0.y0, podium)];
  const core = 0.3 + 0.12 * c.r(6);
  let y = podium;
  at.forEach((f, i) => {
    const v0 = c.snap(podium + span * f);
    const v1 = Math.min(v0 + gap, t0.y1 - spec.floorH * 3);
    if (v0 - y < spec.floorH * 3 || v1 - v0 < spec.floorH) return;
    const s = i === 0 ? 1 : 0.94;
    out.push(sub(c, y, v0, s, s));
    out.push(sub(c, v0, v1, core, core));
    y = v1;
  });
  const [mw, md] = minScale(spec);
  const top = 0.9 + 0.1 * c.r(7);
  out.push(sub(c, y, t0.y1, Math.max(top, mw), Math.max(top, md)));
  return out;
}

function taper(c: Ctx, podium: number): Tier[] {
  const { t0 } = c;
  const [mw, md] = minScale(c.spec);
  const ys = splits(c, podium, t0.y1, 5 + Math.floor(c.r(8) * 3));
  const lo = 0.5 + 0.12 * c.r(9);
  const out = [sub(c, t0.y0, podium)];
  const n = ys.length - 1;
  for (let i = 0; i < n; i++) {
    const f = n > 1 ? i / (n - 1) : 1;
    const s = 1 - (1 - lo) * Math.pow(f, 1.3);
    const ch = Math.min(t0.w, t0.d) * s * (0.05 + 0.12 * f);
    out.push(
      sub(c, ys[i] as number, ys[i + 1] as number, Math.max(s, mw), Math.max(s, md), 0, 0, ch),
    );
  }
  return out;
}

function overhang(c: Ctx, podium: number): Tier[] {
  const { t0 } = c;
  const neckTop = c.snap(podium + (t0.y1 - podium) * (0.3 + 0.2 * c.r(11)));
  const alongW = t0.w >= t0.d;
  const s = 0.45 + 0.12 * c.r(12);
  const sgn = c.r(13) < 0.5 ? 1 : -1;
  const off = (sgn * (1 - s)) / 2;
  const neck = alongW
    ? sub(c, podium, neckTop, s, 1, off, 0)
    : sub(c, podium, neckTop, 1, s, 0, off);
  return [sub(c, t0.y0, podium), neck, sub(c, neckTop, t0.y1)];
}

export function futureTiers(spec: BuildingSpec): Tier[] | null {
  const kind = futureKind(spec);
  const t0 = spec.tiers[0];
  if (!kind || !t0) return null;
  const windowY = spec.baseY + spec.groundFloorH;
  const snap = (y: number): number =>
    windowY + Math.round((y - windowY) / spec.floorH) * spec.floorH;
  const c: Ctx = { spec, t0, r: (n) => seeded01(spec.seed + 100 + n), snap };
  const podium = snap(windowY + spec.floorH * (1 + Math.floor(c.r(0) * 3)));
  const body =
    kind === 'stack'
      ? stack(c, podium)
      : kind === 'void'
        ? voids(c, podium)
        : kind === 'taper'
          ? taper(c, podium)
          : overhang(c, podium);
  return [...body, ...spec.tiers.slice(1)];
}

export function formSpec(spec: BuildingSpec): BuildingSpec {
  const tiers = futureTiers(spec);
  return tiers ? { ...spec, tiers } : spec;
}
