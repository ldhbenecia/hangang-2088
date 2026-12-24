// 실제 다리는 구조 형식과 위치만 따르고 비율과 장식은 창작이다(SEOUL.md 3.3).
import { RIVER, type Bridge, type Road } from '../city/layout';
import { buildArch, buildDeckArch, buildTiedArch } from './bridgeArches';
import { buildCableStayed } from './bridgeCable';
import {
  ABUT,
  bridgeFrame,
  bridgePoint,
  bridgeShape,
  buildPierWashes,
  islandRange,
  islandWashColor,
  deckYAt,
  lowerDeckY,
  pushPiers,
  type BridgeBuilder,
  type BridgeFrame,
  type BridgeParts,
  type BridgeShape,
  bridgeS,
} from './bridgeFrame';
import { buildTruss } from './bridgeTrusses';
import type { InfraColors } from './colors';
import type { HwPath } from './highways';
import { DiscardMeshData, MeshData, framesAlong, type Frame, type RGB, type V3 } from './mesh';
import {
  GUIDE_TOP,
  PORTAL_LEN,
  TRACK_CUT,
  buildGuideway,
  buildPortal,
  buildStation,
  buildTubes,
  stationS,
  STATION_LEN,
  tubeLanes,
  tubeSegments,
  type StationPlan,
} from './maglev';
import type { InfraParts } from './parts';
import { buildGantry, buildPierRetrofit } from './retrofit';
import {
  DECK_THICKNESS,
  boxEdges,
  laneOffsets,
  markingLines,
  openBoxEdges,
  slabEdges,
  slabLoop,
} from './profile';

export * from './bridgeFrame';

export const railOnly = (b: Bridge): boolean => b.motif === 'railTruss';

const TRACK_BED = 8; // 도로교 가운데 복선 노반 폭(m)

function deckPath(f: BridgeFrame, from: number, to: number, y: (s: number) => number): V3[] {
  // 경사 꺾임점 몇 cm 옆에 6 m 지점이 있으면 면이 뒤집힌 얇은 링이 생겨 꺾임점을 우선한다.
  const r = (s: number): number => Math.round(s * 1000) / 1000;
  const breaks = [from, to, ...[-f.spanHalf, f.spanHalf].filter((k) => k > from && k < to)];
  const stations = new Set<number>(breaks.map(r));
  for (let s = Math.ceil(from / 6) * 6; s < to; s += 6) {
    if (breaks.every((k) => Math.abs(s - k) >= 1 || r(s) === r(k))) stations.add(r(s));
  }
  return [...stations].sort((p, q) => p - q).map((s) => bridgePoint(f, s, 0, y(s)));
}

const BED_TOP = 0.3; // 노면 위 가운데 노반 높이(m)
interface DeckUse {
  width: number;
  lanes: number;
  tracks: 'none' | 'center' | 'all';
}

function buildDeck(
  f: BridgeFrame,
  parts: BridgeParts,
  c: InfraColors,
  from: number,
  to: number,
  y: (s: number) => number,
  railColor: RGB,
  use: DeckUse,
  tubeKeepOut: readonly (readonly [number, number])[] | false = false,
): void {
  const pts = deckPath(f, from, to, y);
  const frames = framesAlong(pts);
  const half = use.width / 2;
  parts.concrete.sweep(frames, slabEdges(use.width, c));
  const loop = slabLoop(use.width);
  parts.concrete.cap(frames[0] as Frame, loop, c.concrete, -1);
  parts.concrete.cap(frames[frames.length - 1] as Frame, loop, c.concrete, 1);
  for (const sgn of [-1, 1] as const) {
    const lo = sgn === 1 ? half - 0.45 : -half;
    parts.concrete.sweep(frames, boxEdges(lo, lo + 0.45, -0.02, 0.5, c.concrete));
    const rl = sgn * (half - 0.2);
    parts.detail.steel.sweep(frames, boxEdges(rl - 0.08, rl + 0.08, 1.05, 1.2, railColor));
  }
  for (let s = Math.ceil(from / 6) * 6; s <= to; s += 6) {
    for (const sgn of [-1, 1] as const) {
      const l = sgn * (half - 0.2);
      const yy = y(s);
      parts.detail.steel.beam(
        bridgePoint(f, s, l, yy + 0.5),
        bridgePoint(f, s, l, yy + 1.06),
        0.1,
        0.1,
        railColor,
      );
    }
  }
  const tracks = trackCenters(use);
  if (use.tracks === 'center') {
    const b = TRACK_BED / 2;
    parts.concrete.sweep(frames, openBoxEdges(-b, b, -0.02, BED_TOP, c.underside));
  }
  for (const t of tracks) buildGuideway(f, parts, c, frames, t, from, to, y);
  if (tubeKeepOut) {
    const lanes = tubeLanes(tracks, use.tracks === 'center');
    const segments = tubeSegments(f, tubeKeepOut);
    buildTubes(f, parts, c, lanes, segments, (s0, s1) => framesAlong(deckPath(f, s0, s1, y)), y);
  }
  if (use.tracks === 'all') return;
  for (const road of deckRoads(use)) {
    for (const line of markingLines(road)) {
      const color = line.yellow ? c.paintYellow : c.paintWhite;
      const l = road.off + line.l;
      const edge = [{ a: [l - 0.075, 0.02] as const, b: [l + 0.075, 0.02] as const, color }];
      if (!line.dashed) {
        parts.detail.markings.sweep(frames, edge);
        continue;
      }
      for (let s = from + 4; s + 6 < to; s += 15) {
        parts.detail.markings.sweep(
          framesAlong([s, s + 3, s + 6].map((k) => bridgePoint(f, k, 0, y(k)))),
          edge,
        );
      }
    }
  }
}

export function trackCenters(use: DeckUse): number[] {
  if (use.tracks === 'center') return [-TRACK_BED / 4, TRACK_BED / 4];
  if (use.tracks === 'none') return [];
  const n = Math.max(1, Math.round(use.lanes));
  return Array.from({ length: n }, (_, i) => -use.width / 2 + (use.width * (i + 0.5)) / n);
}

interface DeckRoad {
  off: number; // m, 상판 중심선에서 이 차도 중심까지(a → b의 오른쪽이 +)
  width: number;
  lanes: number;
  kind: 'ramp' | 'elevated';
}

// 가운데 노반으로 나뉜 양쪽은 일방통행이라 'ramp'로 차선을 긋는다.
function deckRoads(use: DeckUse): DeckRoad[] {
  if (use.tracks === 'all') return [];
  if (use.tracks === 'none')
    return [{ off: 0, width: use.width, lanes: use.lanes, kind: 'elevated' }];
  const w = (use.width - TRACK_BED) / 2;
  return [-1, 1].map((sgn) => ({
    off: sgn * (TRACK_BED / 2 + w / 2),
    width: w,
    lanes: Math.max(1, Math.floor(use.lanes / 2)),
    kind: 'ramp',
  }));
}

// 위층 차선 중심(a → b의 오른쪽 +, m). 차는 +쪽을 a → b로, -쪽을 b → a로 달린다
export function bridgeLanes(b: Bridge): number[] {
  return deckRoads(upperUse(b))
    .flatMap((r) => laneOffsets(r).map((o) => r.off + o))
    .sort((p, q) => p - q);
}

function upperUse(b: Bridge): DeckUse {
  if (railOnly(b)) return { width: b.width, lanes: b.lanes, tracks: 'all' };
  // 철도 복층교는 열차가 아래층으로 다닌다.
  const center = b.rail && bridgeShape(b) !== 'doubleDeck' && b.width >= TRACK_BED + 12;
  return { width: b.width, lanes: b.lanes, tracks: center ? 'center' : 'none' };
}

export function lowerUse(b: Bridge): DeckUse {
  if (b.rail) return { width: Math.min(b.width, 12), lanes: 2, tracks: 'all' };
  const width = Math.min(b.width, 18);
  return { width, lanes: Math.max(2, Math.min(b.lanes, 4)), tracks: 'none' };
}

export const LOW_PORTAL = 9.5; // m, 아래층 터널이 교대 벽에서 강 쪽으로 나온 길이. 뭍 쪽은 올림픽대로가 막아 교대를 더 깊게 하지 못한다

function buildAbutments(
  b: Bridge,
  f: BridgeFrame,
  parts: BridgeParts,
  c: InfraColors,
  portal?: { y: number; width: number },
): void {
  for (const sgn of [-1, 1] as const) {
    const s0 = sgn * f.spanHalf;
    const s1 = sgn * (f.spanHalf + ABUT);
    const top = deckYAt(b, f, s0) - DECK_THICKNESS - 0.1;
    const bottom = -3;
    const yc = (top + bottom) / 2;
    parts.concrete.beam(
      bridgePoint(f, s0, 0, yc),
      bridgePoint(f, s1, 0, yc),
      b.width + 1.5,
      top - bottom,
      c.concrete,
      f.v,
    );
    if (portal !== undefined) {
      const s = s0 - sgn * 0.05;
      const w = portal.width / 2 - 1;
      const p = (l: number, yy: number): V3 => bridgePoint(f, s, l, yy);
      const y0 = portal.y;
      const y1 = Math.min(top - 0.6, portal.y + 4.6);
      if (y1 - y0 < 0.5) continue;
      if (sgn === -1) parts.concrete.quad(p(w, y0), p(-w, y0), p(-w, y1), p(w, y1), c.underside);
      else parts.concrete.quad(p(-w, y0), p(w, y0), p(w, y1), p(-w, y1), c.underside);
    }
  }
}

const LOW_WATER_GAP = 6; // 수면과 이보다 가까운 아래층(잠수교)은 배가 지나게 가운데를 높인다(m)
const LOWER_HUMP = 4; // m
const LOWER_HEADROOM = 5; // 아래층 난간 위로 위층 데크까지 여유(m)

export function lowerDeckAt(b: Bridge, f: BridgeFrame, lowY: number, s: number): number {
  if (lowY - RIVER.waterY >= LOW_WATER_GAP) return lowY;
  const room = b.deckY - DECK_THICKNESS - LOWER_HEADROOM - 1.2 - lowY;
  const hump = Math.max(0, Math.min(LOWER_HUMP, room));
  const k = Math.abs(s) / (f.spanHalf * 0.36);
  if (k >= 1) return lowY;
  if (k <= 0.5) return lowY + hump;
  return lowY + hump * (0.5 + 0.5 * Math.cos((Math.PI * (k - 0.5)) / 0.5));
}

// 위층을 받치는 아래층 기둥: 아래층 노면에서 위층 바닥까지
export function lowerPosts(
  b: Bridge,
  f: BridgeFrame,
  lowY: number,
): { s: number; l: number; y0: number; y1: number }[] {
  const half = lowerUse(b).width / 2;
  const y1 = b.deckY - DECK_THICKNESS;
  const out: { s: number; l: number; y0: number; y1: number }[] = [];
  for (let s = -f.spanHalf + 5; s < f.spanHalf; s += 10) {
    const y0 = lowerDeckAt(b, f, lowY, s);
    if (y1 - y0 < 1.7) continue;
    for (const sgn of [-1, 1] as const) out.push({ s, l: sgn * (half - 0.7), y0, y1 });
  }
  return out;
}

function buildLowerDeck(
  b: Bridge,
  f: BridgeFrame,
  parts: BridgeParts,
  c: InfraColors,
  lowY: number,
): void {
  const h = f.spanHalf;
  const use = lowerUse(b);
  const half = use.width / 2;
  const y = (s: number): number => lowerDeckAt(b, f, lowY, s);
  buildDeck(f, parts, c, -h - ABUT / 2, h + ABUT / 2, y, c.steel, use);
  for (const q of lowerPosts(b, f, lowY)) {
    parts.steel.beam(
      bridgePoint(f, q.s, q.l, q.y0),
      bridgePoint(f, q.s, q.l, q.y1),
      0.8,
      0.8,
      c.steel,
    );
  }
  if (b.motif === 'fountain') {
    for (let s = -h; s <= h; s += 8) {
      parts.points.push({
        p: bridgePoint(f, s, 0, y(s) + 0.12),
        size: [0.35, 0.12, 0.35],
        rotY: 0,
        color: c.laneLamp,
      });
    }
    return;
  }
  if (b.motif === 'subwayDeck') {
    // 아래층 열차 창 불빛은 neon 모듈이 그린다.
    const upper = framesAlong([-h, 0, h].map((s) => bridgePoint(f, s, 0, b.deckY)));
    for (const sgn of [-1, 1] as const) {
      const l0 = sgn === 1 ? b.width / 2 : -b.width / 2 - 0.06;
      parts.glow.sweep(upper, boxEdges(l0, l0 + 0.06, -0.55, -0.3, c.deckBand));
    }
    return;
  }
  const lowFrames = framesAlong(deckPath(f, -h, h, y));
  for (const sgn of [-1, 1] as const) {
    const l0 = sgn === 1 ? half : -half - 0.06;
    parts.glow.sweep(lowFrames, boxEdges(l0, l0 + 0.06, -0.62, -0.32, c.lowerDeckBand));
  }
}

const HAUNCH = 3.8; // 받침 위 거더 깊이(m)
const GIRDER_DEPTH = 1.6; // 경간 가운데 거더 깊이(m)
const HAUNCH_LEN = 28; // 받침 한쪽 헌치 길이(m)

function buildBoxGirder(
  b: Bridge,
  f: BridgeFrame,
  parts: BridgeParts,
  c: InfraColors,
  supports: readonly number[],
): void {
  const h = f.spanHalf;
  const top = b.deckY - DECK_THICKNESS + 0.05;
  const most = top - (RIVER.waterY + 1);
  if (most < 0.5) return;
  const depth = (s: number): number => {
    let k = 0;
    for (const p of [-h, ...supports, h]) k = Math.max(k, 1 - Math.abs(s - p) / HAUNCH_LEN);
    return Math.min(most, GIRDER_DEPTH + (HAUNCH - GIRDER_DEPTH) * k * k);
  };
  const w = b.width * 0.27;
  const stations = new Set<number>([-h, h, ...supports]);
  for (let s = -h; s < h; s += 6) stations.add(s);
  for (const p of supports) for (const d of [-HAUNCH_LEN, HAUNCH_LEN]) stations.add(p + d);
  const list = [...stations].filter((s) => s >= -h && s <= h).sort((p, q) => p - q);
  for (let i = 0; i < list.length - 1; i++) {
    const s0 = list[i] as number;
    const s1 = list[i + 1] as number;
    if (s1 - s0 < 0.2) continue;
    const P = (s: number, l: number, yy: number): V3 => bridgePoint(f, s, l, yy);
    const b0 = top - depth(s0);
    const b1 = top - depth(s1);
    // 윗면은 슬래브에 가려 그리지 않는다.
    parts.concrete.quad(P(s0, w, top), P(s0, w, b0), P(s1, w, b1), P(s1, w, top), c.underside);
    parts.concrete.quad(P(s0, -w, top), P(s1, -w, top), P(s1, -w, b1), P(s0, -w, b0), c.underside);
    parts.concrete.quad(P(s0, -w, b0), P(s1, -w, b1), P(s1, w, b1), P(s0, w, b0), c.underside);
  }
}

const buildGirder: BridgeBuilder = (b, f, parts, c, obstacles) => {
  const pierW = Math.max(4, Math.min(b.width - 4, lowerUse(b).width + 4));
  const pierD = 3.5;
  const low = lowerDeckY(b);
  const top = (s: number): number =>
    (low === undefined ? b.deckY : lowerDeckAt(b, f, low, s)) - DECK_THICKNESS;
  const stations = pushPiers(b, f, parts, top, pierW, pierD, obstacles);
  if (low === undefined) buildBoxGirder(b, f, parts, c, stations);
  // 분수(neon)가 주인공이라 교각 조명을 두지 않는다.
  if (b.motif === 'fountain') return;
  buildPierWashes(f, parts, stations, pierW, pierD, (s) => top(s) - 0.2, islandWashColor(b, f, c));
};

export function railTracks(b: Bridge): V3[][] {
  const f = bridgeFrame(b);
  const out: V3[][] = [];
  const add = (use: DeckUse, from: number, to: number, y: (s: number) => number): void => {
    if (use.tracks === 'none') return;
    const path = deckPath(f, from, to, y);
    const top = GUIDE_TOP;
    for (const t of trackCenters(use)) {
      out.push(
        path.map((p): V3 => {
          return bridgePoint(f, bridgeS(f, p[0], p[2]), t, p[1] + top);
        }),
      );
    }
  };
  add(upperUse(b), f.landA + TRACK_CUT, f.landB - TRACK_CUT, (s) => deckYAt(b, f, s));
  const low = lowerDeckY(b);
  if (low !== undefined) {
    const h = f.spanHalf + ABUT - TRACK_CUT + 1;
    add(lowerUse(b), -h, h, (s) => lowerDeckAt(b, f, low, s));
  }
  return out;
}

// 선로를 따라 첫 점에서 역 가운데까지의 거리(m)
export function trackStops(b: Bridge, points: readonly V3[]): number[] {
  const f = bridgeFrame(b);
  const at = stationPlan(b, f)?.plan.s;
  if (at === undefined) return [];
  let len = 0;
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1] as V3;
    const q = points[i] as V3;
    const d = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
    const s0 = bridgeS(f, p[0], p[2]);
    const s1 = bridgeS(f, q[0], q[2]);
    if (s0 !== s1 && (at - s0) * (at - s1) <= 0) return [len + (d * (at - s0)) / (s1 - s0)];
    len += d;
  }
  return [];
}

const NOZZLE_DROP = 0.3; // 바깥 면에서 노면 아래(m)

export function fountainNozzles(b: Bridge): { a: V3; b: V3; outward: V3 }[] {
  if (b.motif !== 'fountain') return [];
  const f = bridgeFrame(b);
  const h = f.spanHalf;
  return ([-1, 1] as const).map((sgn) => {
    const l = sgn * (b.width / 2 + 0.05);
    return {
      a: bridgePoint(f, -h, l, b.deckY - NOZZLE_DROP),
      b: bridgePoint(f, h, l, b.deckY - NOZZLE_DROP),
      outward: [f.v[0] * sgn, 0, f.v[2] * sgn],
    };
  });
}

const BUILDERS: Record<BridgeShape, BridgeBuilder> = {
  arch: buildArch,
  truss: buildTruss,
  doubleDeck: buildGirder,
  girder: buildGirder,
  deckArch: buildDeckArch,
  tiedArch: buildTiedArch,
  cableStayed: buildCableStayed,
};

// 동호대교는 두 선로가 너무 붙어 있어 역이 없다.
export function stationPlan(
  b: Bridge,
  f: BridgeFrame,
): { plan: StationPlan; y: number } | undefined {
  const s = stationS(b, f);
  if (railOnly(b)) {
    const H = b.structureH > 0 ? b.structureH : 10;
    const half = b.width / 2;
    return {
      y: b.deckY,
      plan: {
        s,
        platforms: trackCenters(upperUse(b)).map((t) => ({ l: t + Math.sign(t) * 3.6, half: 1.6 })),
        canopy: { y: H + 1.2, half: half + 1.5 },
        cores: [-(half + 3), half + 3],
      },
    };
  }
  const low = lowerDeckY(b);
  if (!b.rail || low === undefined) return undefined;
  const tracks = trackCenters(lowerUse(b));
  const mid = (Math.min(...tracks) + Math.max(...tracks)) / 2;
  return {
    y: lowerDeckAt(b, f, low, s),
    plan: {
      s,
      platforms: [{ l: mid, half: 1.2 }],
      cores: [mid],
      coreSize: 2.4,
      coreS: s,
      coreTop: deckYAt(b, f, s) - DECK_THICKNESS - 0.3 - lowerDeckAt(b, f, low, s),
    },
  };
}

export function tubeKeepOut(b: Bridge, f: BridgeFrame): [number, number][] {
  const out: [number, number][] = [];
  const isl = islandRange(b, f);
  if (isl) out.push([isl.s0, isl.s1]);
  const st = railOnly(b) ? stationPlan(b, f) : undefined;
  if (st) out.push([st.plan.s - STATION_LEN / 2 - 3, st.plan.s + STATION_LEN / 2 + 3]);
  return out;
}

// withDetail이 false면 세부 부품을 아예 만들지 않는다(품질 'ci').
export function buildBridge(
  b: Bridge,
  out: InfraParts,
  c: InfraColors,
  roads: readonly Road[] = [],
  highways: readonly HwPath[] = [],
  withDetail = true,
): BridgeFrame {
  const f = bridgeFrame(b);
  const sink = (): MeshData => (withDetail ? new MeshData() : new DiscardMeshData());
  const detail = { steel: sink(), glow: sink(), markings: sink() };
  if (withDetail) {
    const deck = [
      bridgePoint(f, f.landA, 0, b.deckY),
      bridgePoint(f, f.landB, 0, b.deckY),
    ] as const;
    out.bridgeDetail.push({ id: b.id, deck, ...detail });
  }
  const parts: BridgeParts = { ...out, detail };
  const shape = bridgeShape(b);
  const lowY = lowerDeckY(b);
  const deckY = (s: number): number => deckYAt(b, f, s);
  const rail = shape === 'arch' || shape === 'tiedArch' ? c.archSteel : c.steel;
  buildDeck(f, parts, c, f.landA, f.landB, deckY, rail, upperUse(b), tubeKeepOut(b, f));
  buildAbutments(
    b,
    f,
    parts,
    c,
    lowY === undefined ? undefined : { y: lowY, width: lowerUse(b).width },
  );
  if (lowY !== undefined) buildLowerDeck(b, f, parts, c, lowY);
  BUILDERS[shape](b, f, parts, c, { roads, highways });
  const tracks = trackCenters(upperUse(b));
  if (tracks.length > 0)
    for (const land of [f.landA, f.landB])
      buildPortal(f, parts, c, tracks, land, PORTAL_LEN, deckY);
  if (lowY !== undefined && b.rail)
    for (const sgn of [-1, 1])
      buildPortal(
        f,
        parts,
        c,
        trackCenters(lowerUse(b)),
        sgn * (f.spanHalf + 0.2),
        LOW_PORTAL + 0.2,
        (s) => lowerDeckAt(b, f, lowY, s),
        b.deckY - DECK_THICKNESS,
      );
  const station = stationPlan(b, f);
  if (station) buildStation(f, parts, c, station.plan, station.y);
  buildPierRetrofit(b, parts, c);
  buildGantry(b, f, parts, c);
  return f;
}
