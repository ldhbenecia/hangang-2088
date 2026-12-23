import * as THREE from 'three';
import { MARK_CELL, markCellOrigin } from './roads';

export const MARK_NEAR = 300; // m, 이보다 가까운 칸만 점선과 횡단보도 줄을 그리고 먼 칸은 띠 하나로 대신함
const MARK_HYSTERESIS = 1.15;

export interface MarkCell {
  x: number;
  z: number;
  near: [start: number, count: number];
  far: [start: number, count: number];
}

export interface MarkPlan {
  base: [start: number, count: number];
  cells: MarkCell[];
}

export function markPlan(
  groups: readonly { start: number; count: number; materialIndex?: number }[],
): MarkPlan {
  let base: [number, number] = [0, 0];
  const byCell = new Map<number, MarkCell>();
  for (const g of groups) {
    const m = g.materialIndex ?? 0;
    if (m === 0) {
      base = [g.start, g.count];
      continue;
    }
    const cell = Math.floor((m - 1) / 2);
    let c = byCell.get(cell);
    if (!c) {
      const o = markCellOrigin(cell);
      c = { x: o.x, z: o.z, near: [0, 0], far: [0, 0] };
      byCell.set(cell, c);
    }
    if ((m - 1) % 2 === 1) c.far = [g.start, g.count];
    else c.near = [g.start, g.count];
  }
  return { base, cells: [...byCell.values()] };
}

// 칸 사각형에서 카메라까지 가장 가까운 거리(지면 높이 0 기준)
export function cellDistance(c: MarkCell, x: number, y: number, z: number): number {
  const dx = Math.max(c.x - x, 0, x - c.x - MARK_CELL);
  const dz = Math.max(c.z - z, 0, z - c.z - MARK_CELL);
  return Math.hypot(dx, y, dz);
}

// near를 제자리에서 고치고 처음 바뀐 칸 번호를 돌려준다(없으면 -1)
export function pickNear(
  plan: MarkPlan,
  x: number,
  y: number,
  z: number,
  near: boolean[],
  reach = MARK_NEAR,
): number {
  let first = -1;
  for (let i = 0; i < plan.cells.length; i++) {
    const was = near[i] ?? false;
    const now =
      cellDistance(plan.cells[i] as MarkCell, x, y, z) < (was ? reach * MARK_HYSTERESIS : reach);
    if (now === was) continue;
    near[i] = now;
    if (first < 0) first = i;
  }
  return first;
}

// first번째 칸부터 다시 채운다. 앞쪽 칸은 그대로라 자리가 밀리지 않는다
export function fillIndex(
  plan: MarkPlan,
  src: ArrayLike<number>,
  out: { [i: number]: number },
  near: readonly boolean[],
  first = 0,
): { from: number; end: number } {
  let n = 0;
  const copy = ([start, count]: [number, number]): void => {
    for (let i = 0; i < count; i++) out[n++] = src[start + i] ?? 0;
  };
  if (first === 0) copy(plan.base);
  else n = plan.base[1];
  const part = (i: number): [number, number] => {
    const c = plan.cells[i] as MarkCell;
    return near[i] ? c.near : c.far;
  };
  for (let i = 0; i < first; i++) n += part(i)[1];
  const from = first === 0 ? 0 : n;
  for (let i = first; i < plan.cells.length; i++) copy(part(i));
  return { from, end: n };
}

export interface RoadMarks {
  update(camera: THREE.Camera & { zoom: number }): void;
}

const MOVE = 2; // m, 카메라가 이만큼 움직이거나 줌이 바뀌어야 칸을 다시 고른다

// 도로 메시 하나, 드로콜 하나를 유지한 채 가까운 칸이 바뀔 때만 인덱스를 다시 채운다.
export function createRoadMarks(geo: THREE.BufferGeometry): RoadMarks {
  const index = geo.getIndex();
  const plan = markPlan(geo.groups);
  geo.clearGroups();
  if (!index || plan.cells.length === 0) return { update() {} };
  const src = (index.array as Uint32Array | Uint16Array).slice();
  const near: boolean[] = plan.cells.map(() => false);
  const apply = (first: number): void => {
    const { from, end } = fillIndex(plan, src, index.array, near, first);
    geo.setDrawRange(0, end);
    index.addUpdateRange(from, end - from); // three가 올린 뒤 비운다. 여기서 비우면 아직 못 올린 앞 구간을 잃는다
    index.needsUpdate = true;
  };
  apply(0);
  const cam = new THREE.Vector3();
  const at = new THREE.Vector3(Infinity, 0, 0);
  let zoom = 0;
  return {
    update(camera) {
      camera.getWorldPosition(cam);
      const z = Math.max(camera.zoom, 1e-3); // 청크 LOD와 같은 기준
      if (z === zoom && at.distanceToSquared(cam) < MOVE * MOVE) return;
      at.copy(cam);
      zoom = z;
      const first = pickNear(plan, cam.x, cam.y, cam.z, near, MARK_NEAR * z);
      if (first >= 0) apply(first);
    },
  };
}
