import { NEON } from '../../core/palette';
import type { BuildingSpec } from '../../city/types';
import type { GeoBuilder, Style, V3 } from '../builder';
import { glow, walls, type Outline } from '../shapes';
import { cross, sub, unit } from './surface';

export type WallStyle = (len: number, tier: number) => Style;

export interface LandmarkCtx {
  g: GeoBuilder;
  spec: BuildingSpec;
  wall: WallStyle;
  roof: Style;
  lv: 0 | 1 | 2;
}

export function prism(
  c: LandmarkCtx,
  o: Outline,
  y0: number,
  y1: number,
  tier: number,
  bottom = false,
): void {
  walls(c.g, o, y0, y1, (_i, len) => c.wall(len, tier));
  c.g.cap(o.pts, y1, c.roof);
  if (bottom) c.g.cap(o.pts, y0, c.roof, true);
}

export function beacon(c: LandmarkCtx, x: number, y: number, z: number): void {
  c.g.box(x, y, z, 1.2, 1.2, 1.2, 0, glow(NEON.neonRed.hex, 1.4));
}

// 아래 고리와 위 고리(같은 점 수, 외곽선과 같은 시계 방향)를 기운 벽으로 잇는다. u는 면 좌표(m)
export function loftQuad(
  g: GeoBuilder,
  A: V3,
  B: V3,
  C: V3,
  D: V3,
  u: readonly [number, number, number, number],
  s: Style,
): void {
  const n = unit(cross(sub(B, A), sub(D, A)));
  const a0 = g.vertex(A, n, u[0], s);
  const b0 = g.vertex(B, n, u[1], s);
  const b1 = g.vertex(C, n, u[2], s);
  const a1 = g.vertex(D, n, u[3], s);
  g.tri(a0, b0, b1);
  g.tri(a0, b1, a1);
}
