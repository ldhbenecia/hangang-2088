import type { Vec3 } from '../city/types';
import type { Site, SiteBuilding } from '../core/site';
import { DEG } from '../city/math';
import { BEARING_STEPS } from './collision';
import { frameBuilding, type Pose } from './motion';

const NARROW = 24; // m, 작은 집도 이 폭으로 보고 물러난다
const ROOF_REACH = 40; // m

// 카메라 바로 아래 지붕의 높이. 없으면 -Infinity
export function roofUnder(site: Pick<Site, 'raycast'>, p: Vec3): number {
  const hit = site.raycast(p, { x: 0, y: -1, z: 0 }, ROOF_REACH);
  return hit?.kind === 'building' ? hit.point.y : -Infinity;
}

// 새 세계에서 고른 건물이 가려지지 않는 시점. 다 가리면 지금 방위에서 본다
export function frameSiteBuilding(site: Site, b: SiteBuilding, camera: Vec3): Pose {
  const box = {
    x: b.x,
    z: b.z,
    w: Math.max(b.w, NARROW),
    d: Math.max(b.d, NARROW),
    h: b.height,
    baseY: b.baseY,
  };
  const first = frameBuilding(box, camera);
  for (const elevation of [undefined, 40 * DEG, 60 * DEG]) {
    for (const step of BEARING_STEPS) {
      const pose = frameBuilding(box, camera, {
        bearingOffset: step * DEG,
        ...(elevation ? { elevation } : {}),
      });
      const p = pose.position;
      if (site.resolve(p, 1) || p.y < site.groundHeight(p.x, p.z) + 3) continue;
      const d = { x: pose.target.x - p.x, y: pose.target.y - p.y, z: pose.target.z - p.z };
      const len = Math.hypot(d.x, d.y, d.z);
      const hit = site.raycast(p, { x: d.x / len, y: d.y / len, z: d.z / len }, len);
      if (!hit || (hit.kind === 'building' && hit.id === b.id)) return pose;
    }
  }
  return first;
}
