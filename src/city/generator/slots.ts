import { EDGE_ZONE_IDS, edgeHalfX, zoneAt } from '../districts';
import { onBridge } from '../highways';
import { footprintObb, obbBounds, obbOverlap, pointSegmentDistance, type Obb } from '../math';
import { HALF_X, HALF_Z, bankPoint, RIVER, parkWidthAt, riverFrame, surfaceHeight } from '../river';
import { GridHash, segmentBounds } from '../spatial';
import type {
  Block,
  Bridge,
  BuildingSpec,
  DistrictZone,
  Road,
  SlotKind,
  StreetSlot,
  TaxiStand,
  Vec2,
} from '../types';
import { edgeFactor } from './drafts';
import { spotRng, buildableGround, inKeepout, riverSweep } from './ground';
import type { LotsResult } from './lots';
import { standBox } from './taxiStands';

const LANE_CLEAR: Partial<Record<SlotKind, number>> & { busStop: number; other: number } = {
  busStop: 2.5, // m, 차로 끝에서 정류장 쉼터 뒤끝까지
  other: 0.5,
};

const BUS_SPOTS = [
  [0.5, 1],
  [0.5, -1],
  [0.35, 1],
  [0.65, 1],
  [0.35, -1],
  [0.65, -1],
] as const;

export const BUS_GAP = 170; // m, 이 안에서 추첨값이 가장 큰 후보 도로에만 정류장이 선다
const STAND_CLEAR = 1; // m, 로보택시 정차 칸과 거리 소품 사이
const STAND_BUS_CLEAR = 30; // m, 승강장 가운데와 버스 정류장 사이
const SIGN_GAP = 110; // m, 간판 기둥 평균 간격

const SIGN_STREETS = new Set<DistrictZone['kind']>(['sangga', 'nightlife', 'oldtown']);

export function buildSlots(
  seed: number,
  roads: readonly Road[],
  buildings: readonly BuildingSpec[],
  bridges: readonly Bridge[],
  alleys: LotsResult['alleys'],
  keepout: readonly Obb[],
  seam: readonly Block[] = [],
  stands: readonly TaxiStand[] = [],
): StreetSlot[] {
  const hash = new GridHash();
  const footprints = buildings.map(footprintObb);
  footprints.forEach((o, id) => hash.insert(id, obbBounds(o)));
  const slots: StreetSlot[] = [];
  const bays = stands.map(standBox);
  const nearStand = (p: Vec2): boolean =>
    bays.some((s) => Math.hypot(s.x - p.x, s.z - p.z) < STAND_BUS_CLEAR);
  const free = (p: Vec2): boolean => {
    const probe: Obb = { x: p.x, z: p.z, hw: 0.8, hd: 0.8, rotY: 0 };
    for (const id of hash.query(obbBounds(probe))) {
      if (obbOverlap(footprints[id] as Obb, probe)) return false;
    }
    if (inKeepout(keepout, p.x, p.z, 1) || inKeepout(bays, p.x, p.z, STAND_CLEAR)) return false;
    const zone = zoneAt(p.x, p.z);
    return (
      Math.abs(p.x) < edgeHalfX(zone.id) &&
      Math.abs(p.z) < HALF_Z &&
      surfaceHeight(p.x, p.z) > RIVER.waterY + 0.5 &&
      buildableGround(zone, p.x, p.z)
    );
  };
  const lanes = new GridHash();
  roads.forEach((r, id) => {
    if (r.kind !== 'stair')
      lanes.insert(id, segmentBounds(r.a, r.b, r.width / 2 + LANE_CLEAR.busStop));
  });
  const offLanes = (kind: SlotKind, p: Vec2, own?: Road): boolean => {
    const pad = LANE_CLEAR[kind] ?? LANE_CLEAR.other;
    for (const id of lanes.query({ minX: p.x, minZ: p.z, maxX: p.x, maxZ: p.z })) {
      const r = roads[id] as Road;
      if (r !== own && pointSegmentDistance(p, r.a, r.b) < r.width / 2 + pad) return false;
    }
    return true;
  };
  const put = (kind: SlotKind, p: Vec2, rotY: number): void => {
    slots.push({
      kind,
      x: p.x,
      z: p.z,
      y: surfaceHeight(p.x, p.z),
      rotY,
      seed: spotRng(seed, kind, p).int(0, 1e9),
    });
  };
  const add = (kind: SlotKind, p: Vec2, rotY: number, own?: Road): boolean => {
    if (!offLanes(kind, p, own) || !free(p)) return false;
    put(kind, p, rotY);
    return true;
  };
  const along = (r: Road, t: number, side: number, offset: number): Vec2 => {
    const dx = r.b.x - r.a.x;
    const dz = r.b.z - r.a.z;
    const len = Math.hypot(dx, dz);
    return {
      x: r.a.x + dx * t + (-dz / len) * offset * side,
      z: r.a.z + dz * t + (dx / len) * offset * side,
    };
  };
  const roadYaw = (r: Road): number => Math.atan2(-(r.b.z - r.a.z), r.b.x - r.a.x);

  const stops: { p: Vec2; yaw: number; rank: number }[] = [];
  for (const r of roads) {
    const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
    const yaw = roadYaw(r);
    const curb = r.width / 2 + 1.2;
    if (r.kind === 'stair') {
      for (let s = 4, k = 0; s < len; s += 9, k++) {
        add('stairLamp', along(r, s / len, k % 2 ? 1 : -1, r.width / 2 + 0.6), yaw);
      }
      continue;
    }
    if (r.kind !== 'arterial' && r.kind !== 'street') continue;
    const lightStep = r.kind === 'arterial' ? 50 : 120;
    for (let s = lightStep / 2, k = 0; s < len; s += lightStep, k++) {
      const side = k % 2 ? 1 : -1;
      if (!add('streetLight', along(r, s / len, side, curb), yaw, r))
        add('streetLight', along(r, s / len, -side, curb), yaw, r); // 겹친 도로의 차로에 걸리면 건너편 보도로
    }
    if (!SIGN_STREETS.has(r.district)) {
      const treeStep = r.district === 'apartment' || r.kind === 'arterial' ? 40 : 75;
      for (let s = treeStep / 3, k = 0; s < len; s += treeStep, k++) {
        const side = k % 2 ? -1 : 1;
        if (!add('tree', along(r, s / len, side, r.width / 2 + 2), yaw, r))
          add('tree', along(r, s / len, -side, r.width / 2 + 2), yaw, r);
      }
    } else {
      const rng = spotRng(seed, 'signs', along(r, 0.5, 0, 0));
      for (let n = Math.floor(len / SIGN_GAP + rng.next()); n > 0; n--) {
        const t = rng.range(0.1, 0.9);
        const side = rng.chance(0.5) ? 1 : -1;
        if (!add('signPole', along(r, t, side, curb - 0.4), yaw, r))
          add('signPole', along(r, t, -side, curb - 0.4), yaw, r);
      }
    }
    if (len <= 80) continue;
    for (const [t, side] of BUS_SPOTS) {
      const p = along(r, t, side, curb + 0.6);
      if (nearStand(p) || !offLanes('busStop', p, r) || !free(p)) continue;
      stops.push({ p, yaw, rank: spotRng(seed, 'busRank', p).next() });
      break;
    }
  }
  for (const s of stops) {
    const beaten = stops.some(
      (o) => o.rank > s.rank && Math.hypot(o.p.x - s.p.x, o.p.z - s.p.z) < BUS_GAP,
    );
    if (!beaten) put('busStop', s.p, s.yaw);
  }
  for (const side of [-1, 1] as const) {
    for (const x of riverSweep(40, 75)) {
      const f = riverFrame(x);
      const p = bankPoint(x, side, -parkWidthAt(x) / 2);
      if (!spotRng(seed, 'riverStall', p).chance(0.75)) continue;
      if (onBridge(bridges, p, 8)) continue;
      add('pojangmacha', p, Math.atan2(-f.along.z, f.along.x));
    }
  }
  for (const a of alleys) {
    const rng = spotRng(seed, 'alleyStall', a.a);
    if (!rng.chance(0.05)) continue;
    const t = rng.range(0.2, 0.8);
    add(
      'pojangmacha',
      { x: a.a.x + (a.b.x - a.a.x) * t, z: a.a.z + (a.b.z - a.a.z) * t },
      a.zone.gridAngle,
    );
  }
  edgeGreen(seed, add);
  seamTrees(seed, roads, seam, add);
  return slots;
}

const GREEN_STEP = 16; // m

// 확장한 끝 구역의 공원과 지도 끝 띠에 나무를 심는다
function edgeGreen(seed: number, add: (kind: SlotKind, p: Vec2, rotY: number) => void): void {
  for (let x = -HALF_X + GREEN_STEP / 2; x < HALF_X; x += GREEN_STEP) {
    const f = edgeFactor(x);
    if (f >= 1) continue;
    for (let z = -HALF_Z + GREEN_STEP / 2; z < HALF_Z; z += GREEN_STEP) {
      const rng = spotRng(seed, 'edge', { x, z });
      const p = { x: x + rng.range(-6, 6), z: z + rng.range(-6, 6) };
      const zone = zoneAt(p.x, p.z);
      if (!EDGE_ZONE_IDS.has(zone.id)) continue;
      const want = zone.kind === 'park' ? 0.45 : 0.25 * (1 - f); // SEOUL.md 7.4 나무 수 한도
      if (rng.chance(want)) add('tree', p, rng.range(0, Math.PI * 2));
    }
  }
}

// 옛 끝과 확장 띠 사이 선형 공원: 도로 위만 피해 심는다
function seamTrees(
  seed: number,
  roads: readonly Road[],
  seam: readonly Block[],
  add: (kind: SlotKind, p: Vec2, rotY: number) => void,
): void {
  const hash = new GridHash();
  roads.forEach((r, id) => hash.insert(id, segmentBounds(r.a, r.b, r.width / 2 + 2)));
  const onRoad = (p: Vec2): boolean =>
    hash.query({ minX: p.x, maxX: p.x, minZ: p.z, maxZ: p.z }).some((id) => {
      const r = roads[id] as Road;
      return pointSegmentDistance(p, r.a, r.b) < r.width / 2 + 2;
    });
  for (const b of seam) {
    for (let u = -b.w / 2 + 6; u < b.w / 2 - 4; u += 16) {
      for (let v = -b.d / 2 + 6; v < b.d / 2 - 4; v += 16) {
        const c = { x: b.x + u, z: b.z + v };
        const rng = spotRng(seed, 'seam', c);
        const p = { x: c.x + rng.range(-4, 4), z: c.z + rng.range(-4, 4) };
        if (rng.chance(0.5) && !onRoad(p)) add('tree', p, rng.range(0, Math.PI * 2));
      }
    }
  }
}
