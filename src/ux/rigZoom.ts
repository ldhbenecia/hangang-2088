import * as THREE from 'three';
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CAMERA_LIMITS } from '../core/query';
import { dampFactor } from './motion';
import { maxDistance } from './query';
import type { RigPicker } from './rigPicker';

const ZOOM_TAU = 0.12; // s
const ANCHOR_GAP = 3; // m, 줌인이 커서 아래 점 앞에서 멈추는 거리
const MIN_DISTANCE = CAMERA_LIMITS.minDistance;
const REPICK_DISTANCE = 20; // m, 앵커가 이보다 가까우면 매번 다시 찾는다

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();

interface RigZoom {
  // amount > 0이 줌인(로그 배율)
  request(amount: number, clientX: number, clientY: number, elapsed: number): void;
  step(dt: number): void;
  reset(): void;
}

export function createRigZoom(
  camera: THREE.PerspectiveCamera,
  controls: OrbitControls,
  picker: RigPicker,
  ring: number,
): RigZoom {
  let pending = 0;
  const anchor = new THREE.Vector3();
  let lastAnchorAt = -1;
  const lastAnchorPx = { x: -1e9, y: -1e9 };

  return {
    request(amount, clientX, clientY, elapsed) {
      // 매 이벤트 재피킹은 떨리므로 연속 스크롤 동안 앵커를 유지한다.
      picker.setRay(clientX, clientY);
      const ray = picker.ray;
      const moved = Math.hypot(clientX - lastAnchorPx.x, clientY - lastAnchorPx.y);
      const toAnchor = _w.copy(anchor).sub(ray.origin);
      const near = toAnchor.length() < REPICK_DISTANCE;
      const offRay = toAnchor.normalize().dot(ray.direction) < Math.cos(0.04);
      if (moved > 8 || elapsed - lastAnchorAt > 0.25 || near || offRay) {
        const hit = picker.pickRay();
        if (hit) anchor.set(hit.point.x, hit.point.y, hit.point.z);
        else
          anchor
            .copy(ray.direction)
            .multiplyScalar(camera.position.distanceTo(controls.target))
            .add(camera.position);
        lastAnchorPx.x = clientX;
        lastAnchorPx.y = clientY;
      }
      lastAnchorAt = elapsed;
      pending += amount;
    },
    reset() {
      pending = 0;
    },
    step(dt) {
      if (pending === 0) return;
      const step = pending * dampFactor(dt, ZOOM_TAU);
      pending -= step;
      if (Math.abs(pending) < 1e-4) pending = 0;
      let s = Math.exp(-step);
      const orbit = camera.position.distanceTo(controls.target);
      const toAnchor = camera.position.distanceTo(anchor);
      if (s > 1 && orbit * s > maxDistance()) {
        s = Math.max(1, maxDistance() / orbit);
        pending = Math.max(pending, 0); // 한계에서 남은 줌아웃을 버려 다음 줌인이 바로 반응
      }
      if (s < 1 && toAnchor * s < ANCHOR_GAP)
        s = Math.min(1, ANCHOR_GAP / Math.max(toAnchor, 1e-6));
      if (s > 1) {
        // 줌아웃은 커서가 아닌 궤도 타깃 기준, 능선 링까지만.
        const out = (k: number): THREE.Vector3 =>
          _w.copy(camera.position).sub(controls.target).multiplyScalar(k).add(controls.target);
        if (Math.hypot(out(s).x, _w.z) > ring) {
          let lo = 1;
          let hi = s;
          for (let i = 0; i < 16; i++) {
            const mid = (lo + hi) / 2;
            if (Math.hypot(out(mid).x, _w.z) > ring) hi = mid;
            else lo = mid;
          }
          out(lo);
          pending = Math.max(pending, 0);
        }
        camera.position.copy(_w);
        return;
      }
      camera.position.sub(anchor).multiplyScalar(s).add(anchor);
      controls.target.sub(anchor).multiplyScalar(s).add(anchor);
      const d = camera.position.distanceTo(controls.target);
      if (d < MIN_DISTANCE) {
        _v.copy(controls.target).sub(camera.position).normalize();
        controls.target.copy(camera.position).addScaledVector(_v, MIN_DISTANCE);
      }
    },
  };
}
