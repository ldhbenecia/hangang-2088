// 다리 세부 LOD(PERF.md): 데크 중심선까지 3D 거리라서 높은 궤도나 topdown에서도 세부가 꺼진다.
import type { Quality } from '../core/types';

export const BRIDGE_LOD_NEAR = 600; // 이보다 가까우면 켠다(m, 'high')
export const BRIDGE_LOD_FAR = 660; // 이보다 멀면 끈다(m, 'high')

// 켜는 거리(m). 'low'는 만든 세부를 숨기고 'ci'는 아예 만들지 않는다.
const BRIDGE_LOD_NEAR_BY_QUALITY: Readonly<Record<Quality, number>> = {
  high: BRIDGE_LOD_NEAR,
  medium: 400,
  low: 0,
  ci: 0,
};

const HYSTERESIS = BRIDGE_LOD_FAR / BRIDGE_LOD_NEAR; // 경계에 멈춘 카메라에서 깜빡이지 않게

export interface BridgeLodRange {
  near2: number;
  far2: number;
}

export function bridgeLodRange(q: Quality): BridgeLodRange | null {
  const near = BRIDGE_LOD_NEAR_BY_QUALITY[q];
  if (near <= 0) return null;
  const far = near * HYSTERESIS;
  return { near2: near * near, far2: far * far };
}

const HIGH = bridgeLodRange('high') as BridgeLodRange;

export function segmentDist2(
  x: number,
  y: number,
  z: number,
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): number {
  const ex = b[0] - a[0];
  const ey = b[1] - a[1];
  const ez = b[2] - a[2];
  const len2 = ex * ex + ey * ey + ez * ez;
  const t =
    len2 > 0
      ? Math.min(1, Math.max(0, ((x - a[0]) * ex + (y - a[1]) * ey + (z - a[2]) * ez) / len2))
      : 0;
  const dx = x - a[0] - ex * t;
  const dy = y - a[1] - ey * t;
  const dz = z - a[2] - ez * t;
  return dx * dx + dy * dy + dz * dz;
}

export function bridgeDetailOn(on: boolean, d2: number, range: BridgeLodRange = HIGH): boolean {
  return d2 < (on ? range.far2 : range.near2);
}
