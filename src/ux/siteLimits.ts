import { clamp } from '../city/math';
import type { Site } from '../core/site';

type Bounds = Site['bounds'];

const PILOT_HALF = 8000; // m, 타일이 이보다 좁게 있으면 시범 영역이다
const VIEW_HALF = 1.06; // 바로 내려다볼 때 거리 1 m마다 화면 모서리까지 보이는 폭(m), 16:9
const INSET = 250; // m

const halfOf = (b: Bounds): number => Math.min(b.maxX - b.minX, b.maxZ - b.minZ) / 2;
const isPilot = (b: Bounds): boolean => halfOf(b) < PILOT_HALF;

// 시범 영역에서는 타일이 끊긴 가장자리가 보일 만큼 물러나지 못한다
export const siteReach = (site: Pick<Site, 'bounds' | 'maxDistance'>): number =>
  isPilot(site.bounds) ? Math.min(site.maxDistance, halfOf(site.bounds) * 0.85) : site.maxDistance;

// 자리를 영역 안으로 되돌리는 이동량(m). 멀리서 볼수록 타깃을 가운데로 붙든다
export function siteShift(
  site: Pick<Site, 'bounds' | 'maxDistance'>,
  camera: { x: number; z: number },
  target: { x: number; z: number } | null,
  distance: number,
): { dx: number; dz: number } {
  const b = site.bounds;
  const pilot = isPilot(b);
  const pad = pilot ? -INSET : site.maxDistance * 0.6;
  const near = target && pilot ? -Math.min(distance * VIEW_HALF, halfOf(b)) : Infinity;
  const shift = (c: number, t: number | undefined, min: number, max: number): number => {
    const pulled = t === undefined ? 0 : clamp(t, min - near, max + near) - t;
    return clamp(c + pulled, min - pad, max + pad) - c;
  };
  return {
    dx: shift(camera.x, target?.x, b.minX, b.maxX),
    dz: shift(camera.z, target?.z, b.minZ, b.maxZ),
  };
}
