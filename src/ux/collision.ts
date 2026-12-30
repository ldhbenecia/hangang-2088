import { DEG } from '../city/math';
import { CAMERA_FOV } from '../core/cameraPoses';
import { SITE } from '../core/site';
import { frameBuilding, type Pose } from './motion';
import {
  RIVER,
  buildingVolumes,
  buildingContaining,
  buildingTop,
  buildingsInAabb,
  raycastBuildings,
  surfaceHeight,
  terrainHeight,
  toLocal,
  toWorld,
  type BuildingSpec,
  type Layout,
  type Vec3,
} from '../city/layout';

const GROUND_CLEARANCE = 2; // m
const WATER_CLEARANCE = 3; // m
const SITE_CLEARANCE = 1.5; // m, 새 세계는 눈높이까지 내려간다
export const WALL_MARGIN = 1.5; // m
const EDGE_EPS = 1e-6; // 경계로 밀린 점이 회전 반올림 오차에도 바깥으로 판정되게

export const groundAt = (x: number, z: number): number =>
  SITE ? SITE.groundHeight(x, z) : surfaceHeight(x, z);

export function cameraFloor(x: number, z: number): number {
  if (SITE) return SITE.groundHeight(x, z) + SITE_CLEARANCE;
  const s = surfaceHeight(x, z);
  return s <= RIVER.waterY + 1e-3 ? RIVER.waterY + WATER_CLEARANCE : s + GROUND_CLEARANCE;
}

export function targetFloor(x: number, z: number): number {
  return (SITE ? SITE.groundHeight(x, z) : terrainHeight(x, z)) + 1;
}

interface Box {
  x: number;
  z: number;
  hw: number;
  hd: number;
  y0: number;
  y1: number;
  cylinder: boolean;
}

const boxCache = new WeakMap<BuildingSpec, Box[]>();

function boxesOf(b: BuildingSpec): Box[] {
  const hit = boxCache.get(b);
  if (hit) return hit;
  const boxes = buildingVolumes(b).map((t) => ({
    x: t.x,
    z: t.z,
    hw: t.w / 2,
    hd: t.d / 2,
    y0: t.y0,
    y1: t.y1,
    cylinder: t.shape === 'cylinder',
  }));
  boxCache.set(b, boxes);
  return boxes;
}

function hullOf(b: BuildingSpec): Box {
  return {
    x: b.x,
    z: b.z,
    hw: b.w / 2,
    hd: b.d / 2,
    y0: b.baseY,
    y1: buildingTop(b),
    cylinder: false,
  };
}

function exitFrom(b: BuildingSpec, box: Box, p: Vec3, m: number): Vec3 | null {
  if (p.y <= box.y0 - m + EDGE_EPS || p.y >= box.y1 + m - EDGE_EPS) return null;
  const up = box.y1 + m - p.y;
  if (box.cylinder) {
    const dx = p.x - box.x;
    const dz = p.z - box.z;
    const r = Math.hypot(dx, dz);
    const R = box.hw + m;
    if (r >= R - EDGE_EPS) return null;
    const side = R - r;
    if (up <= side) return { x: p.x, y: box.y1 + m, z: p.z };
    const nx = r > 1e-6 ? dx / r : 1;
    const nz = r > 1e-6 ? dz / r : 0;
    return { x: box.x + nx * R, y: p.y, z: box.z + nz * R };
  }
  const l = toLocal(p.x - box.x, p.z - box.z, b.rotY);
  const hx = box.hw + m;
  const hz = box.hd + m;
  if (Math.abs(l.x) >= hx - EDGE_EPS || Math.abs(l.z) >= hz - EDGE_EPS) return null;
  const options: [number, number, number][] = [
    [hx - l.x, hx, l.z],
    [hx + l.x, -hx, l.z],
    [hz - l.z, l.x, hz],
    [hz + l.z, l.x, -hz],
  ];
  let best = options[0] as [number, number, number];
  for (const o of options) if (o[0] < best[0]) best = o;
  if (up <= best[0]) return { x: p.x, y: box.y1 + m, z: p.z };
  const w = toWorld(best[1], best[2], b.rotY);
  return { x: box.x + w.x, y: p.y, z: box.z + w.z };
}

function settle(L: Layout, p: Vec3, m: number): { at: Vec3; moved: boolean; settled: boolean } {
  let cur: Vec3 = { x: p.x, y: p.y, z: p.z };
  let moved = false;
  for (let iter = 0; iter < 6; iter++) {
    let fix: Vec3 | null = null;
    for (const id of buildingsInAabb(L, cur.x - m, cur.z - m, cur.x + m, cur.z + m)) {
      const b = L.buildings[id] as BuildingSpec;
      for (const box of boxesOf(b)) {
        const e = exitFrom(b, box, cur, m);
        if (e && (!fix || dist2(cur, e) < dist2(cur, fix))) fix = e;
      }
    }
    if (!fix) {
      const id = buildingContaining(L, cur.x, cur.y, cur.z);
      if (id !== null) {
        const b = L.buildings[id] as BuildingSpec;
        fix = exitFrom(b, hullOf(b), cur, m);
      }
    }
    if (!fix) return { at: cur, moved, settled: true };
    cur = fix;
    moved = true;
  }
  return { at: cur, moved, settled: false };
}

// 여백이 겹치는 좁은 건물 줄에선 수렴하지 않아 건물 안의 점만 지붕 위로 올린다. 결과에 다시 적용하면 null.
export function resolveCollision(L: Layout, p: Vec3, margin = WALL_MARGIN): Vec3 | null {
  if (SITE) return SITE.resolve(p, margin);
  const r = settle(L, p, margin);
  if (r.settled) return r.moved ? r.at : null;
  if (buildingContaining(L, p.x, p.y, p.z) === null) return null;
  // 진동이 멈춘 곳이 아니라 원래 위치에서 수직으로 올린다.
  let at: Vec3 = { x: p.x, y: p.y, z: p.z };
  for (let i = 0; i < 4; i++) {
    const id = buildingContaining(L, at.x, at.y, at.z);
    if (id === null) break;
    at = { x: at.x, y: buildingTop(L.buildings[id] as BuildingSpec) + margin, z: at.z };
  }
  const after = settle(L, at, margin);
  return after.settled ? after.at : at;
}

const dist2 = (a: Vec3, b: Vec3): number => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2;

// dir은 정규화해야 한다: 돌려주는 t의 단위가 m.
export function raycastSurface(o: Vec3, dir: Vec3, maxT = 6000): number | null {
  const above = (t: number): number =>
    o.y + dir.y * t - surfaceHeight(o.x + dir.x * t, o.z + dir.z * t);
  if (above(0) <= 0) return 0;
  let prev = 0;
  let t = 0;
  while (t < maxT) {
    const h = above(t);
    if (dir.y >= 0 && o.y + dir.y * t > 200) return null; // 모든 언덕보다 높이 올라가는 광선
    if (h <= 0) {
      let lo = prev;
      let hi = t;
      for (let i = 0; i < 24; i++) {
        const mid = (lo + hi) / 2;
        if (above(mid) > 0) lo = mid;
        else hi = mid;
      }
      return hi;
    }
    prev = t;
    t += Math.max(2, Math.min(40, h * 0.5));
  }
  return null;
}

// 가까운 방위부터. 뒤쪽까지 돌아야 빽빽한 구역의 낮은 랜드마크(역사, 성문)가 보이는 자리를 찾는다
export const BEARING_STEPS = [0, 30, -30, 60, -60, 90, -90, 120, -120, 150, -150, 180] as const; // 도

const FG_ROWS = [-0.95, -0.8, -0.65, -0.5, -0.36] as const; // NDC y, 화면 아래 3분의 1
const FG_COLS = [-0.9, -0.6, -0.3, 0, 0.3, 0.6, 0.9] as const;
const FG_NEAR = 0.4; // 대상까지 수평 거리 중 이만큼 안쪽의 건물만 센다: 멀리 깔린 지붕은 배경이다

// 화면 아래 3분의 1을 카메라 가까이 선 다른 건물이 막는 광선의 비율(0~1)
export function foregroundBlocked(
  L: Layout,
  pose: Pose,
  self: number | null,
  fovDeg = CAMERA_FOV,
  aspect = 16 / 9,
): number {
  const p = pose.position;
  const t = pose.target;
  const fx = t.x - p.x;
  const fy = t.y - p.y;
  const fz = t.z - p.z;
  const fl = Math.hypot(fx, fy, fz);
  const horiz = Math.hypot(fx, fz);
  if (fl < 1e-6 || horiz < 1e-6) return 0;
  const f = { x: fx / fl, y: fy / fl, z: fz / fl };
  const r = { x: -fz / horiz, y: 0, z: fx / horiz };
  const u = { x: r.y * f.z - r.z * f.y, y: r.z * f.x - r.x * f.z, z: r.x * f.y - r.y * f.x };
  const ty = Math.tan((fovDeg / 2) * DEG);
  const tx = ty * aspect;
  let blocked = 0;
  for (const ny of FG_ROWS) {
    for (const nx of FG_COLS) {
      const d = {
        x: f.x + r.x * nx * tx + u.x * ny * ty,
        y: f.y + r.y * nx * tx + u.y * ny * ty,
        z: f.z + r.z * nx * tx + u.z * ny * ty,
      };
      const hit = raycastBuildings(L, p, d);
      if (!hit || hit.id === self) continue;
      if (Math.hypot(d.x * hit.t, d.z * hit.t) >= horiz * FG_NEAR) continue;
      const len = Math.hypot(d.x, d.y, d.z);
      const ground = raycastSurface(p, { x: d.x / len, y: d.y / len, z: d.z / len }, horiz * 2);
      if (ground === null || hit.t * len < ground) blocked++;
    }
  }
  return blocked / (FG_ROWS.length * FG_COLS.length);
}

export const FOREGROUND_LIMIT = 0.1; // 랜드마크 시점에서 화면 아래를 가려도 되는 비율

export function frameBuildingClear(L: Layout, b: BuildingSpec, camera: Vec3, whole = false): Pose {
  const first = frameBuilding(b, camera, { whole });
  const candidates: Pose[] = [first];
  for (const elevation of [undefined, 35 * DEG, 50 * DEG, 65 * DEG]) {
    for (const bearingOffset of BEARING_STEPS.map((d) => d * DEG)) {
      if (elevation === undefined && bearingOffset === 0) continue;
      candidates.push(
        frameBuilding(b, camera, { bearingOffset, whole, ...(elevation ? { elevation } : {}) }),
      );
    }
  }
  const seen = (c: Pose, sides: boolean): boolean => {
    const p = c.position;
    if (p.y < cameraFloor(p.x, p.z) || buildingContaining(L, p.x, p.y, p.z) !== null) return false;
    const ys = whole ? [0.15, 0.5, 0.85].map((f) => b.baseY + b.h * f) : [c.target.y]; // 랜드마크는 아래, 가운데, 위가 모두 보여야 함
    const pts = ys.map((y) => ({ x: c.target.x, y, z: c.target.z }));
    if (sides) {
      const dx = c.target.x - p.x;
      const dz = c.target.z - p.z;
      const k = (Math.max(b.w, b.d) * 0.4) / Math.max(Math.hypot(dx, dz), 1e-6); // 넓은 건물은 시선과 수직인 양 끝도
      const y = b.baseY + b.h * 0.5;
      pts.push({ x: c.target.x - dz * k, y, z: c.target.z + dx * k });
      pts.push({ x: c.target.x + dz * k, y, z: c.target.z - dx * k });
    }
    return pts.every((q) => {
      const hit = raycastBuildings(L, p, { x: q.x - p.x, y: q.y - p.y, z: q.z - p.z });
      return !hit || hit.t >= 1 || hit.id === b.id;
    });
  };
  const open = (c: Pose): boolean =>
    seen(c, true) && foregroundBlocked(L, c, b.id) <= FOREGROUND_LIMIT;
  return (
    (whole ? (candidates.find(open) ?? candidates.find((c) => seen(c, true))) : undefined) ??
    candidates.find((c) => seen(c, false)) ??
    first
  );
}

export type Pick =
  | { kind: 'building'; id: number; point: Vec3; t: number }
  | { kind: 'ground'; point: Vec3; t: number };

export function pick(L: Layout, o: Vec3, dir: Vec3): Pick | null {
  if (SITE) return SITE.raycast(o, dir, 6000);
  const ground = raycastSurface(o, dir);
  const hit = raycastBuildings(L, o, dir);
  const at = (t: number): Vec3 => ({ x: o.x + dir.x * t, y: o.y + dir.y * t, z: o.z + dir.z * t });
  if (hit && (ground === null || hit.t <= ground)) {
    return { kind: 'building', id: hit.id, point: at(hit.t), t: hit.t };
  }
  if (ground !== null) return { kind: 'ground', point: at(ground), t: ground };
  return null;
}
