import { LIFT_SIZE } from './posts';
import { createRng } from '../../core/random';
import type { Detail } from './emit';
import type { FutureWriter, V3 } from './mesh';
import type { PlanBlock, PlanDeck, PlanLink, PlanStation, PlanTube } from './plan';
import { toWorld, type Rect } from './siting';
import { glow, HUE, SKIN, type Hue, type Skin, type SkinType } from './skin';

const HUES: readonly Hue[] = [HUE.cyan, HUE.amber, HUE.amber, HUE.magenta, HUE.white, HUE.violet];
const STEEL = 0x353d40;
const skin = (type: SkinType, hex: number, hue: Hue, seed: number, param = 0): Skin => ({
  type,
  hex,
  hue,
  seed: seed & 255,
  param,
});

// 로컬 상자. 윗면과 밑면의 재질을 따로 준다
function slab(
  m: FutureWriter,
  r: Rect,
  y0: number,
  y1: number,
  side: Skin,
  top: Skin | null,
  under: Skin | null,
): void {
  const c = [
    toWorld(r, -r.w / 2, r.d / 2),
    toWorld(r, r.w / 2, r.d / 2),
    toWorld(r, r.w / 2, -r.d / 2),
    toWorld(r, -r.w / 2, -r.d / 2),
  ].map((p) => [p.x, p.z] as const);
  const at = (i: number, y: number): V3 => {
    const p = c[i % 4] as readonly [number, number];
    return [p[0], y, p[1]];
  };
  for (let i = 0; i < 4; i++) m.quad(at(i, y0), at(i + 1, y0), at(i + 1, y1), at(i, y1), side);
  if (top)
    m.cap(
      [0, 1, 2, 3].map((i) => at(i, y1)),
      top,
    );
  if (under)
    m.cap(
      [0, 1, 2, 3].map((i) => at(i, y0)),
      under,
      true,
    );
}

const part = (r: Rect, u: number, v: number, w: number, d: number): Rect => ({
  ...toWorld(r, u, v),
  w,
  d,
  rot: r.rot,
});

export const deckHue = (b: PlanBlock): Hue => HUES[b.seed % HUES.length] as Hue;

export function emitDeck(m: FutureWriter, d: PlanDeck, block: PlanBlock, detail: Detail): void {
  const rng = createRng(d.seed);
  const hue = deckHue(block);
  const steel = skin(SKIN.panel, STEEL, hue, d.seed);
  const belly = skin(SKIN.under, 0x1c2224, hue, d.seed, 0.75);
  const lawn = skin(SKIN.garden, 0x39444a, hue, d.seed);
  const y = d.y + (d.seed % 7) * 0.05; // 모서리에서 겹치는 조각의 윗면이 깜빡이지 않게 한다
  const at = (u: number, h: number, v: number): V3 => {
    const p = toWorld(d, u, v);
    return [p.x, h, p.z];
  };
  if (detail === 'dist') {
    const c = [
      [-1, 1],
      [1, 1],
      [1, -1],
      [-1, -1],
    ].map(([u = 0, v = 0]) => at((u * d.w) / 2, y, (v * d.d) / 2));
    m.cap(c, lawn);
    if (block.seed % 3 !== 0)
      m.wire(at(-d.w / 2, y - 1, d.d / 2), at(d.w / 2, y - 1, d.d / 2), 1.3, glow(hue, 0.5));
    return;
  }
  slab(m, d, y - 1.3, y, steel, lawn, detail === 'near' ? belly : null);
  slab(m, part(d, 0, 0, d.w * 0.98, d.d * 0.62), y - 4, y - 1.3, belly, null, belly);
  const lit = block.seed % 3 !== 0;
  if (lit)
    m.beam(
      at(-d.w / 2, y - 1.5, d.d / 2 + 0.15),
      at(d.w / 2, y - 1.5, d.d / 2 + 0.15),
      detail === 'near' ? 0.3 : 0.7,
      glow(hue, 0.5),
    );
  if (detail === 'near') {
    const under = createRng(d.seed * 31 + 7);
    const pipe = skin(SKIN.panel, 0x2b3438, hue, 9, 0);
    for (let i = 0, n = under.int(2, 3); i < n; i++) {
      const v = under.range(-0.27, 0.27) * d.d;
      const h = y - 4.3 - under.range(0, 0.5);
      m.beam(at(-d.w / 2, h, v), at(d.w / 2, h, v), under.range(0.25, 0.6), pipe);
    }
    for (const u of [-0.3, 0.3])
      m.beam(at(u * d.w, y - 1.9, -d.d / 2), at(u * d.w, y - 1.9, d.d / 2), 0.4, pipe, 0.9);
    if (under.chance(0.4)) {
      const [u, v] = [under.range(-0.4, 0.4) * d.w, under.range(-0.25, 0.25) * d.d];
      const h = y - 4.4 - under.range(1.5, 4);
      m.beam(at(u, y - 4, v), at(u, h, v), 0.1, pipe);
      m.beam(
        at(u - 1.1, h, v),
        at(u + 1.1, h, v),
        0.3,
        glow(under.chance(0.4) ? hue : HUE.amber, 0.45),
      );
    }
  }
  const out = rng.range(1, 4);
  if (rng.chance(0.42)) {
    const foot = block.low - 2;
    for (const s of [-1, 1])
      m.beam(
        at(s * d.w * 0.12, y - 3, 0),
        at(s * d.w * 0.12, foot, d.d / 2 - out),
        1.6,
        steel,
        1.2,
      );
  }
  if (d.plaza && rng.chance(0.6)) {
    // 수직 농장과 온실. 생육등이 밤에 분홍과 보라로 빛난다
    const h = rng.range(7, 16);
    slab(
      m,
      part(d, rng.range(-3, 3), -d.d * 0.2, d.w * 0.5, d.d * 0.34),
      y,
      y + h,
      skin(SKIN.farm, 0x2a3432, HUE.magenta, d.seed, 0.5),
      lawn,
      null,
    );
  } else if (rng.chance(0.14)) {
    const h = rng.range(4, 9);
    slab(
      m,
      part(d, 0, -d.d * 0.18, d.w * 0.7, d.d * 0.5),
      y,
      y + h,
      skin(rng.chance(0.5) ? SKIN.hive : SKIN.glass, 0x2c3336, hue, d.seed, 0.9),
      lawn,
      null,
    );
  }
  if (detail !== 'near') return;
  const edge = d.d / 2 - 0.15;
  m.beam(at(-d.w / 2, y + 1.15, edge), at(d.w / 2, y + 1.15, edge), 0.12, steel);
  m.beam(at(-d.w / 2, y + 0.6, edge), at(d.w / 2, y + 0.6, edge), 0.06, steel);
  const posts = Math.max(2, Math.round(d.w / 3.6));
  for (let i = 0; i < posts; i++) {
    const u = -d.w / 2 + (d.w * (i + 0.5)) / posts;
    m.beam(at(u, y, edge), at(u, y + 1.15, edge), 0.1, steel);
  }
  for (let i = 0; i < 3; i++) {
    const u = (i - 1) * d.w * 0.3 + rng.range(-1, 1);
    const box = part(d, u, d.d * 0.28, rng.range(2.4, 4.6), 1.5);
    slab(m, box, y, y + 0.7, steel, lawn, null);
    slab(
      m,
      { ...box, w: box.w * 0.86, d: 1.1 },
      y + 0.7,
      y + rng.range(1.3, 2.6),
      { ...lawn, hex: 0x1d3a22 },
      lawn,
      null,
    );
  }
  m.beam(at(d.w * 0.36, y, 0), at(d.w * 0.36, y + 4.2, 0), 0.14, steel);
  m.beam(at(d.w * 0.36, y + 4.2, -0.9), at(d.w * 0.36, y + 4.2, 0.9), 0.2, glow(HUE.white, 0.5));
}

export function emitDeckLink(m: FutureWriter, l: PlanLink, detail: Detail): void {
  const hue = HUES[l.seed % HUES.length] as Hue;
  const steel = skin(SKIN.panel, STEEL, hue, l.seed);
  const belly = skin(SKIN.under, 0x1c2224, hue, l.seed, 0.9);
  const down = (p: V3, h: number): V3 => [p[0], p[1] + h, p[2]];
  const len = Math.hypot(l.b[0] - l.a[0], l.b[2] - l.a[2]) || 1;
  const n = [(l.b[2] - l.a[2]) / len, -(l.b[0] - l.a[0]) / len] as const;
  const off = (p: V3, s: number, h: number): V3 => [p[0] + n[0] * s, p[1] + h, p[2] + n[1] * s];
  if (detail === 'dist') return m.wire(l.a, l.b, 1.6, glow(hue, 0.5));
  m.beam(down(l.a, -0.5), down(l.b, -0.5), l.w, belly, 0.8);
  for (const s of [-1, 1]) {
    const e = (s * l.w) / 2;
    m.beam(off(l.a, e, -0.9), off(l.b, e, -0.9), detail === 'near' ? 0.25 : 0.6, glow(hue, 0.5));
    m.beam(off(l.a, e, 0.6), off(l.b, e, 0.6), 0.12, steel, 1.1);
  }
  if (detail !== 'near') return;
  const hoops = Math.max(2, Math.round(len / 7));
  for (let i = 0; i <= hoops; i++) {
    const t = i / hoops;
    const p: V3 = [
      l.a[0] + (l.b[0] - l.a[0]) * t,
      l.a[1] + (l.b[1] - l.a[1]) * t,
      l.a[2] + (l.b[2] - l.a[2]) * t,
    ];
    for (const s of [-1, 1])
      m.beam(off(p, (s * l.w) / 2, 0), off(p, s * l.w * 0.36, 3.6), 0.2, steel);
    m.beam(off(p, -l.w * 0.36, 3.6), off(p, l.w * 0.36, 3.6), 0.2, steel);
  }
}

export interface TubeRun {
  tube: PlanTube;
  from: number; // 점 번호
  to: number;
  at: number; // m, 선의 처음부터 from까지
}

const SIDES = 10;
const RADIUS = 4.4; // m

export function emitTube(m: FutureWriter, run: TubeRun, detail: Detail): void {
  const { tube, from, to } = run;
  const p = (i: number): V3 => {
    const k = Math.max(0, Math.min(tube.pts.length / 3 - 1, i)) * 3;
    return [tube.pts[k] as number, tube.pts[k + 1] as number, tube.pts[k + 2] as number];
  };
  // 옆 방향은 앞뒤 점으로 구해 칸이 갈리는 곳에서도 이어진다
  const side = (i: number): readonly [number, number] => {
    const [a, b] = [p(i - 1), p(i + 1)];
    const len = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1;
    return [-(b[2] - a[2]) / len, (b[0] - a[0]) / len];
  };
  const shell = skin(SKIN.tube, 0x20282c, tube.hue, (tube.name.charCodeAt(0) * 37) & 127, 0.8);
  const steel = skin(SKIN.panel, STEEL, tube.hue, 9);
  const n = { near: SIDES, far: 6, dist: 3 }[detail];
  const last = tube.pts.length / 3 - 1;
  let at = run.at;
  let prev: number[] = [];
  for (let i = from; i <= to; i++) {
    const c = p(i);
    const [sx, sz] = side(i);
    if (i > from) at += Math.hypot(c[0] - p(i - 1)[0], c[2] - p(i - 1)[2]);
    const ids: number[] = [];
    const ring: V3[] = [];
    for (let k = 0; k <= n; k++) {
      const t = (k / n) * Math.PI * 2;
      const [e, h] = [Math.sin(t), Math.cos(t)];
      const q: V3 = [c[0] + sx * e * RADIUS, c[1] + h * RADIUS * 0.82, c[2] + sz * e * RADIUS];
      ids.push(m.vertex(q, [sx * e, h, sz * e], at, (k / n) * 20, shell));
      if (k < n) ring.push(q);
    }
    for (let k = 0; k < n && prev.length > 0; k++) {
      const [a, b, q, r] = [prev[k], prev[k + 1], ids[k + 1], ids[k]] as [
        number,
        number,
        number,
        number,
      ];
      m.tri(a, b, q);
      m.tri(a, q, r);
    }
    prev = ids;
    if (i === 0 || i === last) {
      const out = i === 0 ? -1 : 1; // 관의 안쪽 면은 그리지 않아서, 막지 않으면 반쪽 관으로 보인다
      const lid = ring.map((q) => m.vertex(q, [sz * out, 0, -sx * out], q[0], q[1], steel));
      for (let k = 1; k + 1 < n; k++) {
        const [a, b] = [lid[k] as number, lid[k + 1] as number];
        m.tri(lid[0] as number, out > 0 ? a : b, out > 0 ? b : a);
      }
    }
    if (detail === 'dist') continue;
    if (i > from) {
      const o = p(i - 1);
      m.beam([o[0], o[1] - 4.1, o[2]], [c[0], c[1] - 4.1, c[2]], 2.6, steel, 1.6);
      m.beam(
        [o[0], o[1] - 5, o[2]],
        [c[0], c[1] - 5, c[2]],
        detail === 'near' ? 0.4 : 0.9,
        glow(tube.hue, 0.5),
      );
    }
  }
  if (detail === 'dist') return;
  for (let k = 0; k + 2 < tube.posts.length; k += 3) {
    const [t, x, z] = tube.posts.slice(k, k + 3) as [number, number, number];
    if (t < from || (t >= to && !(to === last && t === last))) continue;
    const i = Math.min(last - 1, Math.floor(t));
    const [a, b] = [p(i), p(i + 1)];
    const c = a.map((v, j) => v + ((b[j] as number) - v) * (t - i)) as [number, number, number];
    const knee: V3 = [x, c[1] - 14, z];
    m.beam([x, c[1] - tube.lift - 10, z], knee, 1.8, steel, 1.8);
    m.beam(knee, [c[0], c[1] - 4.6, c[2]], 1.5, steel, 1.8);
  }
}

export function emitStation(m: FutureWriter, s: PlanStation, detail: Detail): void {
  const r: Rect = { x: s.x, z: s.z, w: 104, d: 30, rot: s.rot };
  const { hue } = s;
  const steel = skin(SKIN.ceramic, 0x7a807f, hue, 40);
  const glass = skin(SKIN.glass, 0x1a2226, hue, 77, 1);
  const belly = skin(SKIN.under, 0x20272a, hue, 91, 1);
  const lawn = skin(SKIN.garden, 0x39444a, hue, 12);
  const floor = s.y - 4.4;
  const at = (u: number, h: number, v: number): V3 => {
    const p = toWorld(r, u, v);
    return [p.x, h, p.z];
  };
  for (const v of [-1, 1]) {
    const deck = part(r, 0, v * 9.6, r.w, 9.6);
    slab(m, deck, floor - 1.6, floor, steel, lawn, belly);
    m.beam(at(-52, floor - 0.8, v * 14.6), at(52, floor - 0.8, v * 14.6), 0.6, glow(hue, 0.6));
    slab(m, part(r, v * 22, v * 11.6, 26, 3.4), floor, floor + 5, glass, steel, null);
  }
  // 땅까지 내려가는 승강기와 승강장에서 건너가는 길
  for (const [u, v] of s.lifts) {
    const shaft = part(r, u, v, LIFT_SIZE, LIFT_SIZE);
    slab(
      m,
      shaft,
      s.y - s.lift - 10,
      floor + 9,
      skin(SKIN.lift, 0x1c2428, hue, 60, 1),
      steel,
      null,
    );
    const e = Math.sign(v);
    if (Math.abs(v) > 17)
      m.beam(at(u, floor - 0.6, e * 14), at(u, floor - 0.6, v), 3.4, steel, 0.8);
  }
  const ribs = { near: 14, far: 7, dist: 3 }[detail];
  const bar = (a: V3, b: V3, size: number, s: Skin): void =>
    detail === 'dist' ? m.wire(a, b, size * 1.6, s) : m.beam(a, b, size, s);
  const bend = detail === 'dist' ? 3 : 6;
  const arch = (u: number, k: number, n: number): V3 => {
    const t = Math.PI * (0.06 + (0.88 * k) / n);
    const swell = 1 + 0.16 * Math.cos((u / 52) * Math.PI * 0.5);
    return at(u, floor + Math.sin(t) * 13 * swell, Math.cos(t) * 16.5);
  };
  for (let i = 0; i <= ribs; i++) {
    const u = -52 + (104 * i) / ribs;
    for (let k = 0; k < bend; k++) bar(arch(u, k, bend), arch(u, k + 1, bend), 0.9, steel);
    if (i === 0 || i === ribs)
      for (let k = 0; k < bend; k++)
        bar(arch(u * 1.012, k, bend), arch(u * 1.012, k + 1, bend), 0.5, glow(hue, 0.75));
  }
  if (detail === 'dist') return;
  for (const k of [2, 3, 4]) m.beam(arch(-52, k, 6), arch(52, k, 6), 0.5, steel);
}
