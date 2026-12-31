import { createRng, type Rng } from '../../core/random';
import type { PlanTower } from './plan';
import { section, type Beam, type Section, type Shape, type Volume } from './shape';
import { glow, HUE, NIGHT_ONLY, SKIN, type Hue, type Skin, type SkinType } from './skin';

export const FORMS = [
  'stack',
  'portal',
  'twist',
  'pods',
  'blades',
  'lattice',
  'terrace',
  'bundle',
  'farm',
  'cooling',
  'port',
  'cage',
  'garden',
] as const;
export type Form = (typeof FORMS)[number];

const HUES: readonly Hue[] = [
  ...[HUE.cyan, HUE.cyan, HUE.cyan, HUE.amber, HUE.amber, HUE.white, HUE.white],
  ...[HUE.magenta, HUE.teal, HUE.red, HUE.violet],
];
const LIFT = 26; // m, 땅에서 몸통까지. 덱(30 m쯤)이 그 위를 지난다
const DARK = [0x12171a, 0x1a2125, 0x161c20];
// 낮에는 검은 유리와 어두운 금속이 바탕이다. 밝은 판이 번갈아 나오면 바둑판이 된다
const METAL = [0x2b3438, 0x353e42, 0x232c31, 0x3d3a36];
const PALE = [0x74736c, 0x656b6a, 0x7d786e];
const RUST = [0x402a24, 0x352f2c, 0x2f3a36];

interface Kit {
  rng: Rng;
  h: number;
  w: number;
  d: number;
  hue: Hue;
  body: Skin;
  frame: Skin; // 기둥, 외골격, 안테나. 창이 없다
  second: Skin;
  glass: Skin;
  under: Skin;
  pipe: Skin;
  pads: { u: number; v: number; y: number; r: number }[];
  shape: Shape;
  seams: 'none' | 'one' | 'all'; // 모든 타워가 윤곽선을 두르면 도시가 도면처럼 보인다
}

export function formOf(t: PlanTower): Form {
  const r = createRng(t.seed ^ 0x51f0).next();
  const slim = t.height / Math.min(t.w, t.d);
  const pick = (list: readonly Form[]): Form => list[Math.floor(r * list.length)] ?? 'stack';
  if (t.height > 340)
    return pick(['portal', 'twist', 'blades', 'bundle', 'lattice', 'pods', 'garden', 'port']);
  if (slim > 9) return pick(['twist', 'pods', 'blades', 'stack', 'port', 'farm']);
  if (t.height < 130)
    return pick(['terrace', 'stack', 'lattice', 'pods', 'cooling', 'cage', 'farm']);
  return pick(FORMS);
}

export function towerShape(t: PlanTower): Shape {
  const rng = createRng(t.seed);
  const s = (type: SkinType, hexes: readonly number[], param = 0.5): Skin => ({
    type,
    hex: rng.pick(hexes),
    seed: rng.int(0, 255),
    hue,
    param,
  });
  const hue = rng.pick(HUES);
  const pale = rng.chance(0.14);
  const body = pale ? s(SKIN.ceramic, PALE) : s(SKIN.panel, rng.chance(0.25) ? RUST : METAL);
  const k: Kit = {
    rng,
    h: t.height,
    w: t.w,
    d: t.d,
    hue,
    body,
    frame: { ...body, param: 0 },
    second: rng.chance(0.5) ? s(SKIN.hive, METAL) : s(SKIN.glass, DARK),
    glass: s(SKIN.glass, DARK, 0.4 + 0.5 * rng.next()),
    under: s(SKIN.under, [0x20272a]),
    pipe: { type: SKIN.panel, hex: 0x2b3438, seed: 9, hue, param: 0 },
    pads: [],
    shape: { volumes: [], beams: [] },
    seams: 'none',
  };
  const p = rng.next();
  k.seams = p < 0.46 ? 'none' : p < 0.82 ? 'one' : 'all';
  foot(k);
  BUILD[formOf(t)](k);
  undercroft(k);
  summit(k, t);
  return k.shape;
}

const add = (k: Kit, secs: Section[], skin: Skin, o: Partial<Volume> = {}): Volume => {
  const v: Volume = { secs, skin, round: 3, solid: true, under: k.under, ...o };
  if (v.seams && k.seams === 'none') delete v.seams;
  else if (v.seams && k.seams === 'one') v.seams = { ...v.seams, every: (v.round + 1) * 4 };
  k.shape.volumes.push(v);
  return v;
};

const CORNERS = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
] as const;

const box = (y0: number, y1: number, w: number, d: number, o: Partial<Section> = {}): Section[] => [
  section(y0, w, d, o),
  section(y1, w, d, o),
];

// 땅에 닿는 다리와 코어. 몸통은 그 위에 떠 있어 옛 거리에서 올려다보면 밑면이 보인다
function foot(k: Kit): void {
  const { rng, w, d } = k;
  add(k, box(-3, LIFT + 1, w * 0.34, d * 0.42, { r: 3 }), {
    ...k.glass,
    type: SKIN.lift,
  });
  const lean = rng.range(0.6, 0.86);
  for (const [su, sv] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ] as const) {
    const top: Beam['a'] = [su * w * 0.5 * lean * 0.72, LIFT + 0.5, sv * d * 0.5 * lean * 0.72];
    const at: Beam['a'] = [su * (w / 2 - 2), -3, sv * (d / 2 - 2)];
    k.shape.beams.push({ a: at, b: top, size: 3.2, depth: 2.2, skin: k.frame });
    k.shape.beams.push({
      a: [at[0] + su * 1.7, 0, at[2] + sv * 1.2],
      b: [top[0] + su * 1.7, top[1] - 1, top[2] + sv * 1.2],
      size: 0.28,
      skin: glow(k.hue, 0.45),
      near: true,
    });
  }
}

// 눈높이에서 올려다보는 밑동: 배관, 가새, 받침, 매달린 등과 전선
function undercroft(k: Kit): void {
  const rng = createRng(k.body.seed * 7919 + k.glass.seed);
  const { w, d } = k;
  const put = (a: Beam['a'], b: Beam['b'], size: number, skin: Skin, depth = size): void => {
    k.shape.beams.push({ a, b, size, depth, skin, near: true });
  };
  const [cu, cv] = [w * 0.17, d * 0.21];
  for (const s of [-1, 1]) {
    for (let i = 0, n = rng.int(2, 4); i < n; i++) {
      const u = rng.range(-0.8, 0.8) * cu;
      const v = s * (cv + 0.7);
      const size = rng.range(0.35, 0.9);
      put([u, -1, v], [u, LIFT, v], size, k.pipe);
      const y = rng.range(6, 18);
      put([u, y, v], [u, y + 0.9, v], size * 1.7, k.pipe);
    }
    // 입구의 차양과 그 밑의 등
    put([-cu * 0.7, 5, s * (cv + 2.2)], [cu * 0.7, 5, s * (cv + 2.2)], 4.4, k.pipe, 0.5);
    put([-cu * 0.6, 4.6, s * (cv + 3)], [cu * 0.6, 4.6, s * (cv + 3)], 0.25, glow(k.hue, 0.5));
  }
  const y = LIFT - 1.6;
  const [eu, ev] = [w * 0.36, d * 0.36];
  for (const t of [-0.9, -0.3, 0.3, 0.9]) {
    put([-eu, y, ev * t], [eu, y, ev * t], 0.7, k.pipe, 1.2);
    put([eu * t, y - 0.8, -ev], [eu * t, y - 0.8, ev], 0.45, k.pipe);
  }
  for (let i = 0, n = rng.int(5, 9); i < n; i++) {
    const [u, v] = [rng.range(-1, 1) * eu, rng.range(-1, 1) * ev];
    if (Math.abs(u) < cu + 1 && Math.abs(v) < cv + 1) continue;
    const drop = rng.range(2, 9);
    put([u, y, v], [u, y - drop, v], 0.12, k.pipe);
    if (rng.chance(0.6))
      put(
        [u, y - drop, v],
        [u, y - drop - 1.8, v],
        0.5,
        glow(rng.chance(0.3) ? k.hue : HUE.amber, 0.4),
      );
    else put([u, y - drop, v], [u, y - drop - 2.4, v], 2.2, k.pipe, 1.6);
  }
  const [bu, bv] = [w / 2 - 2, d / 2 - 2];
  for (const [su, sv] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ] as const) {
    put([su * bu, -2, sv * bv], [su * bu, 1.3, sv * bv], 5.2, k.pipe);
    put([su * bu, 1.3, sv * bv], [su * bu, 1.5, sv * bv], 5.4, glow(HUE.amber, 0.22));
    put([su * bu * 0.9, 12, sv * bv * 0.9], [su * cu, y, sv * cv], 0.5, k.pipe);
  }
}

function mast(k: Kit, u: number, y: number, v: number, h: number): void {
  k.shape.beams.push({ a: [u, y - 1, v], b: [u, y + h, v], size: 1.1, skin: k.frame });
  k.shape.beams.push({
    a: [u, y + h, v],
    b: [u, y + h + 1.6, v],
    size: 1.6,
    skin: glow(HUE.red, 0.75, 1),
  });
}

// 밤의 꼭대기: 이착륙장의 유도등과 아주 높은 타워의 빛줄기
function summit(k: Kit, t: PlanTower): void {
  const rng = createRng(t.seed ^ 0x7a11);
  const top = Math.max(...k.shape.volumes.flatMap((v) => v.secs.map((s) => s.y)));
  for (const p of k.pads) {
    for (let i = 0; i < 12; i++) {
      const q = (i / 12) * Math.PI * 2;
      const at: Beam['a'] = [p.u + Math.cos(q) * p.r * 0.86, p.y, p.v + Math.sin(q) * p.r * 0.86];
      const lamp = glow(i % 3 === 0 ? HUE.white : HUE.teal, 0.7);
      k.shape.beams.push({
        a: at,
        b: [at[0], p.y + 0.5, at[2]],
        size: 0.7,
        skin: lamp,
        near: true,
      });
    }
    // 접근등: 바깥으로 뻗은 팔 위에 늘어선 흰 불
    const out = p.u >= 0 ? 1 : -1;
    const from: Beam['a'] = [p.u + out * p.r * 0.9, p.y - 0.8, p.v];
    k.shape.beams.push({
      a: from,
      b: [from[0] + out * 16, from[1], p.v],
      size: 0.7,
      skin: k.frame,
    });
    for (let i = 1; i <= 4; i++) {
      const u = from[0] + out * i * 3.8;
      const [a, b]: [Beam['a'], Beam['b']] = [
        [u, p.y - 0.4, p.v - 1.6],
        [u, p.y - 0.4, p.v + 1.6],
      ];
      k.shape.beams.push({ a, b, size: 0.5, skin: glow(HUE.white, 0.7), near: true });
    }
  }
  if (t.height > 280 && rng.chance(0.3)) {
    const h = rng.range(90, 170);
    k.shape.beams.push({
      a: [0, top - 2, 0],
      b: [0, top + h, 0],
      size: 0.7,
      skin: glow(k.hue, 0.32, NIGHT_ONLY),
    });
  }
}

function crown(k: Kit, y: number, w: number, d: number, u = 0, v = 0): void {
  const { rng } = k;
  const kind = rng.next();
  const size = Math.min(w, d);
  if (kind < 0.34 && size > 18) {
    // 꼭대기 밖으로 내민 이착륙장
    const r = Math.min(34, size * 0.95);
    k.pads.push({ u, v, y: y + 7, r: r / 2 });
    add(k, box(y + 5, y + 7, r, r, { r: r / 2, u, v }), k.body, {
      round: 6,
      solid: false,
      belts: { hue: k.hue, at: [1], power: 0.6 },
    });
    add(k, box(y - 1, y + 6, size * 0.3, size * 0.3, { u, v }), k.glass, { solid: false });
    mast(k, u + size * 0.3, y, v + size * 0.3, rng.range(16, 34));
  } else if (kind < 0.62) {
    // 온실
    add(
      k,
      [
        section(y, w * 0.8, d * 0.8, { r: size * 0.2, u, v }),
        section(y + size * 0.24, w * 0.7, d * 0.7, { r: size * 0.25, u, v }),
        section(y + size * 0.36, w * 0.34, d * 0.34, { r: size * 0.16, u, v }),
      ],
      { ...k.glass, type: SKIN.farm, param: 0.6 },
      { solid: false },
    );
    mast(k, u, y + size * 0.3, v, rng.range(18, 40));
  } else {
    const n = rng.int(3, 7);
    for (let i = 0; i < n; i++)
      mast(
        k,
        u + rng.range(-0.34, 0.34) * w,
        y,
        v + rng.range(-0.34, 0.34) * d,
        rng.range(8, 20) * (i === 0 ? 3.2 : 1),
      );
  }
}

const BUILD: Record<Form, (k: Kit) => void> = {
  // 서로 어긋나게 쌓은 큰 덩어리. 사이마다 빛이 새는 목이 있다
  stack(k) {
    const { rng, h, w, d } = k;
    const n = Math.max(3, Math.round(h / rng.range(48, 74)));
    let y = LIFT;
    let last = { w, d, u: 0, v: 0 };
    for (let i = 0; i < n; i++) {
      const y1 = LIFT + ((h - LIFT) * (i + 1)) / n;
      const shrink = 1 - 0.42 * (i / n);
      const bw = w * shrink * rng.range(0.72, 1.18);
      const bd = d * shrink * rng.range(0.72, 1.18);
      const u = i === 0 ? 0 : rng.range(-0.2, 0.2) * w;
      const v = i === 0 ? 0 : rng.range(-0.2, 0.2) * d;
      const turn = rng.chance(0.3) ? rng.range(-0.35, 0.35) : 0;
      const neck = i === 0 ? 0 : 6;
      if (neck > 0)
        add(k, box(y - 1, y + neck + 1, last.w * 0.5, last.d * 0.5, { u, v }), {
          ...k.glass,
          type: SKIN.lift,
        });
      add(
        k,
        box(y + neck, y1, bw, bd, { u, v, r: rng.range(1.5, 7), turn }),
        i % 2 ? k.second : k.body,
        {
          top: { ...k.body, type: rng.chance(0.4) ? SKIN.garden : SKIN.panel },
          belts: { hue: k.hue, at: [0], power: 0.5 },
          ...(rng.chance(0.35) ? { seams: { hue: k.hue, every: 8, power: 0.45 } } : {}),
        },
      );
      y = y1;
      last = { w: bw, d: bd, u, v };
    }
    crown(k, h, last.w, last.d, last.u, last.v);
  },

  // 두 판 사이가 뚫린 문. 가운데에 정원과 다리가 걸린다
  portal(k) {
    const { rng, h, w, d } = k;
    const leg = w * rng.range(0.26, 0.34);
    const lean = rng.range(0, 0.16) * w;
    for (const s of [-1, 1]) {
      const u = s * (w / 2 - leg / 2);
      add(
        k,
        [
          section(LIFT, leg, d, { u, r: 4 }),
          section(h * 0.55, leg * 0.9, d * 0.92, { u: u + s * lean, r: 5 }),
          section(h - (s > 0 ? 0 : h * 0.08), leg * 0.82, d * 0.8, { u: u * 0.9, r: 6 }),
        ],
        s > 0 ? k.body : k.second,
        { seams: { hue: k.hue, every: 8, power: 0.55 } },
      );
    }
    const bars = Math.max(2, Math.round(h / 130));
    for (let i = 0; i < bars; i++) {
      const y = i === bars - 1 ? h * 0.86 : LIFT + (h - LIFT) * ((i + 0.55) / bars);
      const t = i === bars - 1 ? h * 0.07 : rng.range(9, 20);
      add(k, box(y, y + t, w * 1.02 + lean, d * rng.range(0.62, 0.9), { r: 3 }), k.glass, {
        top: { ...k.body, type: SKIN.garden },
        belts: { hue: k.hue, at: [0], power: 0.6 },
      });
    }
    crown(k, h, leg, d * 0.8, (w / 2 - leg / 2) * 0.9, 0);
  },

  twist(k) {
    const { rng, h, w, d } = k;
    const total = rng.range(0.9, 2.3) * (rng.chance(0.5) ? 1 : -1);
    const waist = rng.range(0.62, 0.95);
    const n = Math.max(9, Math.round(h / 22));
    const secs = Array.from({ length: n + 1 }, (_, i) => {
      const t = i / n;
      const s = (1 - 0.46 * t) * (1 - (1 - waist) * Math.sin(Math.PI * t));
      const m = Math.min(w, d) * 1.12;
      return section(LIFT + (h - LIFT) * t, (w * 0.4 + m * 0.6) * s, (d * 0.4 + m * 0.6) * s, {
        r: m * s * 0.26,
        turn: total * t,
      });
    });
    add(k, secs, k.glass, {
      round: 3,
      seams: { hue: k.hue, every: 4, power: 0.55 },
      ribs: { skin: k.frame, out: 1.1, size: 1.4, step: 2 },
    });
    crown(k, h, w * 0.5, d * 0.5);
  },

  // 가는 척추에 매달린 주거 꼬투리
  pods(k) {
    const { rng, h, w, d } = k;
    const core = Math.min(w, d) * 0.4;
    add(
      k,
      [
        section(LIFT - 2, core * 1.2, core * 1.2, { r: core * 0.4 }),
        section(h, core * 0.7, core * 0.7, { r: core * 0.3 }),
      ],
      { ...k.glass, type: SKIN.lift },
      { round: 4, seams: { hue: k.hue, every: 5, power: 0.5 } },
    );
    let y = LIFT + 4;
    let a = rng.range(0, 6);
    while (y < h - 34) {
      const ph = rng.range(16, 42);
      const size = Math.min(w, d) * rng.range(0.5, 0.78) * (1 - 0.35 * (y / h));
      const reach = core * 0.5 + size * 0.36;
      const u = Math.cos(a) * reach;
      const v = Math.sin(a) * reach;
      const r = size * rng.range(0.24, 0.5);
      add(
        k,
        [
          section(y, size * 0.6, size * 0.6, { u: u * 0.8, v: v * 0.8, r: r * 0.6, turn: a }),
          section(y + ph * 0.22, size, size, { u, v, r, turn: a }),
          section(y + ph * 0.8, size, size, { u, v, r, turn: a }),
          section(y + ph, size * 0.72, size * 0.72, { u, v, r: r * 0.7, turn: a }),
        ],
        rng.chance(0.55) ? k.body : k.second,
        {
          round: 4,
          top: { ...k.body, type: SKIN.garden },
          belts: { hue: k.hue, at: rng.chance(0.5) ? [1] : [2], power: 0.5 },
        },
      );
      y += ph * rng.range(0.42, 0.8);
      a += rng.range(1.7, 2.6);
    }
    crown(k, h, core, core);
  },

  // 끝이 비스듬히 잘린 지느러미 셋
  blades(k) {
    const { rng, h, w, d } = k;
    const n = 3;
    for (let i = 0; i < n; i++) {
      const top = h * (i === 1 ? 1 : rng.range(0.6, 0.86));
      const v = (i - 1) * d * 0.36;
      const thick = d * 0.27;
      const drift = rng.range(-0.18, 0.18) * w;
      add(
        k,
        [
          section(LIFT, w, thick, { v, r: thick * 0.46 }),
          section(top * 0.6, w * 0.82, thick, { v, u: drift * 0.4, r: thick * 0.46 }),
          section(top * 0.93, w * 0.46, thick * 0.8, { v, u: drift, r: thick * 0.38 }),
          section(top, w * 0.1, thick * 0.4, { v, u: drift + w * 0.18, r: thick * 0.18 }),
        ],
        i === 1 ? k.glass : k.body,
        { seams: { hue: k.hue, every: 8, power: 0.7 } },
      );
    }
    for (let y = LIFT + 40; y < h * 0.55; y += rng.range(38, 64))
      add(k, box(y, y + 7, w * 0.5, d * 0.9, { r: 2 }), k.second, {
        belts: { hue: k.hue, at: [0], power: 0.45 },
      });
  },

  // 가운데가 잘록한 그물 안에 코어가 떠 있다
  lattice(k) {
    const { rng, h, w, d } = k;
    const waist = rng.range(0.5, 0.7);
    const n = Math.max(6, Math.round(h / 24));
    const m = Math.min(w, d);
    const wide = (t: number): number =>
      m * 1.15 * (1 - (1 - waist) * Math.sin(Math.PI * Math.min(1, t * 1.15)));
    const levels = Array.from({ length: n + 1 }, (_, i) => i / n);
    const at = (i: number, j: number): Beam['a'] => {
      const t = levels[i] as number;
      const a = ((j + (i % 2) * 0.5) / 8) * Math.PI * 2;
      return [Math.cos(a) * wide(t) * 0.5, LIFT + (h - LIFT) * t, Math.sin(a) * wide(t) * 0.5];
    };
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < 8; j++) {
        const lit = (i + j) % 5 === 0;
        const up = i % 2 ? j + 1 : j;
        k.shape.beams.push({ a: at(i, j), b: at(i + 1, up), size: 1.5, skin: k.frame });
        k.shape.beams.push({
          a: at(i, j),
          b: at(i + 1, up - 1),
          size: lit ? 0.9 : 1.5,
          skin: lit ? glow(k.hue, 0.55) : k.frame,
        });
      }
    }
    const steps = Math.max(2, Math.round(h / 60));
    for (let i = 0; i < steps; i++) {
      const y0 = LIFT + ((h - LIFT) * i) / steps + (i ? 5 : 0);
      const y1 = LIFT + ((h - LIFT) * (i + 1)) / steps;
      const a = wide((y0 - LIFT) / (h - LIFT)) * 0.74;
      const b = wide((y1 - LIFT) / (h - LIFT)) * 0.74;
      add(
        k,
        [section(y0, a, a, { r: a / 2 }), section(y1, b, b, { r: b / 2 })],
        i % 2 ? k.second : k.glass,
        { round: 4, top: { ...k.body, type: SKIN.garden } },
      );
      if (i)
        add(k, box(y0 - 6, y0 + 1, a * 0.4, a * 0.4, { r: a * 0.2 }), {
          ...k.glass,
          type: SKIN.lift,
        });
    }
    crown(k, h, wide(1) * 0.7, wide(1) * 0.7);
  },

  // 한쪽으로 물러나는 정원 계단
  terrace(k) {
    const { rng, h, w, d } = k;
    const n = Math.max(4, Math.round(h / 17));
    const side = rng.chance(0.5) ? 1 : -1;
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const y0 = LIFT + (h - LIFT) * t;
      const y1 = LIFT + ((h - LIFT) * (i + 1)) / n;
      const bw = w * (1.15 - 0.72 * t);
      add(
        k,
        box(y0, y1 - 1.4, bw, d * (1.05 - 0.3 * t), { u: side * (w * 1.15 - bw) * 0.5, r: 5 }),
        i % 3 === 2 ? k.second : i % 3 === 1 ? k.glass : k.body,
        {
          top: { ...k.body, type: SKIN.garden },
          ...(i % 2 ? { belts: { hue: k.hue, at: [1], power: 0.4 } } : {}),
        },
      );
      add(
        k,
        box(y1 - 2, y1 + 0.5, bw * 0.86, d * 0.7, { u: side * (w * 1.15 - bw) * 0.5 }),
        k.under,
        {
          solid: false,
        },
      );
    }
    crown(k, h, w * 0.4, d * 0.7, side * w * 0.36, 0);
  },

  // 높이가 다른 관을 묶은 다발
  bundle(k) {
    const { rng, h, w, d } = k;
    const cells: [number, number][] = [
      [0, 0],
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ];
    cells.forEach(([cu, cv], i) => {
      const top = i === 0 ? h : h * rng.range(0.38, 0.9);
      const size = Math.min(w, d) * (i === 0 ? 0.5 : rng.range(0.4, 0.52));
      const u = cu * (w / 2 - size / 2);
      const v = cv * (d / 2 - size / 2);
      const secs = [section(LIFT, size, size, { u, v, r: size * 0.48 })];
      const cut = LIFT + (top - LIFT) * rng.range(0.4, 0.7);
      secs.push(section(cut, size, size, { u, v, r: size * 0.48 }));
      secs.push(section(top, size * 0.8, size * 0.8, { u: u * 0.8, v: v * 0.8, r: size * 0.4 }));
      add(k, secs, i === 0 ? k.glass : i % 2 ? k.body : k.second, {
        round: 4,
        top: { ...k.body, type: SKIN.garden },
        seams: { hue: k.hue, every: 10, power: 0.45 },
        belts: { hue: k.hue, at: [2], power: 0.7 },
      });
    });
    for (let y = LIFT + 30; y < h * 0.8; y += rng.range(50, 90))
      add(k, box(y, y + 5, w * 0.96, d * 0.96, { r: Math.min(w, d) * 0.3 }), k.under, {
        solid: false,
        belts: { hue: k.hue, at: [0], power: 0.5 },
      });
    crown(k, h, Math.min(w, d) * 0.4, Math.min(w, d) * 0.4);
  },

  // 수직 농장: 얇은 재배 선반이 층층이 뜨고 사이로 생육등이 샌다
  farm(k) {
    const { rng, h, w, d } = k;
    const core = Math.min(w, d) * 0.34;
    add(k, box(LIFT - 2, h, core, core, { r: core * 0.3 }), { ...k.glass, type: SKIN.lift });
    const crop: Skin = { ...k.glass, type: SKIN.farm, hue: HUE.magenta, param: 0.6 };
    let y = LIFT;
    let i = 0;
    while (y < h - 10) {
      const tall = Math.min(h - y, rng.range(18, 30));
      const slide = rng.range(-0.1, 0.1);
      const o = { u: slide * w, v: -slide * d, r: 5 };
      const [bw, bd] = [w * rng.range(0.82, 1.06), d * rng.range(0.82, 1.06)];
      if (i % 4 === 3)
        add(k, box(y, y + tall - 5, bw * 0.8, bd * 0.8, o), k.second, {
          belts: { hue: k.hue, at: [0], power: 0.45 },
        });
      else add(k, box(y, y + tall - 5, bw * 0.9, bd * 0.9, o), crop, { round: 2 });
      add(k, box(y + tall - 5, y + tall - 3.4, bw, bd, o), k.frame, {
        round: 2,
        top: { ...k.body, type: SKIN.garden },
      });
      y += tall;
      i++;
    }
    for (const [su, sv] of CORNERS)
      k.shape.beams.push({
        a: [su * w * 0.5, LIFT, sv * d * 0.5],
        b: [su * w * 0.44, h - 4, sv * d * 0.44],
        size: 1.6,
        skin: k.frame,
      });
    crown(k, h, core * 1.4, core * 1.4);
  },

  // 도시의 열을 뽑아 올리는 잘록한 굴뚝. 허리에 정비 고리가 걸린다
  cooling(k) {
    const { rng, h, w, d } = k;
    const m = Math.min(w, d) * 1.1;
    const n = 9;
    const waist = rng.range(0.56, 0.68);
    const wide = (t: number): number =>
      m * Math.sqrt(waist ** 2 + (1 - waist ** 2) * ((t - 0.7) / 0.7) ** 2);
    const secs = Array.from({ length: n + 1 }, (_, i) => {
      const s = wide(i / n);
      return section(LIFT + (h - LIFT) * (i / n), s, s, { r: s / 2 });
    });
    add(
      k,
      secs,
      { ...k.body, type: SKIN.ceramic, hex: rng.pick(PALE) },
      {
        round: 5,
        top: k.under,
        belts: { hue: k.hue, at: [n], power: 0.75 },
        ribs: { skin: k.frame, out: 0.9, size: 1.1, step: 3 },
      },
    );
    for (const t of [0.34, 0.7]) {
      const s = wide(t) + 9;
      const y = LIFT + (h - LIFT) * t;
      add(k, box(y, y + 3, s, s, { r: s / 2 }), k.frame, {
        round: 5,
        solid: false,
        belts: { hue: HUE.amber, at: [0], power: 0.5 },
      });
    }
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.4;
      const [u, v] = [Math.cos(a) * m * 0.5, Math.sin(a) * m * 0.5];
      k.shape.beams.push({
        a: [u * 1.08, LIFT, v * 1.08],
        b: [u * 0.82, h * 0.62, v * 0.82],
        size: 2.6,
        skin: k.pipe,
      });
    }
  },

  // 드론 항구: 척추를 따라 엇갈려 뻗은 착륙판과 불 켜진 격납고
  port(k) {
    const { rng, h, w, d } = k;
    const core = Math.min(w, d) * 0.46;
    add(
      k,
      [
        section(LIFT, core * 1.25, core * 1.25, { r: core * 0.3 }),
        section(h, core * 0.8, core * 0.8, { r: core * 0.25 }),
      ],
      k.glass,
      { seams: { hue: k.hue, every: 4, power: 0.55 } },
    );
    let side = rng.chance(0.5) ? 1 : -1;
    for (let y = LIFT + 34; y < h - 26; y += rng.range(24, 40)) {
      const reach = Math.max(w, d) * rng.range(0.3, 0.42);
      const u = side * reach;
      const v = rng.range(-0.16, 0.16) * d;
      const pad = Math.min(w, d) * rng.range(0.5, 0.66);
      add(k, box(y, y + 1.8, pad, pad, { u, v, r: pad / 2 }), k.frame, {
        round: 4,
        solid: false,
        belts: { hue: rng.chance(0.5) ? HUE.teal : HUE.amber, at: [1], power: 0.6 },
      });
      add(
        k,
        box(y + 1, y + 13, core * 1.1, core * 0.9, { u: side * core * 0.32, v: v * 0.5, r: 3 }),
        k.second,
        {
          belts: { hue: k.hue, at: [1], power: 0.4 },
        },
      );
      k.shape.beams.push({
        a: [side * core * 0.4, y - 13, v * 0.5],
        b: [u, y, v],
        size: 1.8,
        skin: k.frame,
      });
      side = -side;
    }
    crown(k, h, core, core);
  },

  // 옛 건물을 통째로 끼운 외골격. 낡은 콘크리트 덩어리가 새 뼈대에 매달린다
  cage(k) {
    const { rng, h, w, d } = k;
    const old: Skin = {
      ...k.body,
      type: SKIN.hive,
      hex: rng.pick([0x6a645a, 0x5b4a40, 0x59605c]),
      param: 0.5,
    };
    const n = Math.max(2, Math.round((h - LIFT) / 46));
    for (let i = 0; i < n; i++) {
      const y0 = LIFT + ((h - LIFT) * i) / n;
      const y1 = LIFT + ((h - LIFT) * (i + 1)) / n - (i === n - 1 ? 0 : 7);
      const o = { u: rng.range(-0.05, 0.05) * w, v: rng.range(-0.05, 0.05) * d, r: 0.6 };
      add(
        k,
        box(y0, y1, w * rng.range(0.66, 0.84), d * rng.range(0.66, 0.84), o),
        i % 3 === 2 ? k.glass : old,
        {
          round: 1,
          top: { ...k.body, type: SKIN.garden },
        },
      );
    }
    const floors = Math.max(3, Math.round((h - LIFT) / 26));
    const at = (c: number, i: number): Beam['a'] => {
      const [su, sv] = CORNERS[c % 4] as (typeof CORNERS)[number];
      return [su * w * 0.52, LIFT + ((h - LIFT) * i) / floors, sv * d * 0.52];
    };
    for (let c = 0; c < 4; c++) {
      k.shape.beams.push({ a: at(c, 0), b: at(c, floors), size: 2.4, skin: k.frame });
      for (let i = 0; i < floors; i++) {
        k.shape.beams.push({ a: at(c, i + 1), b: at(c + 1, i + 1), size: 1.2, skin: k.frame });
        const lit = c === 0 && i % 2 === 0;
        k.shape.beams.push({
          a: at(c + (i % 2), i),
          b: at(c + 1 - (i % 2), i + 1),
          size: lit ? 0.8 : 1.3,
          skin: lit ? glow(k.hue, 0.6) : k.frame,
        });
      }
    }
    crown(k, h, w * 0.6, d * 0.6);
  },

  // 두 기둥 사이에 정원 접시가 층층이 걸린 공중 공원
  garden(k) {
    const { rng, h, w, d } = k;
    const leg = Math.min(w, d) * 0.3;
    for (const s of [-1, 1]) {
      const top = s > 0 ? h : h * 0.88;
      add(
        k,
        [
          section(LIFT, leg * 1.2, d * 0.62, { u: s * w * 0.4, r: leg * 0.4 }),
          section(top, leg * 0.7, d * 0.36, { u: s * w * 0.3, r: leg * 0.3 }),
        ],
        s > 0 ? k.glass : k.body,
        { seams: { hue: k.hue, every: 8, power: 0.5 } },
      );
    }
    let i = 0;
    for (let y = LIFT + 22; y < h * 0.84; y += rng.range(34, 52)) {
      const size = Math.min(w, d) * rng.range(0.74, 1.02) * (1 - (0.3 * y) / h);
      const v = (i++ % 2 ? 1 : -1) * d * 0.1;
      add(
        k,
        [
          section(y, size * 0.4, size * 0.4, { v, r: size * 0.2 }),
          section(y + 7, size * 1.1, size, { v, r: size * 0.5 }),
          section(y + 9, size * 1.12, size * 1.02, { v, r: size * 0.51 }),
        ],
        k.under,
        {
          round: 4,
          top: { ...k.body, type: SKIN.garden },
          belts: { hue: k.hue, at: [2], power: 0.5 },
        },
      );
      if (rng.chance(0.5))
        add(
          k,
          [
            section(y + 9, size * 0.5, size * 0.4, { v, r: size * 0.2 }),
            section(y + 17, size * 0.24, size * 0.18, { v, r: size * 0.09 }),
          ],
          { ...k.glass, type: SKIN.farm, param: 0.45 },
          { solid: false },
        );
    }
    crown(k, h, leg, d * 0.36, w * 0.3, 0);
  },
};
