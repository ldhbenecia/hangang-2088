import type { Vec3 } from '../city/types';
import type { Site, SiteBuilding } from '../core/site';
import { DEG } from '../city/math';
import { BEARING_STEPS } from './collision';
import { frameBuilding, type Pose } from './motion';

const FOOT = 32; // m, 창구가 폭을 주지 않아 어림한 건물 폭

// 새 세계에서 고른 건물이 가려지지 않는 시점. 다 가리면 지금 방위에서 본다
export function frameSiteBuilding(site: Site, b: SiteBuilding, camera: Vec3): Pose {
  const box = { x: b.x, z: b.z, w: FOOT, d: FOOT, h: b.height, baseY: b.baseY };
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
