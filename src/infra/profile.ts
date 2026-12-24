// 프로필은 (l, y) 평면의 변 목록. l은 진행 방향 오른쪽이 +, y는 노면 위 높이.
// 루프는 시계 방향이어야 MeshData.sweep의 법선이 바깥을 향한다.
import { MAX_DECK_THICKNESS, type Highway } from '../city/layout';
import type { ProfileEdge, RGB } from './mesh';

export const DECK_THICKNESS = MAX_DECK_THICKNESS; // 레이아웃의 도로 여유 높이가 이 값을 전제한다
export const BARRIER = { base: 0.5, top: 0.25, h: 0.95 } as const; // m
const MEDIAN = 0.8; // 중앙분리대 폭(m)
export const SHOULDER = 0.6; // 바깥 차선과 방호벽 사이 갓길(m)
export const SOUND_WALL = { h: 3.6, t: 0.3 } as const; // m

interface DeckColors {
  asphalt: RGB;
  concrete: RGB;
  underside: RGB;
}

export function isDivided(hw: Pick<Highway, 'lanes' | 'kind'>): boolean {
  return hw.kind !== 'ramp' && hw.lanes >= 4;
}

// 중심선에서 각 차선 중심까지 거리(m, 진행 방향 오른쪽이 +), 왼쪽부터 정렬.
export function laneOffsets(hw: Pick<Highway, 'lanes' | 'kind' | 'width'>): number[] {
  const half = hw.width / 2;
  const edge = half - BARRIER.base - SHOULDER;
  if (!isDivided(hw)) {
    const lw = (2 * edge) / hw.lanes;
    return Array.from({ length: hw.lanes }, (_, i) => -edge + lw * (i + 0.5));
  }
  const inner = MEDIAN / 2 + SHOULDER / 2;
  const per = hw.lanes / 2;
  const lw = (edge - inner) / per;
  const right = Array.from({ length: per }, (_, i) => inner + lw * (i + 0.5));
  return [...right.map((o) => -o).reverse(), ...right];
}

export function laneWidth(hw: Pick<Highway, 'lanes' | 'kind' | 'width'>): number {
  const o = laneOffsets(hw);
  return o.length > 1 ? (o[1] as number) - (o[0] as number) : hw.width;
}

export function markingLines(
  hw: Pick<Highway, 'lanes' | 'kind' | 'width'>,
): { l: number; dashed: boolean; yellow: boolean }[] {
  const o = laneOffsets(hw);
  const lw = laneWidth(hw);
  const out: { l: number; dashed: boolean; yellow: boolean }[] = [];
  for (let i = 0; i < o.length; i++) {
    const c = o[i] as number;
    const leftEdge = c - lw / 2;
    if (i === 0) out.push({ l: leftEdge, dashed: false, yellow: false });
    const next = o[i + 1];
    if (next === undefined) {
      out.push({ l: c + lw / 2, dashed: false, yellow: false });
    } else if (next - c > lw + 1e-6) {
      out.push({ l: c + lw / 2, dashed: false, yellow: true });
      out.push({ l: next - lw / 2, dashed: false, yellow: true });
    } else {
      out.push({ l: c + lw / 2, dashed: true, yellow: false });
    }
  }
  return out;
}

type P = readonly [number, number];

function loopEdges(points: readonly P[], colors: readonly RGB[]): ProfileEdge[] {
  return points.map((a, i) => ({
    a,
    b: points[(i + 1) % points.length] as P,
    color: colors[i] as RGB,
  }));
}

// cap이 팬으로 막으므로 볼록해야 한다.
export function slabLoop(width: number, thickness = DECK_THICKNESS): P[] {
  const h = width / 2;
  const fascia = Math.min(0.7, thickness * 0.4);
  const bottom = h * 0.55;
  return [
    [-h, 0],
    [h, 0],
    [h, -fascia],
    [bottom, -thickness],
    [-bottom, -thickness],
    [-h, -fascia],
  ];
}

export function slabEdges(width: number, c: DeckColors, thickness = DECK_THICKNESS): ProfileEdge[] {
  const pts = slabLoop(width, thickness);
  return loopEdges(pts, [c.asphalt, c.concrete, c.underside, c.underside, c.underside, c.concrete]);
}

export function barrierEdges(l: number, side: 1 | -1, color: RGB): ProfileEdge[] {
  const o = l; // 바깥 면
  const i0 = l - side * BARRIER.base;
  const i1 = l - side * (BARRIER.base - (BARRIER.base - BARRIER.top) * 0.85);
  const t = l - side * BARRIER.top;
  const pts: P[] =
    side === 1
      ? [
          [i0, 0],
          [i1, 0.3],
          [t, BARRIER.h],
          [o, BARRIER.h],
          [o, -0.05],
          [i0, -0.05],
        ]
      : [
          [o, -0.05],
          [o, BARRIER.h],
          [t, BARRIER.h],
          [i1, 0.3],
          [i0, 0],
          [i0, -0.05],
        ];
  // 슬래브에 묻히는 바닥 변은 뺀다.
  return loopEdges(
    pts,
    pts.map(() => color),
  ).filter((e) => !(e.a[1] < 0 && e.b[1] < 0));
}

export function medianEdges(color: RGB): ProfileEdge[] {
  const b = MEDIAN / 2;
  const t = BARRIER.top / 2;
  const pts: P[] = [
    [-b, 0],
    [-t * 1.6, 0.3],
    [-t, BARRIER.h],
    [t, BARRIER.h],
    [t * 1.6, 0.3],
    [b, 0],
  ];
  return pts.slice(0, -1).map((a, i) => ({ a, b: pts[i + 1] as P, color }));
}

export function boxEdges(
  l0: number,
  l1: number,
  y0: number,
  y1: number,
  color: RGB,
): ProfileEdge[] {
  const pts: P[] = [
    [l0, y1],
    [l1, y1],
    [l1, y0],
    [l0, y0],
  ];
  return loopEdges(
    pts,
    pts.map(() => color),
  );
}

export function openBoxEdges(
  l0: number,
  l1: number,
  y0: number,
  y1: number,
  color: RGB,
): ProfileEdge[] {
  return boxEdges(l0, l1, y0, y1, color).filter((_, i) => i !== 2); // 2번 변이 바닥
}

// 음수면 (l, y)에서 시계 방향.
export function signedArea(points: readonly P[]): number {
  let a = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i] as P;
    const q = points[(i + 1) % points.length] as P;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}
