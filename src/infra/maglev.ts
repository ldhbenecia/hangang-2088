import { RIVER, type Bridge } from '../city/layout';
import {
  bridgePoint,
  islandRange,
  pierStations,
  type BridgeFrame,
  type BridgeParts,
} from './bridgeFrame';
import type { InfraColors } from './colors';
import type { Frame, ProfileEdge, V3 } from './mesh';
import { boxEdges } from './profile';

export const GUIDE_TOP = 1.4; // 노면 위(m), neon 열차가 이 높이로 달린다(InfraApi.railTracks)
const FLANGE = { half: 0.7, depth: 0.25 } as const;
const WEB = { half: 0.3, bottom: 0.55 } as const;
const PEDESTAL_BAY = 9;

const TUBE_RISE = 3.7; // 가이드웨이 위 튜브 높이(m), 열차 높이 3.4 m
const TUBE_SEG = 42; // m
const TUBE_GAP = 18; // m
const TUBE_FACETS = 10;
const RING_BAY = 7; // m

export const STATION_LEN = 64; // m
const CANOPY_STRIP = 5;
const CANOPY_GAP = 0.9;
const CANOPY_RISE = 1.8;
const PLATFORM_TOP = GUIDE_TOP - 0.2;

export function buildGuideway(
  f: BridgeFrame,
  parts: BridgeParts,
  c: InfraColors,
  frames: readonly Frame[],
  t: number,
  from: number,
  to: number,
  y: (s: number) => number,
): void {
  const top = GUIDE_TOP;
  parts.steel.sweep(
    frames,
    boxEdges(t - FLANGE.half, t + FLANGE.half, top - FLANGE.depth, top, c.guideway),
  );
  parts.steel.sweep(
    frames,
    boxEdges(t - WEB.half, t + WEB.half, WEB.bottom, top - FLANGE.depth, c.guideway),
  );
  for (const sgn of [-1, 1] as const) {
    const l = t + sgn * (FLANGE.half + 0.02);
    parts.glow.sweep(frames, boxEdges(l - 0.025, l + 0.025, top - 0.17, top - 0.06, c.guideLine));
  }
  for (let s = Math.ceil((from + 2) / PEDESTAL_BAY) * PEDESTAL_BAY; s < to - 2; s += PEDESTAL_BAY) {
    const yy = y(s);
    parts.steel.beam(
      bridgePoint(f, s, t, yy),
      bridgePoint(f, s, t, yy + WEB.bottom + 0.05),
      0.9,
      0.5,
      c.concrete,
      f.u,
    );
  }
}

function archPoints(l: number, half: number, rise: number): (readonly [number, number])[] {
  return Array.from({ length: TUBE_FACETS + 1 }, (_, k) => {
    const a = (Math.PI * k) / TUBE_FACETS;
    return [l + half * Math.cos(a), 0.2 + (rise - 0.2) * Math.sin(a)] as const;
  });
}

export function tubeLanes(
  tracks: readonly number[],
  shared: boolean,
): { l: number; half: number }[] {
  if (tracks.length === 0) return [];
  if (shared) {
    const lo = Math.min(...tracks);
    const hi = Math.max(...tracks);
    return [{ l: (lo + hi) / 2, half: (hi - lo) / 2 + 1.9 }];
  }
  return tracks.map((l) => ({ l, half: 2.4 }));
}

const MIN_TUBE = 12; // 섬이나 역을 잘라낸 뒤 남길 최소 튜브 길이(m)

// 열차가 서는 곳(섬 정거장, 역)은 튜브 없이 연다.
export function tubeSegments(
  f: BridgeFrame,
  keepOut: readonly (readonly [number, number])[] = [],
): [number, number][] {
  const out: [number, number][] = [];
  const end = f.spanHalf - 14;
  const n = Math.max(0, Math.floor((2 * end + TUBE_GAP) / (TUBE_SEG + TUBE_GAP)));
  const used = n * TUBE_SEG + (n - 1) * TUBE_GAP;
  for (let i = 0; i < n; i++) {
    const a = -used / 2 + i * (TUBE_SEG + TUBE_GAP);
    let pieces: [number, number][] = [[a, a + TUBE_SEG]];
    for (const [k0, k1] of keepOut) {
      pieces = pieces.flatMap(([p0, p1]): [number, number][] => {
        if (k1 <= p0 || k0 >= p1) return [[p0, p1]];
        const left: [number, number][] = k0 > p0 ? [[p0, k0]] : [];
        const right: [number, number][] = k1 < p1 ? [[k1, p1]] : [];
        return [...left, ...right];
      });
    }
    out.push(...pieces.filter(([p0, p1]) => p1 - p0 >= MIN_TUBE));
  }
  return out;
}

export function buildTubes(
  f: BridgeFrame,
  parts: BridgeParts,
  c: InfraColors,
  lanes: readonly { l: number; half: number }[],
  segments: readonly (readonly [number, number])[],
  segFrames: (s0: number, s1: number) => Frame[],
  y: (s: number) => number,
): void {
  const rise = GUIDE_TOP + TUBE_RISE;
  for (const [s0, s1] of segments) {
    const frames = segFrames(s0, s1);
    for (const lane of lanes) {
      const pts = archPoints(lane.l, lane.half, rise);
      const shell: ProfileEdge[] = pts
        .slice(0, -1)
        .map((a, i) => ({ a, b: pts[i + 1] as readonly [number, number], color: c.tubeGlass }));
      parts.tube.sweep(frames, shell);
      const n = Math.floor((s1 - s0) / RING_BAY - 0.5);
      const rings = [s0, ...Array.from({ length: n }, (_, k) => s0 + (k + 1) * RING_BAY), s1];
      rings.forEach((at, i) => {
        const edge = i === 0 || i === rings.length - 1;
        const mesh = edge ? parts.glow : parts.detail.glow;
        const yy = y(at);
        for (let k = 0; k < pts.length - 1; k++) {
          const a = pts[k] as readonly [number, number];
          const b = pts[k + 1] as readonly [number, number];
          mesh.beam(
            bridgePoint(f, at, a[0], yy + a[1]),
            bridgePoint(f, at, b[0], yy + b[1]),
            0.12,
            0.12,
            edge ? c.tubeRing : c.tubeRingFine,
            f.u,
          );
        }
      });
    }
  }
}

// 선로 끝의 터널. 열차는 이 안에서만 나타나고 사라진다(neon/trains.ts의 fade)
export const PORTAL_LEN = 27; // m, 한 량(16 m)이 다 들어온 뒤 사라지는 거리까지
export const TRACK_CUT = 8; // m, 량의 앞부분이 뒷벽을 뚫지 않게 열차 경로를 먼저 끝낸다
const PORTAL_WALL = 0.5;
const PORTAL_CLEAR = 2.1; // m, 선로 중심에서 벽 안쪽까지
export const PORTAL_TOP = GUIDE_TOP + 4.1;

export function buildPortal(
  f: BridgeFrame,
  parts: BridgeParts,
  c: InfraColors,
  tracks: readonly number[],
  land: number,
  length: number,
  y: (s: number) => number,
  ceiling = Infinity, // 위층 상판 밑면
): void {
  const sgn = Math.sign(land);
  const mouth = land - sgn * length;
  const floor = Math.min(y(mouth), y(land));
  const roof = Math.min(y(mouth) + PORTAL_TOP, ceiling - 0.65);
  const P = (s: number, l: number, yy: number): V3 => bridgePoint(f, s, l, yy);
  const wallMid = (floor + roof) / 2;
  const half = PORTAL_CLEAR + PORTAL_WALL;
  const lo = Math.min(...tracks) - half;
  const hi = Math.max(...tracks) + half;
  const paired = hi - lo < tracks.length * 2 * half; // 두 선로가 붙은 다리는 가운데 벽이 없다
  const walls = paired
    ? [lo + PORTAL_WALL / 2, hi - PORTAL_WALL / 2]
    : tracks.flatMap((t) => [t - half + PORTAL_WALL / 2, t + half - PORTAL_WALL / 2]);
  for (const l of walls)
    parts.concrete.beam(
      P(mouth, l, wallMid),
      P(land, l, wallMid),
      PORTAL_WALL,
      roof - floor,
      c.concrete,
      f.v,
    );
  const mid = (lo + hi) / 2;
  parts.concrete.beam(
    P(mouth - sgn * 0.8, mid, roof + 0.3),
    P(land, mid, roof + 0.3),
    hi - lo + 0.8,
    0.6,
    c.concrete,
    f.v,
  );
  parts.concrete.beam(
    P(land - sgn * PORTAL_WALL, mid, wallMid),
    P(land, mid, wallMid),
    hi - lo,
    roof - floor,
    c.underside,
    f.v,
  );
  parts.glow.beam(
    P(mouth - sgn * 0.86, lo, roof + 0.12),
    P(mouth - sgn * 0.86, hi, roof + 0.12),
    0.1,
    0.14,
    c.canopyLine,
    f.u,
  );
  for (const l of [lo - 0.42, hi + 0.42])
    parts.glow.beam(
      P(mouth - sgn * 0.8, l, roof + 0.3),
      P(land, l, roof + 0.3),
      0.08,
      0.12,
      c.canopyLine,
      f.v,
    );
}

export interface StationPlan {
  s: number;
  platforms: { l: number; half: number }[];
  canopy?: { y: number; half: number }; // 위층 데크 아래에서는 없다
  cores: number[]; // 엘리베이터 코어의 가로 위치
  coreTop?: number; // 위층 데크가 있을 때 코어 꼭대기
  coreSize?: number; // m
  coreS?: number; // 기본은 승강장 끝
}

// 섬이 없으면 경간 한가운데에 두어 코어가 교각에 닿지 않게 한다.
export function stationS(b: Bridge, f: BridgeFrame): number {
  const isl = islandRange(b, f);
  if (isl) return (isl.s0 + isl.s1) / 2;
  const ends = [-f.spanHalf, ...pierStations(b, f), f.spanHalf];
  const target = f.spanHalf * 0.3;
  let best = 0;
  for (let i = 0; i + 1 < ends.length; i++) {
    const mid = ((ends[i] as number) + (ends[i + 1] as number)) / 2;
    if (Math.abs(mid - target) < Math.abs(best - target)) best = mid;
  }
  return best;
}

export function buildStation(
  f: BridgeFrame,
  parts: BridgeParts,
  c: InfraColors,
  plan: StationPlan,
  deckY: number,
): void {
  const s0 = plan.s - STATION_LEN / 2;
  const s1 = plan.s + STATION_LEN / 2;
  const P = (s: number, l: number, yy: number): V3 => bridgePoint(f, s, l, deckY + yy);
  for (const p of plan.platforms) {
    parts.concrete.beam(
      P(s0, p.l, PLATFORM_TOP / 2),
      P(s1, p.l, PLATFORM_TOP / 2),
      2 * p.half,
      PLATFORM_TOP,
      c.concrete,
      f.v,
    );
    for (const sgn of [-1, 1] as const) {
      const l = p.l + sgn * (p.half - 0.15);
      parts.glow.beam(
        P(s0, l, PLATFORM_TOP + 0.03),
        P(s1, l, PLATFORM_TOP + 0.03),
        0.1,
        0.05,
        c.platformEdge,
        f.v,
      );
    }
  }
  const cv = plan.canopy;
  if (cv) {
    const half = cv.half;
    const n = Math.max(3, Math.round((2 * half) / (CANOPY_STRIP + CANOPY_GAP)));
    const pitch = (2 * half) / n;
    const vault = (l: number): number => cv.y + CANOPY_RISE * (1 - (l / half) ** 2);
    for (let k = 0; k < n; k++) {
      const l = -half + pitch * (k + 0.5);
      const yy = vault(l);
      parts.steel.beam(P(s0 - 3, l, yy), P(s1 + 3, l, yy), pitch - CANOPY_GAP, 0.35, c.canopy, f.v);
      if (k === 0) continue;
      const g = -half + pitch * k;
      parts.glow.beam(
        P(s0 - 2, g, vault(g) - 0.1),
        P(s1 + 2, g, vault(g) - 0.1),
        0.5,
        0.06,
        c.skylight,
        f.v,
      );
    }
    for (const sgn of [-1, 1] as const) {
      parts.glow.beam(
        P(s0 - 3, sgn * half, cv.y - 0.25),
        P(s1 + 3, sgn * half, cv.y - 0.25),
        0.12,
        0.12,
        c.canopyLine,
        f.v,
      );
      const s = plan.s + sgn * (STATION_LEN / 2 + 3);
      parts.glow.beam(
        P(s, -half, cv.y - 0.25),
        P(s, half, cv.y - 0.25),
        0.12,
        0.12,
        c.canopyLine,
        f.u,
      );
    }
    for (const p of plan.platforms) {
      for (let s = s0 + 6; s < s1; s += 13) {
        parts.steel.beam(P(s, p.l, PLATFORM_TOP), P(s, p.l, cv.y - 0.2), 0.35, 0.35, c.canopy, f.u);
      }
    }
  }
  const top = plan.coreTop ?? (cv ? cv.y : PLATFORM_TOP + 3.2) + 1.6;
  const bottom = RIVER.waterY - 1 - deckY;
  const s = plan.coreS ?? s1 - 4;
  const size = plan.coreSize ?? 3.4;
  const edge = size / 2 + 0.05;
  for (const l of plan.cores) {
    parts.steel.beam(P(s, l, bottom), P(s, l, top), size, size, c.coreGlass, f.v);
    const out = l + (l < 0 ? -edge : edge);
    for (const sgn of [-1, 1] as const) {
      parts.glow.beam(
        P(s + sgn * edge, out, bottom + 2),
        P(s + sgn * edge, out, top),
        0.12,
        0.12,
        c.coreLine,
        f.v,
      );
    }
    const near = plan.platforms.reduce((a, p) => (Math.abs(p.l - l) < Math.abs(a.l - l) ? p : a));
    if (Math.abs(near.l - l) > near.half + 1.7) {
      parts.steel.beam(
        P(s, near.l, PLATFORM_TOP - 0.2),
        P(s, l, PLATFORM_TOP - 0.2),
        2.6,
        0.4,
        c.canopy,
        f.u,
      );
    }
  }
}
