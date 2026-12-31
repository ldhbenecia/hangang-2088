import * as THREE from 'three';
import { LAYOUT, buildingTop } from '../city/layout';
import { SITE } from '../core/site';
import { landFloor, siteReach, siteShift } from './siteLimits';
import { WALL_MARGIN, cameraFloor, resolveCollision } from './collision';

// 카메라를 능선 링 안, 건물 밖, 지면 위로 되돌린다. moveTarget이면 링에서 민 만큼 타깃도 민다.
export function createCameraClamp(
  camera: THREE.Camera,
  target: THREE.Vector3,
  ring: number,
): (moveTarget: boolean) => void {
  // 모듈 평가 시점엔 레이아웃이 없을 수 있어 만들 때 읽는다.
  const cityTop = SITE ? 0 : LAYOUT.buildings.reduce((m, b) => Math.max(m, buildingTop(b)), 0);
  // 충돌 해석은 멱등이라 카메라가 그대로면 건너뛴다.
  const resolvedAt = new THREE.Vector3(Infinity, Infinity, Infinity);
  return (moveTarget) => {
    const p = camera.position;
    if (p.equals(resolvedAt)) return;
    const r = Math.hypot(p.x, p.z);
    if (r > ring) {
      const k = (r - ring) / r;
      const dx = p.x * k;
      const dz = p.z * k;
      p.x -= dx;
      p.z -= dz;
      if (moveTarget) {
        target.x -= dx;
        target.z -= dz;
      }
    }
    if (SITE) {
      const { dx, dz } = siteShift(SITE, p, moveTarget ? target : null, p.distanceTo(target));
      p.x += dx;
      p.z += dz;
      if (moveTarget) {
        target.x += dx;
        target.z += dz;
      }
    }
    if (SITE) p.y = Math.min(p.y, siteReach(SITE) + 100);
    if (p.y <= (SITE?.maxHeight ?? cityTop) + WALL_MARGIN) {
      const fixed = resolveCollision(LAYOUT, p);
      if (fixed) p.set(fixed.x, fixed.y, fixed.z);
    }
    const floor = Math.max(cameraFloor(p.x, p.z), SITE ? landFloor(SITE, p.x, p.z) : -Infinity);
    if (p.y < floor) p.y = floor;
    resolvedAt.copy(p);
  };
}
