import { CITY, type Highway } from '../city/layout';
import type { InfraColors } from './colors';
import { framesAlong, frameAt, norm, type Frame, type V3 } from './mesh';
import { rotYForLateral, type InfraParts } from './parts';
import {
  BARRIER,
  DECK_THICKNESS,
  SOUND_WALL,
  barrierEdges,
  boxEdges,
  isDivided,
  markingLines,
  medianEdges,
  slabEdges,
  slabLoop,
} from './profile';
import {
  type DeckRing,
  type HwPath,
  isRaised,
  sparseRings,
  deckRings,
  runs,
  ringsCovering,
  portalEnd,
  AT_GRADE_THICKNESS,
} from './highwayPath';

export { deckRings, hwPath, visiblePoints, type DeckRing, type HwPath } from './highwayPath';

const DASH = 6; // m

const DASH_GAP = 9; // m

const PAINT_W = 0.15; // m

const PAINT_Y = 0.02; // 노면 위(m)

const framesOf = (rings: readonly DeckRing[]): Frame[] => rings.map((r) => r.f);

const barrierOk =
  (sgn: -1 | 1) =>
  (r: DeckRing): boolean =>
    sgn === -1 ? r.barrierL : r.barrierR;

const ringAt = (rings: readonly DeckRing[], s: number, length: number): DeckRing | undefined =>
  rings[Math.round((s / length) * (rings.length - 1))];

// 방음벽은 두 강변 고속도로의 도시 쪽에만 둔다(SEOUL.md 5.3).
function soundWallSide(hw: Highway): -1 | 0 | 1 {
  // 두 강변 고속도로는 모두 서에서 동으로 달리므로 왼쪽(l < 0)이 북쪽이다.
  if (hw.id === 'hw-river-north') return -1;
  return hw.id === 'hw-south' ? 1 : 0;
}

export interface LampGap {
  highway: string;
  s0: number; // m, 곡선 길이
  s1: number;
}

function buildHighway(
  path: HwPath,
  others: readonly HwPath[],
  parts: InfraParts,
  c: InfraColors,
  gap: LampGap | null,
): void {
  const { hw } = path;
  const [d0, d1] = path.drawn;
  const rings = deckRings(path, others).map((r, i) =>
    i >= d0 && i <= d1 ? r : { ...r, hidden: true, barrierL: false, barrierR: false },
  );
  const sparse = sparseRings(rings);
  const half = hw.width / 2;
  const thick = hw.kind === 'atGrade' ? AT_GRADE_THICKNESS : DECK_THICKNESS;
  const slab = slabEdges(hw.width, c, thick);
  const loop = slabLoop(hw.width, thick);

  for (const run of runs(sparse, (r) => !r.hidden)) {
    const frames = framesOf(run);
    parts.concrete.sweep(frames, slab);
    if (!hw.closed) {
      parts.concrete.cap(frames[0] as Frame, loop, c.concrete, -1);
      parts.concrete.cap(frames[frames.length - 1] as Frame, loop, c.concrete, 1);
    }
  }

  for (const sgn of [-1, 1] as const) {
    const edges = barrierEdges(sgn * half, sgn, c.concrete);
    for (const run of runs(sparse, barrierOk(sgn))) parts.concrete.sweep(framesOf(run), edges);
  }
  if (isDivided(hw)) {
    for (const run of runs(sparse, (r) => !r.hidden)) {
      parts.concrete.sweep(framesOf(run), medianEdges(c.concrete));
    }
  }

  const wall = soundWallSide(hw);
  if (wall !== 0) {
    const lo = wall * half;
    const li = wall * (half - SOUND_WALL.t);
    const [l0, l1] = lo < li ? [lo, li] : [li, lo];
    for (const run of runs(sparse, barrierOk(wall))) {
      const frames = framesOf(run);
      parts.concrete.sweep(frames, boxEdges(l0, l1, BARRIER.h - 0.05, SOUND_WALL.h, c.concrete));
      parts.glow.sweep(
        frames,
        boxEdges(l0 - 0.03, l1 + 0.03, SOUND_WALL.h, SOUND_WALL.h + 0.22, c.wallBand),
      );
    }
  }

  buildMarkings(path, rings, sparse, parts, c);
  if (isDivided(hw) && isRaised(hw)) {
    buildLamps(path, rings, parts, c, gap?.highway === hw.id ? gap : null);
  }
  if (isRaised(hw)) buildPortals(path, rings, parts, c);
}

const PORTAL = { depth: 30, above: 9, opening: 7 } as const; // m

// 내부순환로는 인왕산과 북악산 비탈의 터널 입구로 끝난다. 블록 뒤쪽은 비탈에 묻힌다.
function buildPortals(
  path: HwPath,
  rings: readonly DeckRing[],
  parts: InfraParts,
  c: InfraColors,
): void {
  const { hw } = path;
  const [d0, d1] = path.drawn;
  if (hw.closed || d1 < d0) return;
  for (const [i, j] of [
    [d0, d0 - 1],
    [d1, d1 + 1],
  ] as const) {
    const inside = rings[i];
    const outside = rings[j];
    if (!inside || !outside || !portalEnd(hw, outside.p)) continue;
    const dir = norm([outside.p[0] - inside.p[0], 0, outside.p[2] - inside.p[2]]);
    const lat: V3 = [-dir[2], 0, dir[0]];
    const p = inside.p;
    const y0 = -1;
    const y1 = p[1] + PORTAL.above;
    const at = (k: number, l: number, y: number): V3 => [
      p[0] + dir[0] * k + lat[0] * l,
      y,
      p[2] + dir[2] * k + lat[2] * l,
    ];
    const ym = (y0 + y1) / 2;
    parts.concrete.beam(
      at(0, 0, ym),
      at(PORTAL.depth, 0, ym),
      hw.width + 8,
      y1 - y0,
      c.concrete,
      lat,
    );
    const w = hw.width / 2 - 0.5;
    const top = p[1] + PORTAL.opening;
    parts.concrete.beam(at(-1, 0, y1), at(1, 0, y1), hw.width + 9, 0.9, c.concrete, lat); // 처마
    for (const sgn of [-1, 1])
      parts.concrete.quad(
        at(-0.05, sgn > 0 ? w : -0.8, p[1]),
        at(-0.05, sgn > 0 ? 0.8 : -w, p[1]),
        at(-0.05, sgn > 0 ? 0.8 : -w, top),
        at(-0.05, sgn > 0 ? w : -0.8, top),
        c.underside,
      );
    for (let l = -w + 1; l <= w - 1 + 1e-6; l += 2.5) {
      parts.points.push({
        p: at(-0.2, l, top - 0.45),
        size: [0.7, 0.18, 0.25],
        rotY: rotYForLateral(lat),
        color: c.tunnelLamp,
      });
    }
  }
}

function buildMarkings(
  path: HwPath,
  rings: DeckRing[],
  sparse: DeckRing[],
  parts: InfraParts,
  c: InfraColors,
): void {
  const { hw, curve } = path;
  const length = curve.getLength();
  const paintable = (r: DeckRing): boolean => !r.hidden && !r.overlap;
  const paintRuns = runs(sparse, paintable).map(framesOf);
  for (const line of markingLines(hw)) {
    const color = line.yellow ? c.paintYellow : c.paintWhite;
    const edge = [
      {
        a: [line.l - PAINT_W / 2, PAINT_Y] as const,
        b: [line.l + PAINT_W / 2, PAINT_Y] as const,
        color,
      },
    ];
    if (!line.dashed) {
      for (const frames of paintRuns) parts.markings.sweep(frames, edge);
      continue;
    }
    for (let s = DASH_GAP / 2; s + DASH < length; s += DASH + DASH_GAP) {
      // 대시 아래 링이 모두 칠할 수 있어야 한다. 아니면 부모 데크 위로 튀어나온다.
      const under = ringsCovering(rings, s, s + DASH, length);
      if (under.length === 0 || !under.every(paintable)) continue;
      const pts: V3[] = [s, s + DASH / 2, s + DASH].map((d) => {
        const v = curve.getPointAt(d / length);
        return [v.x, v.y, v.z];
      });
      parts.markings.sweep(framesAlong(pts), edge);
    }
  }
}

function buildLamps(
  path: HwPath,
  rings: DeckRing[],
  parts: InfraParts,
  c: InfraColors,
  gap: LampGap | null,
): void {
  const { hw, curve } = path;
  const length = curve.getLength();
  const spacing = hw.pillarSpacing > 0 ? hw.pillarSpacing : 36;
  const poleH = 11;
  const arm = 2.6;
  for (let s = spacing / 2; s < length; s += spacing) {
    const r = ringAt(rings, s, length);
    if (!r || r.hidden || r.overlap) continue;
    if (gap && s > gap.s0 - arm && s < gap.s1 + arm) continue; // 위층 데크를 뚫는다
    const v = curve.getPointAt(s / length);
    const tv = curve.getTangentAt(s / length);
    if (Math.abs(v.x) > CITY.halfX || Math.abs(v.z) > CITY.halfZ) continue;
    const f = frameAt([v.x, v.y, v.z], [tv.x, tv.y, tv.z]);
    const base: V3 = [v.x, v.y + BARRIER.h, v.z];
    const top: V3 = [v.x, v.y + poleH, v.z];
    parts.steel.beam(base, top, 0.28, 0.28, c.steel);
    for (const sgn of [-1, 1] as const) {
      const end: V3 = [v.x + f.lat[0] * sgn * arm, v.y + poleH - 0.2, v.z + f.lat[2] * sgn * arm];
      parts.steel.beam(top, end, 0.16, 0.16, c.steel);
      parts.points.push({
        p: [end[0], end[1] - 0.25, end[2]],
        size: [0.55, 0.14, 0.32],
        rotY: rotYForLateral(f.lat),
        color: c.lamp,
      });
    }
  }
}

export function buildHighways(
  paths: readonly HwPath[],
  parts: InfraParts,
  c: InfraColors,
  lampGap: LampGap | null,
): void {
  for (const p of paths) buildHighway(p, paths, parts, c, lampGap);
}
