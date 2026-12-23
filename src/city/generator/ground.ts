import { createRng, type Rng } from '../../core/random';
import { hashString, obbBounds, obbSegmentDistance, toLocal, toWorld, type Obb } from '../math';
import { PALACE_RECT, isForest, MOUNTAIN_RANGES, terrainHeight } from '../river';
import { GridHash, segmentBounds } from '../spatial';
import type { DistrictZone, Vec2 } from '../types';
import { CORE_HALF_X, HALF_X } from '../constants';

export const zoneRng = (seed: number, key: string): Rng =>
  createRng((seed ^ hashString(key)) >>> 0);

// 자리에서 만든 시드: 다른 도로가 늘거나 줄어도 그 자리의 값은 그대로다
export const spotRng = (seed: number, key: string, p: Vec2): Rng =>
  zoneRng(seed, `${key}:${Math.round(p.x * 10)},${Math.round(p.z * 10)}`);

interface Capsule {
  a: Vec2;
  b: Vec2;
  half: number;
}

export class Obstacles {
  readonly list: Capsule[] = [];
  readonly hash = new GridHash();
  add(a: Vec2, b: Vec2, half: number): void {
    this.hash.insert(this.list.length, segmentBounds(a, b, half));
    this.list.push({ a, b, half });
  }
  blocked(o: Obb): boolean {
    for (const i of this.hash.query(obbBounds(o))) {
      const c = this.list[i] as Capsule;
      if (obbSegmentDistance(o, c.a, c.b) < c.half) return true;
    }
    return false;
  }
}

export function gridToWorld(zone: DistrictZone, u: number, v: number): Vec2 {
  const o = toWorld(u, v, zone.gridAngle);
  return { x: zone.origin.x + o.x, z: zone.origin.z + o.z };
}

export function gridRange(zone: DistrictZone): { u0: number; u1: number; v0: number; v1: number } {
  let u0 = Infinity;
  let u1 = -Infinity;
  let v0 = Infinity;
  let v1 = -Infinity;
  for (const p of zone.gridBounds ?? zone.polygon) {
    const l = toLocal(p.x - zone.origin.x, p.z - zone.origin.z, zone.gridAngle);
    u0 = Math.min(u0, l.x);
    u1 = Math.max(u1, l.x);
    v0 = Math.min(v0, l.z);
    v1 = Math.max(v1, l.z);
  }
  return { u0, u1, v0, v1 };
}

export const FLAT_GROUND = 6; // m, hillside 밖 구역이 짓거나 길을 내는 최고 지면

export const onRange = (x: number, z: number): boolean =>
  MOUNTAIN_RANGES.some((r) => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1);

// 산자락은 숲으로 비워 둔다: 숲이 아니고, hillside가 아니면 FLAT_GROUND 이하만
export function buildableGround(zone: DistrictZone, x: number, z: number): boolean {
  if (!onRange(x, z)) return true;
  const h = terrainHeight(x, z);
  if (h <= 0) return true;
  if (zone.kind !== 'hillside' && h > FLAT_GROUND) return false;
  return !isForest(x, z);
}

export const PALACE_FRONT_DEPTH = 24; // m, 궁 담 앞 보도와 사직로 띠
export const inKeepout = (keepout: readonly Obb[], x: number, z: number, pad: number): boolean =>
  keepout.some((k) => {
    const l = toLocal(x - k.x, z - k.z, k.rotY);
    return Math.abs(l.x) <= k.hw + pad && Math.abs(l.z) <= k.hd + pad;
  });

export function sidesFlat(corners: readonly Vec2[], zone: DistrictZone): boolean {
  if (zone.kind === 'hillside') return true;
  for (let i = 0; i < 4; i++) {
    const a = corners[i] as Vec2;
    const b = corners[(i + 1) % 4] as Vec2;
    const mx = (a.x + b.x) / 2;
    const mz = (a.z + b.z) / 2;
    if (onRange(mx, mz) && terrainHeight(mx, mz) > FLAT_GROUND) return false;
  }
  return true;
}

export const PALACE_FRONT: Obb = {
  x: (PALACE_RECT.x0 + PALACE_RECT.x1) / 2,
  z: PALACE_RECT.z1 + PALACE_FRONT_DEPTH / 2,
  hw: (PALACE_RECT.x1 - PALACE_RECT.x0) / 2,
  hd: PALACE_FRONT_DEPTH / 2,
  rotY: 0,
};

export function hasGrid(zone: DistrictZone): boolean {
  return zone.kind !== 'riverside' && zone.kind !== 'park' && zone.roadPitch > 0;
}

// 강을 따라 x를 훑는 시드 루프용: 확장 전 범위를 먼저, 늘어난 서쪽과 동쪽 끝을 나중에 돌려 기존 난수 순서를 지킨다
export function riverSweep(margin: number, step: number): number[] {
  const out: number[] = [];
  const run = (x: number, dx: number, lo: number, hi: number): void => {
    for (; x >= lo && x <= hi; x += dx) out.push(x);
  };
  const core = CORE_HALF_X - margin;
  run(-core, step, -core, core);
  const last = out.at(-1) as number;
  run(-core - step, -step, -HALF_X + margin, 0);
  run(last + step, step, 0, HALF_X - margin);
  return out;
}
