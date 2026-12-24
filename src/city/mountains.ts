import { CALLS } from './calls';
import { noise2, ridged2 } from './noise';
import { clamp, smoothstep, toLocal } from './math';
import type { Mountain, Vec2 } from './types';

interface RangeNode {
  x: number;
  z: number;
  h: number;
  w?: number;
}

interface Range {
  ids: readonly string[];
  nodes: readonly RangeNode[];
  width: number;
}

// 산줄기 뼈대. 높이는 실제 해발 × 0.375(SEOUL.md 5.1)
const RANGES: readonly Range[] = [
  {
    ids: ['namsan'], // 서쪽 끝을 짧게 둬 용산 타워 군이 낮은 땅을 쓴다
    nodes: [
      { x: -265, z: -400, h: 66 },
      { x: -176, z: -389, h: 100 },
      { x: -85, z: -380, h: 80 },
      { x: 0, z: -372, h: 58 },
    ],
    width: 330,
  },
  {
    ids: ['inwang', 'bugak'],
    nodes: [
      { x: -610, z: -1000, h: 88, w: 400 }, // 인왕은 밑폭을 좁혀 궁궐 담 쪽 발치를 낮춘다
      { x: -530, z: -1050, h: 125, w: 400 },
      { x: -440, z: -1120, h: 94, w: 410 },
      { x: -330, z: -1130, h: 70 },
      { x: -200, z: -1180, h: 128 },
      { x: -90, z: -1215, h: 100 },
      { x: 20, z: -1260, h: 74 },
    ],
    width: 420,
  },
  {
    ids: ['achasan'],
    nodes: [
      { x: 1660, z: -1040, h: 75 },
      { x: 1625, z: -920, h: 94 },
      { x: 1615, z: -800, h: 106 },
      { x: 1605, z: -750, h: 74, w: 280 },
    ],
    width: 330,
  },
  {
    ids: ['gwanak'],
    nodes: [
      { x: -760, z: 1390, h: 100 },
      { x: -480, z: 1390, h: 150 },
      { x: -260, z: 1400, h: 110 },
    ],
    width: 480,
  },
  {
    ids: ['wausan'],
    nodes: [
      { x: -1060, z: -730, h: 19 },
      { x: -1010, z: -700, h: 25 },
      { x: -950, z: -690, h: 18 },
    ],
    width: 150,
  },
];

const PEAKS: readonly { id: string; name: string; peak: Vec2; height: number }[] = [
  { id: 'namsan', name: '남산', peak: { x: -176, z: -389 }, height: 100 },
  { id: 'bugak', name: '북악산', peak: { x: -200, z: -1180 }, height: 128 },
  { id: 'inwang', name: '인왕산', peak: { x: -530, z: -1050 }, height: 125 },
  { id: 'achasan', name: '아차산', peak: { x: 1615, z: -800 }, height: 106 },
  { id: 'gwanak', name: '관악산', peak: { x: -480, z: 1390 }, height: 150 },
  { id: 'wausan', name: '와우산', peak: { x: -1010, z: -700 }, height: 25 },
];

export const MOUNTAINS: readonly Mountain[] = PEAKS.map((m) => {
  const r = RANGES.find((g) => g.ids.includes(m.id)) as Range;
  const others = PEAKS.filter((q) => q.id !== m.id && r.ids.includes(q.id));
  const d = (n: RangeNode, q: Vec2): number => Math.hypot(n.x - q.x, n.z - q.z);
  const own = r.nodes.filter((n) => others.every((q) => d(n, m.peak) <= d(n, q.peak)));
  let seg = 0;
  for (let i = 0; i < r.nodes.length - 1 && others.length > 0; i++) {
    const a = r.nodes[i] as RangeNode;
    const b = r.nodes[i + 1] as RangeNode;
    seg = Math.max(seg, Math.hypot(b.x - a.x, b.z - a.z));
  }
  const wide = Math.max(...r.nodes.map((n) => n.w ?? r.width));
  const reach = Math.max(...own.map((n) => d(n, m.peak)));
  return { ...m, radius: Math.ceil(reach + seg / 2 + wide) };
});

export const TERRAIN = {
  hillStartZ: -650, // v2 값. terrain 메시 세분 띠가 아직 쓴다
  detail: 0.1,
  scale: 180,
  warp: 0.4,
  seed: 3301,
} as const;

function rcos(u: number): number {
  return u >= 1 ? 0 : 0.5 * (1 + Math.cos(Math.PI * u));
}

function profile(s: number): number {
  return 0.82 * rcos(s / 0.62) + 0.18 * rcos(s);
}

const RANGE_BOX = RANGES.map((r) => {
  const xs = r.nodes.map((n) => n.x);
  const zs = r.nodes.map((n) => n.z);
  const w = Math.max(...r.nodes.map((n) => n.w ?? r.width));
  return {
    x0: Math.min(...xs) - w,
    x1: Math.max(...xs) + w,
    z0: Math.min(...zs) - w,
    z1: Math.max(...zs) + w,
    top: Math.max(...r.nodes.map((n) => n.h)),
  };
});

export const MOUNTAIN_RANGES: readonly {
  ids: readonly string[];
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  top: number;
}[] = RANGES.map((r, k) => ({ ids: r.ids, ...(RANGE_BOX[k] as (typeof RANGE_BOX)[number]) }));

// 지형 조회가 도시 생성에서 가장 많이 불리는 계산이라 능선 선분마다 드는 값을 미리 구해 둔다
const SEGMENTS = RANGES.map((r) =>
  r.nodes.slice(1).map((b, i) => {
    const a = r.nodes[i] as RangeNode;
    const wa = a.w ?? r.width;
    const wb = b.w ?? r.width;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const reach = Math.max(wa, wb) + 1e-3; // 아래의 w는 이보다 클 수 없다(hs ≤ top)
    return {
      a,
      dx,
      dz,
      len2: dx * dx + dz * dz,
      dh: b.h - a.h,
      wa,
      dw: wb - wa,
      reach,
      r2: reach * reach,
    };
  }),
);

// (x, z)에서 r 안에 산줄기가 닿을 수 있는지. 아니면 그 안의 terrainHeight는 모두 0이다
export function nearRange(x: number, z: number, r = 0): boolean {
  for (let k = 0; k < SEGMENTS.length; k++) {
    const b = RANGE_BOX[k] as (typeof RANGE_BOX)[number];
    if (x < b.x0 - r || x > b.x1 + r || z < b.z0 - r || z > b.z1 + r) continue;
    for (const { a, dx, dz, len2, reach } of SEGMENTS[k] as (typeof SEGMENTS)[number]) {
      const t = len2 > 0 ? clamp(((x - a.x) * dx + (z - a.z) * dz) / len2, 0, 1) : 0;
      const ex = x - (a.x + dx * t);
      const ez = z - (a.z + dz * t);
      if (ex * ex + ez * ez <= (reach + r) * (reach + r)) return true;
    }
  }
  return false;
}

function rangeHeight(k: number, top: number, x: number, z: number): number {
  let h = 0;
  for (const { a, dx, dz, len2, dh, wa, dw, r2 } of SEGMENTS[k] as (typeof SEGMENTS)[number]) {
    const t = len2 > 0 ? clamp(((x - a.x) * dx + (z - a.z) * dz) / len2, 0, 1) : 0;
    const ex = x - (a.x + dx * t);
    const ez = z - (a.z + dz * t);
    if (ex * ex + ez * ez > r2) continue;
    const d = Math.hypot(ex, ez);
    const hs = a.h + dh * t * t * (3 - 2 * t);
    const w = (wa + dw * t) * (0.6 + (0.4 * hs) / top);
    if (d >= w) continue;
    h = Math.max(h, hs * profile(d / w));
  }
  return h;
}

const NAMSAN = PEAKS.find((m) => m.id === 'namsan') as (typeof PEAKS)[number];
const NAMSAN_PAD = { x: NAMSAN.peak.x, z: NAMSAN.peak.z, r: 35, blend: 30, h: NAMSAN.height - 5 };

export const PALACE_RECT = { x0: -320, x1: -60, z0: -880, z1: -720 } as const;
export const PLAZA_FLAT = { x0: -285, x1: -140, z0: PALACE_RECT.z1, z1: -560 } as const; // 광화문광장과 양옆 가로벽: 남산 자락을 깎아 평평하게
export const CHEONGWA_FLAT = { x0: -255, x1: -125, z0: -960, z1: -900, y: 9 } as const; // 청와대 터: 신무문 북쪽 북악 자락을 평평하게 돋우고 깎는다
export const CITYHALL_FLAT = { x: -327.2, z: -607.3, hw: 36, hd: 24, rotY: 0.2433 } as const; // 서울시청과 서울광장: 꺾인 세종대로 북쪽 가, 로컬 +z가 대로 쪽. 남산 발치를 0 m로 깎는다
export const CITYHALL_APRON = 8; // m, 부지 밖 포장 여유(뒤와 서쪽)
const PALACE_FADE = 25;
const PALACE_FADE_MAX = 120;

const rectOut = (
  r: { x0: number; x1: number; z0: number; z1: number },
  x: number,
  z: number,
): number => Math.hypot(Math.max(r.x0 - x, 0, x - r.x1), Math.max(r.z0 - z, 0, z - r.z1));

function obbOut(
  o: { x: number; z: number; hw: number; hd: number; rotY: number },
  x: number,
  z: number,
): number {
  const l = toLocal(x - o.x, z - o.z, o.rotY);
  return Math.hypot(Math.max(Math.abs(l.x) - o.hw, 0), Math.max(Math.abs(l.z) - o.hd, 0));
}

// 광화문광장에서 멀어질수록 허용 높이가 0에서 곡선으로 올라 80 % 경사로 이어진다(남산 정상 95 m에는 닿지 않는다). 곱하는 페이드는 남산 비탈을 100 % 넘게 만든다
const PLAZA_SMOOTH = 6; // m
const fillCap = (d: number): number => (d < 20 ? (0.9 * d * d) / 40 : 0.9 * (d - 10)); // 앞쪽 돋운 터가 궁 담(20 m) 전에 땅에 닿는다
const plazaCap = (d: number): number => (d < 60 ? (0.8 * d * d) / 120 : 0.8 * (d - 30));

// 부드러운 최솟값(0 아래는 자른다): 꺾인 능선 위를 도로 조각이 파고들지 않게
function softMin(a: number, b: number): number {
  const m = clamp(0.5 + (0.5 * (b - a)) / PLAZA_SMOOTH, 0, 1);
  return Math.max(0, b + (a - b) * m - PLAZA_SMOOTH * m * (1 - m));
}

// 강 수로를 파지 않은 자연 지면
export function terrainHeight(x: number, z: number): number {
  return terrainSample(x, z).h;
}

function terrainSample(x: number, z: number): { h: number; top: number } {
  CALLS.terrainHeight++;
  let h = 0;
  let top = 1;
  for (let k = 0; k < RANGES.length; k++) {
    const bx = RANGE_BOX[k] as (typeof RANGE_BOX)[number];
    if (x < bx.x0 || x > bx.x1 || z < bx.z0 || z > bx.z1) continue;
    const rh = rangeHeight(k, bx.top, x, z);
    if (rh > h) {
      h = rh;
      top = bx.top;
    }
  }
  if (h === 0) return { h: 0, top: 0 };
  const b = h / top;
  const wgt = smoothstep(0.08, 0.45, b);
  if (wgt > 0) {
    const u = x / TERRAIN.scale;
    const v = z / TERRAIN.scale;
    const wu = u + TERRAIN.warp * (noise2(u * 0.5, v * 0.5, TERRAIN.seed + 7) - 0.5);
    const wv = v + TERRAIN.warp * (noise2(u * 0.5 + 31, v * 0.5 + 17, TERRAIN.seed + 9) - 0.5);
    const n = ridged2(wu, wv, TERRAIN.seed, 3);
    h *= 1 + TERRAIN.detail * wgt * (2 * n - 1);
  }
  const pd = Math.hypot(x - NAMSAN_PAD.x, z - NAMSAN_PAD.z);
  if (pd < NAMSAN_PAD.r + NAMSAN_PAD.blend) {
    const f = 1 - smoothstep(NAMSAN_PAD.r, NAMSAN_PAD.r + NAMSAN_PAD.blend, pd);
    h += (NAMSAN_PAD.h - h) * f;
  }
  if (h === 0) return { h: 0, top: 0 };
  // 궁궐 뜰은 평평하고, 경사로 돌아가는 폭은 만나는 땅 높이에 따라 늘어 절벽 대신 약 60 % 경사가 된다
  const out = rectOut(PALACE_RECT, x, z);
  const fade = clamp(2.5 * h, PALACE_FADE, PALACE_FADE_MAX);
  const ph = out >= fade ? h : h * smoothstep(0, fade, out);
  const cap = plazaCap(rectOut(PLAZA_FLAT, x, z));
  const sh = softMin(ph, cap);
  const ch = softMin(sh, plazaCap(Math.max(0, obbOut(CITYHALL_FLAT, x, z) - CITYHALL_APRON)));
  const co = rectOut(CHEONGWA_FLAT, x, z);
  const pad = CHEONGWA_FLAT.y;
  return { h: Math.max(pad - fillCap(co), Math.min(ch, pad + plazaCap(co))), top };
}

function terrainSlope(x: number, z: number): number {
  const e = 2;
  const gx = (terrainHeight(x + e, z) - terrainHeight(x - e, z)) / (2 * e);
  const gz = (terrainHeight(x, z + e) - terrainHeight(x, z - e)) / (2 * e);
  return Math.hypot(gx, gz);
}

const FOREST_SLOPE = 0.25; // 이보다 가파르면 숲(관리 규칙)
const FOREST_LINE = 0.55; // 그 산줄기 정상 높이에 대한 비율, 이보다 높으면 숲
export const TALL_GROUND = 20; // m, TALL_H를 넘는 건물이 설 수 있는 최고 지면
export const TALL_H = 40;

export function isForest(x: number, z: number): boolean {
  return onForest(terrainSample(x, z), x, z);
}

const onForest = ({ h, top }: { h: number; top: number }, x: number, z: number): boolean =>
  h > 0 && (h > FOREST_LINE * top || terrainSlope(x, z) > FOREST_SLOPE);

// 숲이 아니고 높이가 max 이하인 땅
export function openGround(x: number, z: number, max: number): boolean {
  if (!nearRange(x, z)) return true;
  const s = terrainSample(x, z);
  return s.h <= max && !onForest(s, x, z);
}
