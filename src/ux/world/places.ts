import type { FlatRing, WorldPlaces } from '../../world/format/places';
import { clamp } from '../../city/math';
import type { Pose } from '../motion';

export interface Area {
  id: string;
  name: string;
  x: number;
  z: number;
  radius: number; // m, 같은 넓이의 원
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  border: FlatRing[];
}

export interface PlaceIndex {
  districts: Area[];
  dongs: Area[];
  river: FlatRing[][];
}

export interface Rect {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export function inRings(rings: readonly FlatRing[], x: number, z: number): boolean {
  let inside = false;
  for (const r of rings) {
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      const ax = r[i] as number;
      const az = r[i + 1] as number;
      const bx = r[j] as number;
      const bz = r[j + 1] as number;
      if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside;
    }
  }
  return inside;
}

function toArea(
  p: { name: string; x: number; z: number; border: FlatRing[] },
  prefix: string,
): Area {
  const box = { minX: p.x, maxX: p.x, minZ: p.z, maxZ: p.z };
  let area = 0;
  for (const r of p.border) {
    let twice = 0;
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      const x = r[i] as number;
      const z = r[i + 1] as number;
      box.minX = Math.min(box.minX, x);
      box.maxX = Math.max(box.maxX, x);
      box.minZ = Math.min(box.minZ, z);
      box.maxZ = Math.max(box.maxZ, z);
      twice += (r[j] as number) * z - x * (r[j + 1] as number);
    }
    area += Math.abs(twice) / 2;
  }
  return {
    id: prefix + p.name,
    name: p.name,
    x: p.x,
    z: p.z,
    radius: Math.sqrt(area / Math.PI),
    ...box,
    border: p.border,
  };
}

export function indexPlaces(data: WorldPlaces): PlaceIndex {
  return {
    districts: data.districts.map((p) => toArea(p, '')),
    dongs: data.dongs.map((p) => toArea(p, `${p.district} `)),
    river: data.river,
  };
}

export function areaAt(areas: readonly Area[], x: number, z: number): Area | null {
  for (const a of areas) {
    if (x < a.minX || x > a.maxX || z < a.minZ || z > a.maxZ) continue;
    if (inRings(a.border, x, z)) return a;
  }
  return null;
}

export const inRect = (r: Rect, x: number, z: number): boolean =>
  x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ;

const HIGH = 2500; // m, 이 위에서는 구 이름만
const LOW = 260; // m, 이 아래에서는 길 이름까지

// 머리글의 자리 이름. 높을수록 넓은 이름을 쓴다
export function placeTitle(
  places: PlaceIndex,
  x: number,
  z: number,
  height: number,
  road: () => string,
): string {
  const gu = areaAt(places.districts, x, z)?.name ?? '';
  if (height > HIGH) return gu;
  const dong = areaAt(places.dongs, x, z)?.name ?? '';
  const parts = height < LOW ? [dong || gu, road()] : [gu, dong];
  return parts.filter(Boolean).join(' ');
}

// 동네가 화면에 차게 비스듬히 내려다본다. 지금 보던 방위를 지킨다
export function areaPose(a: Pick<Area, 'x' | 'z' | 'radius'>, ground: number, from: Pose): Pose {
  const dist = clamp(a.radius * 2.2, 700, 5000);
  let dx = from.position.x - from.target.x;
  let dz = from.position.z - from.target.z;
  const len = Math.hypot(dx, dz);
  if (len < 1) [dx, dz] = [0, 1];
  else [dx, dz] = [dx / len, dz / len];
  return {
    target: { x: a.x, y: ground + 20, z: a.z },
    position: { x: a.x + dx * dist * 0.8, y: ground + dist * 0.6, z: a.z + dz * dist * 0.8 },
  };
}

// 자료가 서울의 일부뿐이면 그 둘레만, 넓게 있으면 서울 전체를 그린다
export function mapWindow(places: PlaceIndex, covered: Rect): Rect {
  const all: Rect = {
    minX: Math.min(...places.districts.map((d) => d.minX)),
    maxX: Math.max(...places.districts.map((d) => d.maxX)),
    minZ: Math.min(...places.districts.map((d) => d.minZ)),
    maxZ: Math.max(...places.districts.map((d) => d.maxZ)),
  };
  const w = covered.maxX - covered.minX;
  const h = covered.maxZ - covered.minZ;
  if (w > (all.maxX - all.minX) * 0.4) return all;
  const cx = (covered.minX + covered.maxX) / 2;
  const cz = (covered.minZ + covered.maxZ) / 2;
  const hx = Math.max(w, h) * 0.95;
  const hz = Math.max(w, h) * 0.65;
  return { minX: cx - hx, maxX: cx + hx, minZ: cz - hz, maxZ: cz + hz };
}

// 이름을 쓸 자리. 가운데가 지도 밖이면 가장자리로 당기고, 그 자리가 다른 동네면 쓰지 않는다
export function labelSpot(a: Area, r: Rect): { x: number; z: number } | null {
  if (inRect(r, a.x, a.z)) return { x: a.x, z: a.z };
  const padX = (r.maxX - r.minX) * 0.08;
  const padZ = (r.maxZ - r.minZ) * 0.05;
  const x = clamp(a.x, r.minX + padX, r.maxX - padX);
  const z = clamp(a.z, r.minZ + padZ, r.maxZ - padZ);
  return inRings(a.border, x, z) ? { x, z } : null;
}

const ramp = (a: number, b: number, v: number): number =>
  Math.min(1, Math.max(0, (v - a) / (b - a)));
// 높이(m)에 따라 동 이름에서 구 이름으로 넘어간다
export const dongAlpha = (h: number): number => ramp(350, 550, h) * (1 - ramp(2200, 2600, h));
export const districtAlpha = (h: number): number => ramp(2300, 2700, h);
