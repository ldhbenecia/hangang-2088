import { createRng } from '../core/random';
import { buildingsInAabb, districtAt, zoneAt } from '../city/layout';
import { closestSegmentT } from '../city/math';
import { GridHash, segmentBounds } from '../city/spatial';
import type { DistrictKind, Layout, Road, StreetSlot } from '../city/types';
import { SIDEWALK_H } from './roads';
import { ZONE_STATIONS, nameEntrances, stationNear } from './stations';

export type PropKind = 'subway' | 'vending' | 'kiosk' | 'bench' | 'robotPod' | 'mobility';

export interface StreetProp {
  kind: PropKind;
  x: number;
  y: number;
  z: number;
  yaw: number; // 로컬 +x가 도로 방향, 로컬 -z가 도로 쪽
  seed: number;
  station?: string; // subway만: 실제 역 이름
  sign?: StationSign; // subway만: 기둥 꼭대기 역 이름판 자리
}

// 양면 판. 중심은 판 두께 가운데, n은 한쪽 면의 법선(수평), 단위 m
export interface StationSign {
  x: number;
  y: number;
  z: number;
  nx: number;
  nz: number;
  w: number;
  h: number;
  t: number;
}

export interface BusStopStation {
  slot: number; // L.slots 인덱스
  station: string;
}

type Density = 'dense' | 'mid' | 'sparse';

const DENSE = new Set<DistrictKind>([
  'core',
  'midtown',
  'megacore',
  'sangga',
  'nightlife',
  'corridor',
]);
const SPARSE = new Set<DistrictKind>(['hillside', 'industrial', 'datacenter', 'palace']);

export function densityOf(d: DistrictKind): Density {
  if (DENSE.has(d)) return 'dense';
  return SPARSE.has(d) ? 'sparse' : 'mid';
}

const CHANCE: Record<Density, number> = { dense: 0.8, mid: 0.3, sparse: 0.08 };

export const SIZE: Record<PropKind, readonly [w: number, d: number]> = {
  subway: [3.2, 6],
  vending: [2.4, 0.9],
  kiosk: [0.8, 0.6],
  bench: [2, 0.7],
  robotPod: [1.8, 1.2],
  mobility: [4.2, 1],
};

const SUBWAY_GAP = 220; // m, 지하철 입구 사이 최소 거리

function pickKind(
  density: Density,
  anchor: StreetSlot['kind'],
  arterial: boolean,
  roll: number,
): PropKind {
  if (anchor === 'busStop') return roll < 0.5 ? 'vending' : 'mobility';
  if (density === 'dense') {
    if (arterial && roll < 0.3) return 'subway';
    if (roll < 0.34) return 'vending';
    if (roll < 0.52) return 'kiosk';
    if (roll < 0.7) return 'robotPod';
    if (roll < 0.86) return 'mobility';
    return 'bench';
  }
  if (arterial && roll < 0.15) return 'subway';
  if (roll < 0.45) return 'bench';
  if (roll < 0.7) return 'mobility';
  if (roll < 0.9) return 'vending';
  return 'robotPod';
}

export const SUB_W = 3.2;
export const SUB_D = 6;
export const SIGN = { lx: SUB_W / 2 + 0.4, lz: -SUB_D / 2 + 0.3, y: 2.9, w: 1.6, h: 0.56, t: 0.06 };

export function stationSign(p: StreetProp): StationSign {
  const c = Math.cos(p.yaw);
  const s = Math.sin(p.yaw);
  return {
    x: p.x + c * SIGN.lx + s * SIGN.lz,
    y: p.y + SIGN.y,
    z: p.z - s * SIGN.lx + c * SIGN.lz,
    nx: c,
    nz: -s,
    w: SIGN.w,
    h: SIGN.h,
    t: SIGN.t,
  };
}

const planCache = new WeakMap<Layout, StreetProp[]>();

// buildings와 neon이 같이 부르므로 layout마다 한 번만 계산한다
export function planStreetProps(L: Layout): StreetProp[] {
  let out = planCache.get(L);
  if (!out) {
    out = computeStreetProps(L);
    planCache.set(L, out);
  }
  return out;
}

export function busStopStations(L: Layout): BusStopStation[] {
  const subways = planStreetProps(L).filter(
    (p): p is StreetProp & { station: string } => p.kind === 'subway' && !!p.station,
  );
  const out: BusStopStation[] = [];
  L.slots.forEach((s, slot) => {
    if (s.kind === 'busStop') out.push({ slot, station: stationNear(s.x, s.z, subways) });
  });
  return out;
}

function computeStreetProps(L: Layout): StreetProp[] {
  const roads = L.roads.filter((r) => r.kind !== 'stair');
  const grid = new GridHash(32);
  roads.forEach((r, id) => grid.insert(id, segmentBounds(r.a, r.b, r.width / 2 + 8)));
  const taken = new GridHash(16);
  const boxes: { x: number; z: number; r: number }[] = [];
  const claim = (x: number, z: number, r: number): boolean => {
    const b = { minX: x - r, minZ: z - r, maxX: x + r, maxZ: z + r };
    for (const id of taken.query(b)) {
      const o = boxes[id];
      if (o && Math.hypot(o.x - x, o.z - z) < o.r + r) return false;
    }
    taken.insert(boxes.length, b);
    boxes.push({ x, z, r });
    return true;
  };
  for (const s of L.slots) claim(s.x, s.z, s.kind === 'busStop' ? 2.6 : 0.7);

  const nearest = (x: number, z: number): { r: Road; t: number; d: number } | null => {
    let best: { r: Road; t: number; d: number } | null = null;
    for (const id of grid.query({ minX: x, minZ: z, maxX: x, maxZ: z })) {
      const r = roads[id];
      if (!r) continue;
      const t = closestSegmentT({ x, z }, r.a, r.b);
      const d = Math.hypot(x - (r.a.x + (r.b.x - r.a.x) * t), z - (r.a.z + (r.b.z - r.a.z) * t));
      if (!best || d < best.d) best = { r, t, d };
    }
    return best;
  };
  const offRoads = (x: number, z: number, pad: number): boolean =>
    grid.query({ minX: x, minZ: z, maxX: x, maxZ: z }).every((id) => {
      const r = roads[id];
      if (!r) return true;
      const t = closestSegmentT({ x, z }, r.a, r.b);
      const d = Math.hypot(x - (r.a.x + (r.b.x - r.a.x) * t), z - (r.a.z + (r.b.z - r.a.z) * t));
      return d > r.width / 2 + pad;
    });

  const subways: { x: number; z: number }[] = [];
  const out: StreetProp[] = [];
  type Rng = ReturnType<typeof createRng>;
  const place = (
    s: StreetSlot,
    rng: Rng,
    choose: (r: Road) => PropKind | null,
  ): StreetProp | null => {
    const near = nearest(s.x, s.z);
    if (!near) return null;
    const { r } = near;
    const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
    if (len < 1) return null;
    const ax = (r.b.x - r.a.x) / len;
    const az = (r.b.z - r.a.z) / len;
    const cx = r.a.x + (r.b.x - r.a.x) * near.t;
    const cz = r.a.z + (r.b.z - r.a.z) * near.t;
    let nx = s.x - cx;
    let nz = s.z - cz;
    const nl = Math.hypot(nx, nz);
    if (nl < 0.5) return null;
    nx /= nl;
    nz /= nl;
    const kind = choose(r);
    if (!kind) return null;
    if (kind === 'subway' && subways.some((p) => Math.hypot(p.x - s.x, p.z - s.z) < SUBWAY_GAP))
      return null;
    const [w, d] = SIZE[kind];
    const along =
      (rng.chance(0.5) ? 1 : -1) * rng.range(w / 2 + (s.kind === 'busStop' ? 3.4 : 1.6), w / 2 + 6);
    const back = kind === 'subway' ? 1.2 : 0.2;
    const off = nl + back + d / 2;
    const px = cx + ax * along + nx * off;
    const pz = cz + az * along + nz * off;
    const rad = Math.hypot(w, d) / 2;
    if (!offRoads(px, pz, rad * 0.6) || !offRoads(px + ax * w * 0.5, pz + az * w * 0.5, 0.3))
      return null;
    if (!offRoads(px - ax * w * 0.5, pz - az * w * 0.5, 0.3)) return null;
    if (buildingsInAabb(L, px - rad, pz - rad, px + rad, pz + rad).length > 0) return null;
    if (!claim(px, pz, rad)) return null;
    if (kind === 'subway') subways.push({ x: px, z: pz });
    const yaw = Math.atan2(nx, nz);
    const p = { kind, x: px, y: s.y + SIDEWALK_H, z: pz, yaw, seed: rng.int(0, 1e9) };
    out.push(p);
    return p;
  };

  for (const s of L.slots) {
    if (s.kind !== 'streetLight' && s.kind !== 'signPole' && s.kind !== 'busStop') continue;
    const rng = createRng(s.seed ^ 0x2c1b3c6d);
    const density = densityOf(districtAt(s.x, s.z));
    if (s.kind !== 'busStop' && !rng.chance(CHANCE[density])) continue;
    place(s, rng, (r) => pickKind(density, s.kind, r.kind === 'arterial', rng.next()));
  }

  // 두 번째 단계: 역 목록이 있는 구역은 역 수만큼 입구를 채운다(첫 단계 배치는 그대로)
  const perZone = new Map<string, number>();
  for (const p of out) {
    if (p.kind !== 'subway') continue;
    const id = zoneAt(p.x, p.z).id;
    perZone.set(id, (perZone.get(id) ?? 0) + 1);
  }
  for (const s of L.slots) {
    if (s.kind !== 'streetLight' && s.kind !== 'signPole') continue;
    const id = zoneAt(s.x, s.z).id;
    const want = ZONE_STATIONS[id]?.length ?? 0;
    const have = perZone.get(id) ?? 0;
    if (have >= want) continue;
    const rng = createRng(s.seed ^ 0x5b17e2a1);
    const p = place(s, rng, (r) =>
      r.kind === 'arterial' || r.kind === 'street' ? 'subway' : null,
    );
    if (p) perZone.set(id, have + 1);
  }
  const entrances = out.filter((p) => p.kind === 'subway');
  const names = nameEntrances(entrances);
  entrances.forEach((p, i) => {
    p.station = names[i];
    p.sign = stationSign(p);
  });
  return out;
}
