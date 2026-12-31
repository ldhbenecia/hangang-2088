import { clamp } from '../city/math';
import type { Site } from '../core/site';

type Bounds = Site['bounds'];

const PILOT_HALF = 8000; // m, 타일이 이보다 좁게 있으면 시범 영역이다
const VIEW_HALF = 1.06; // 바로 내려다볼 때 거리 1 m마다 화면 모서리까지 보이는 폭(m), 16:9
const INSET = 250; // m
const LAND_REACH = 3000; // m, 더 멀면 타워가 사라진다(world/future의 groundEdge). 그 값이 늘면 같이 늘린다
const RISE = 1.5; // 먼 땅은 성겨서 낮게 볼 수 없다. 타일 밖으로 1.5 m 나갈 때마다 1 m 뜬다

const halfOf = (b: Bounds): number => Math.min(b.maxX - b.minX, b.maxZ - b.minZ) / 2;
const isPilot = (b: Bounds): boolean => halfOf(b) < PILOT_HALF;

type Limits = Pick<Site, 'bounds' | 'maxDistance' | 'farLand'>;

// 시범 영역에서는 타일이 끊긴 가장자리가 보일 만큼 물러나지 못한다. 먼 땅이 올라오면 끊긴 곳이 없다
export const siteReach = (site: Limits): number =>
  isPilot(site.bounds)
    ? Math.min(site.maxDistance, site.farLand() ? LAND_REACH : halfOf(site.bounds) * 0.85)
    : site.maxDistance;

// 자리를 영역 안으로 되돌리는 이동량(m). 멀리서 볼수록 타깃을 가운데로 붙든다
export function siteShift(
  site: Limits,
  camera: { x: number; z: number },
  target: { x: number; z: number } | null,
  distance: number,
): { dx: number; dz: number } {
  const b = site.bounds;
  const pilot = isPilot(b);
  const land = site.farLand();
  const pad = pilot && !land ? -INSET : siteReach(site) * 0.6;
  const near =
    !target || !pilot ? Infinity : land ? -INSET : -Math.min(distance * VIEW_HALF, halfOf(b));
  const shift = (c: number, t: number | undefined, min: number, max: number): number => {
    const pulled = t === undefined ? 0 : clamp(t, min - near, max + near) - t;
    return clamp(c + pulled, min - pad, max + pad) - c;
  };
  return {
    dx: shift(camera.x, target?.x, b.minX, b.maxX),
    dz: shift(camera.z, target?.z, b.minZ, b.maxZ),
  };
}

// 타일 밖에서 카메라가 내려갈 수 있는 높이(해발 m)
export function landFloor(site: Limits & Pick<Site, 'groundHeight'>, x: number, z: number): number {
  const b = site.bounds;
  if (!isPilot(b) || !site.farLand()) return -Infinity;
  const out = Math.max(b.minX - x, x - b.maxX, b.minZ - z, z - b.maxZ) + INSET;
  return out > 0
    ? site.groundHeight(clamp(x, b.minX, b.maxX), clamp(z, b.minZ, b.maxZ)) + out / RISE
    : -Infinity;
}
