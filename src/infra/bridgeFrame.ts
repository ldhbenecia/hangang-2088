import {
  RIVER,
  bridgeDeckY,
  islandAt,
  surfaceHeight,
  type Bridge,
  type IslandKind,
  type Road,
} from '../city/layout';
import { obbSegmentDistance } from '../city/math';
import type { InfraColors } from './colors';
import type { HwPath } from './highways';
import { len, sub, type RGB, type V3 } from './mesh';
import { rotYForLateral, type ColumnInstance, type DetailParts, type InfraParts } from './parts';
import { DECK_THICKNESS } from './profile';

export type BridgeParts = InfraParts & { detail: DetailParts };

export interface Obstacles {
  roads: readonly Road[];
  highways: readonly HwPath[];
}

export type BridgeBuilder = (
  b: Bridge,
  f: BridgeFrame,
  parts: BridgeParts,
  c: InfraColors,
  o: Obstacles,
) => void;

const LOWER_DECK_Y = 4; // 레이아웃이 비워 둘 때 복층교 아래층 높이(m)

export const ABUT = 8; // 교대 블록의 s 방향 깊이(m)

// s는 a → b(남쪽) 방향, l은 a → b의 오른쪽, y는 월드 높이.
export interface BridgeFrame {
  mid: V3;
  u: V3;
  v: V3;
  spanHalf: number;
  landA: number; // 북쪽 접속 착지의 s(음수)
  landB: number; // 남쪽(양수)
}

export function bridgeFrame(b: Bridge): BridgeFrame {
  const mid: V3 = [(b.a.x + b.b.x) / 2, 0, (b.a.z + b.b.z) / 2];
  const d = sub([b.b.x, 0, b.b.z], [b.a.x, 0, b.a.z]);
  const span = len(d);
  const u: V3 = [d[0] / span, 0, d[2] / span];
  const v: V3 = [-u[2], 0, u[0]];
  const axis = { mid, u };
  return {
    mid,
    u,
    v,
    spanHalf: span / 2,
    landA: bridgeS(axis, b.landA.x, b.landA.z),
    landB: bridgeS(axis, b.landB.x, b.landB.z),
  };
}

export function bridgeS(f: Pick<BridgeFrame, 'mid' | 'u'>, x: number, z: number): number {
  return (x - f.mid[0]) * f.u[0] + (z - f.mid[2]) * f.u[2];
}

export function bridgePoint(f: BridgeFrame, s: number, l: number, y: number): V3 {
  return [f.mid[0] + f.u[0] * s + f.v[0] * l, y, f.mid[2] + f.u[2] * s + f.v[2] * l];
}

export function deckYAt(b: Bridge, f: BridgeFrame, s: number): number {
  const p = bridgePoint(f, s, 0, 0);
  return Math.max(0, bridgeDeckY(b, p[0], p[2]) ?? 0);
}

// min은 최소 경간 수, len은 레이아웃 spans가 유한한 수가 아닐 때만 쓰는 경간 길이(m).
const SPANS = {
  arch: { len: Infinity, min: 2 },
  truss: { len: 80, min: 3 },
  doubleDeck: { len: 40, min: 2 },
  girder: { len: 70, min: 2 },
  deckArch: { len: 90, min: 2 },
  tiedArch: { len: 80, min: 1 },
  cableStayed: { len: 90, min: 2 },
} as const satisfies Record<string, { len: number; min: number }>;

export type BridgeShape = keyof typeof SPANS;

const SHAPES: ReadonlySet<string> = new Set(Object.keys(SPANS));

export function bridgeShape(b: Bridge): BridgeShape {
  // BridgeKind 유니언에서 이름이 빠져도 컴파일되도록 string으로 넓힌다.
  const kind: string = b.kind;
  return SHAPES.has(kind) ? (kind as BridgeShape) : 'girder';
}

// 다른 모양은 아래층이 지날 자리에 교각, 리브, 주탑 다리가 있어 아래층을 두지 않는다.
export function lowerDeckY(b: Bridge): number | undefined {
  const shape = bridgeShape(b);
  if (shape === 'doubleDeck') return b.lowerDeckY ?? LOWER_DECK_Y;
  return shape === 'girder' ? b.lowerDeckY : undefined;
}

const MIN_SPAN = 10; // 잘못된 레이아웃 값에서도 교각 수를 묶는 최소 경간(m)

// 'arch'는 빌더가 가운데 교각 하나에 아치 두 개를 그리므로 늘 2경간이다.
export function spanCount(b: Bridge, f: BridgeFrame): number {
  const shape = bridgeShape(b);
  const { len, min } = SPANS[shape];
  if (shape === 'arch') return min;
  if (!Number.isFinite(b.spans)) return Math.max(min, Math.round((2 * f.spanHalf) / len));
  const most = Math.max(min, Math.floor((2 * f.spanHalf) / MIN_SPAN));
  return Math.min(most, Math.max(min, Math.round(b.spans)));
}

// 도로가 멈추는 섬(노들섬)에서는 데크 위 구조물이 끊긴다. 습지·공원 섬은 구조물 아래로 지난다.
const STOP_ISLANDS: ReadonlySet<IslandKind> = new Set<IslandKind>(['culture', 'land']);

const ISLAND_INSET = 6; // 섬 가장자리에서 안쪽으로 들인 교각 거리(m)

const MIN_ISLAND_SPAN = 20; // m

export function islandRange(b: Bridge, f: BridgeFrame): IslandRange | undefined {
  if (!b.island) return undefined;
  // f는 늘 bridgeFrame(b)라서 b만 캐시 키로 쓴다.
  const hit = islandRanges.get(b);
  if (hit) return hit.range;
  const range = scanIsland(b, f);
  islandRanges.set(b, { range });
  return range;
}

type IslandRange = { readonly s0: number; readonly s1: number };
const islandRanges = new WeakMap<Bridge, { range: IslandRange | undefined }>();

function scanIsland(b: Bridge, f: BridgeFrame): IslandRange | undefined {
  const h = f.spanHalf;
  const on = (s: number): boolean =>
    [-b.width / 2, 0, b.width / 2].some((l) => {
      const p = bridgePoint(f, s, l, 0);
      const isl = islandAt(p[0], p[2]);
      return isl !== null && isl.id === b.island && STOP_ISLANDS.has(isl.kind);
    });
  let best = { s0: 0, s1: -Infinity };
  let start: number | undefined;
  for (let s = -h; s <= h + 1e-9; s += 2) {
    if (on(s)) {
      start ??= s;
      if (s - start > best.s1 - best.s0) best = { s0: start, s1: s };
    } else {
      start = undefined;
    }
  }
  if (best.s1 - best.s0 < MIN_ISLAND_SPAN + 2 * ISLAND_INSET) return undefined;
  return { s0: best.s0 + ISLAND_INSET, s1: best.s1 - ISLAND_INSET };
}

function interior(x0: number, x1: number, k: number): number[] {
  return Array.from({ length: Math.max(0, k - 1) }, (_, i) => x0 + ((x1 - x0) * (i + 1)) / k);
}

// 정거장 섬은 양 끝 교각 사이 한 경간을 차지하고, 나머지 경간은 양쪽 수면 폭에 비례해 나눈다.
export function pierStations(b: Bridge, f: BridgeFrame): number[] {
  const h = f.spanHalf;
  const n = spanCount(b, f);
  const isl = n >= 3 ? islandRange(b, f) : undefined;
  if (!isl || isl.s0 <= -h + MIN_SPAN || isl.s1 >= h - MIN_SPAN) return interior(-h, h, n);
  const wa = isl.s0 + h;
  const wb = h - isl.s1;
  const na = Math.min(n - 2, Math.max(1, Math.round(((n - 1) * wa) / (wa + wb))));
  return [...interior(-h, isl.s0, na), isl.s0, isl.s1, ...interior(isl.s1, h, n - 1 - na)];
}

export interface Span {
  s0: number;
  s1: number;
  island: boolean; // 정거장 섬 위: 데크 위 구조물 없음
}

// pushPiers가 실제로 놓은 교각을 넘기면 빠진 교각 양쪽 경간이 하나로 합쳐진다.
export function spanList(b: Bridge, f: BridgeFrame, piers = pierStations(b, f)): Span[] {
  const isl = islandRange(b, f);
  const ends = [-f.spanHalf, ...piers, f.spanHalf];
  return ends.slice(1).map((s1, i) => {
    const s0 = ends[i] as number;
    return { s0, s1, island: isl !== undefined && s0 === isl.s0 && s1 === isl.s1 };
  });
}

const APPROACH_BAY = 35; // m

const APPROACH_START = 55; // 강변 고속도로 너머 첫 램프 교각, 교대에서 잰 거리(m)

const ISLAND_BAY = 30; // 섬 경간 아래 지상 교각 최대 간격(m)

// 고속도로 위에 떨어지는 위치는 나중에 pushPiers가 뺀다.
function approachStations(f: BridgeFrame): number[] {
  const near = f.spanHalf + 13;
  const out = [-near, near];
  for (const [sgn, land] of [
    [-1, -f.landA],
    [1, f.landB],
  ] as const) {
    for (let s = f.spanHalf + APPROACH_START; s < land - 20; s += APPROACH_BAY) out.push(sgn * s);
  }
  return out.sort((a, b) => a - b);
}

export function resample(pts: readonly V3[], step: number): V3[] {
  const out: V3[] = [];
  let carry = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i] as V3;
    const b = pts[i + 1] as V3;
    const seg = len(sub(b, a));
    if (seg < 1e-9) continue;
    let t = carry;
    while (t <= seg) {
      const k = t / seg;
      out.push([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]);
      t += step;
    }
    carry = t - seg;
  }
  return out;
}

export function archY(s: number, s0: number, s1: number, springY: number, crownY: number): number {
  const c = (s0 + s1) / 2;
  const h = (s1 - s0) / 2;
  const k = (s - c) / h;
  return springY + (crownY - springY) * Math.max(0, 1 - k * k);
}

export function approachPierBlocksRoad(
  c: { x: number; z: number; w: number; d: number; rotY: number },
  roads: readonly Road[],
): boolean {
  const obb = { x: c.x, z: c.z, hw: c.w / 2, hd: c.d / 2, rotY: c.rotY };
  const r = Math.hypot(c.w, c.d);
  return roads.some((road) => {
    const minX = Math.min(road.a.x, road.b.x) - road.width;
    const maxX = Math.max(road.a.x, road.b.x) + road.width;
    const minZ = Math.min(road.a.z, road.b.z) - road.width;
    const maxZ = Math.max(road.a.z, road.b.z) + road.width;
    if (c.x + r < minX || c.x - r > maxX || c.z + r < minZ || c.z - r > maxZ) return false;
    return obbSegmentDistance(obb, road.a, road.b) < road.width / 2 + 0.5;
  });
}

// 교각 꼭대기보다 높이 지나는 데크는 막지 않는다.
function pierBlocksHighway(c: ColumnInstance, highways: readonly HwPath[]): boolean {
  const obb = { x: c.x, z: c.z, hw: c.w / 2, hd: c.d / 2, rotY: c.rotY };
  const r = Math.hypot(c.w, c.d) / 2;
  return highways.some((path) => {
    const pad = path.hw.width / 2 + r + 0.5;
    if (c.x < path.minX - pad || c.x > path.maxX + pad) return false;
    if (c.z < path.minZ - pad || c.z > path.maxZ + pad) return false;
    const pts = path.pts;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i] as V3;
      const e = pts[i + 1] as V3;
      if (Math.min(a[1], e[1]) >= c.y1) continue;
      if (c.x < Math.min(a[0], e[0]) - pad || c.x > Math.max(a[0], e[0]) + pad) continue;
      if (c.z < Math.min(a[2], e[2]) - pad || c.z > Math.max(a[2], e[2]) + pad) continue;
      const d = obbSegmentDistance(obb, { x: a[0], z: a[2] }, { x: e[0], z: e[2] });
      if (d < path.hw.width / 2 + 0.5) return true;
    }
    return false;
  });
}

const MIN_PIER_H = 1.5; // m, 이보다 낮으면 데크가 사실상 땅에 얹힌다

// 모든 교각 위치는 착지 사이에 있다(테스트가 확인).
function footprintBox(
  b: Bridge,
  pad: number,
): { minX: number; maxX: number; minZ: number; maxZ: number } {
  return {
    minX: Math.min(b.landA.x, b.landB.x) - pad,
    maxX: Math.max(b.landA.x, b.landB.x) + pad,
    minZ: Math.min(b.landA.z, b.landB.z) - pad,
    maxZ: Math.max(b.landA.z, b.landB.z) + pad,
  };
}

// 실제로 놓은 강 교각의 s를 돌려준다.
export function pushPiers(
  b: Bridge,
  f: BridgeFrame,
  parts: BridgeParts,
  topY: number | ((s: number) => number),
  w: number,
  d: number,
  { roads, highways }: Obstacles,
): number[] {
  const topAt = typeof topY === 'number' ? () => topY : topY;
  const rotY = rotYForLateral(f.v);
  const box = footprintBox(b, Math.max(w, d, b.width) + 2);
  const near = (x0: number, x1: number, z0: number, z1: number, pad: number): boolean =>
    x1 + pad >= box.minX && x0 - pad <= box.maxX && z1 + pad >= box.minZ && z0 - pad <= box.maxZ;
  const nearRoads = roads.filter((r) =>
    near(
      Math.min(r.a.x, r.b.x),
      Math.max(r.a.x, r.b.x),
      Math.min(r.a.z, r.b.z),
      Math.max(r.a.z, r.b.z),
      r.width,
    ),
  );
  const nearHighways = highways.filter((p) => near(p.minX, p.maxX, p.minZ, p.maxZ, p.hw.width));
  const blocked = (c: ColumnInstance): boolean =>
    approachPierBlocksRoad(c, nearRoads) || pierBlocksHighway(c, nearHighways);
  // 경간이 수로보다 넓으면 강 교각이 물 밖에 설 수 있다.
  const placed: number[] = [];
  for (const s of pierStations(b, f)) {
    const p = bridgePoint(f, s, 0, 0);
    const column = { x: p[0], z: p[2], y0: -8, y1: topAt(s), w, d, rotY, owner: b.id };
    if (blocked(column)) continue;
    parts.columns.push(column);
    placed.push(s);
  }
  const ground = approachStations(f);
  const isl = spanList(b, f, placed).find((sp) => sp.island);
  if (isl) {
    const k = Math.ceil((isl.s1 - isl.s0) / ISLAND_BAY);
    ground.push(...interior(isl.s0, isl.s1, k));
  }
  for (const s of ground) {
    const p = bridgePoint(f, s, 0, 0);
    const foot = surfaceHeight(p[0], p[2]);
    const top = deckYAt(b, f, s) - DECK_THICKNESS;
    if (top - foot < MIN_PIER_H) continue;
    const column = {
      x: p[0],
      z: p[2],
      y0: foot - 1,
      y1: top,
      w: b.width * 0.55,
      d: 1.8,
      rotY,
      owner: b.id,
    };
    if (!blocked(column)) parts.columns.push(column);
  }
  return placed;
}

export function buildPierWashes(
  f: BridgeFrame,
  parts: BridgeParts,
  stations: readonly number[],
  pierW: number,
  pierD: number,
  topY: number | ((s: number) => number),
  color: (s: number) => { wash: RGB; strip: RGB },
): void {
  const waterY = RIVER.waterY;
  for (const s0 of stations) {
    const top = typeof topY === 'number' ? topY : topY(s0);
    if (top - waterY < 2) continue;
    const { wash, strip } = color(s0);
    for (const sgn of [-1, 1] as const) {
      const s = s0 + sgn * (pierD / 2 + 0.06);
      const w = pierW * 0.29;
      const p = (l: number, y: number): V3 => bridgePoint(f, s, l, y);
      const n: V3 = [f.u[0] * sgn, 0, f.u[2] * sgn];
      const cols = [-1, -0.6, 0.6, 1];
      const colK = [0, 1, 1, 0];
      const rows = [waterY, waterY + (top - waterY) * 0.35, top];
      const rowK = [1, 0.3, 0];
      const base = parts.wash.vertexCount;
      for (const [ri, y] of rows.entries()) {
        for (const [ci, k] of cols.entries()) {
          const m = (rowK[ri] ?? 0) * (colK[ci] ?? 0);
          const col: RGB = [wash[0] * m, wash[1] * m, wash[2] * m];
          parts.wash.vertex(p(-sgn * k * w, y), n, col);
        }
      }
      for (let r = 0; r < rows.length - 1; r++) {
        for (let k = 0; k < cols.length - 1; k++) {
          const a = base + r * cols.length + k;
          const d = a + cols.length;
          parts.wash.tri(a, a + 1, d + 1);
          parts.wash.tri(a, d + 1, d);
        }
      }
      parts.glow.beam(p(-w, waterY + 0.4), p(w, waterY + 0.4), 0.25, 0.25, strip);
    }
  }
}

// 섬(선유도) 근처 교각은 섬 색, 나머지는 cyan.
export function islandWashColor(
  b: Bridge,
  f: BridgeFrame,
  c: InfraColors,
): (s: number) => { wash: RGB; strip: RGB } {
  return (s) => {
    if (b.island) {
      for (const k of [-40, 0, 40]) {
        const p = bridgePoint(f, s + k, 0, 0);
        if (islandAt(p[0], p[2])?.id === b.island)
          return { wash: c.islandWash, strip: c.islandStrip };
      }
    }
    return { wash: c.uplight, strip: c.uplightStrip };
  };
}
