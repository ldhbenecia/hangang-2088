import { SIDEWALK } from '../constants';
import { baseKind } from '../kinds';
import {
  closestSegmentT,
  footprintObb,
  obbBounds,
  obbOverlap,
  obbSegmentDistance,
  sideNormal,
  toLocal,
  type Obb,
} from '../math';
import { surfaceHeight } from '../river';
import { GridHash, segmentBounds } from '../spatial';
import type {
  Block,
  BuildingSpec,
  Highway,
  Landmark,
  LandmarkId,
  Road,
  TaxiStand,
  Vec2,
} from '../types';
import { inKeepout, spotRng } from './ground';

export const TAXI_BAY = { len: 6.5, depth: 2.5, taper: 8 } as const; // m, 정차 칸 하나와 앞뒤 드나드는 길이
export const TAXI_GAP = 140; // m, 이 안에서 순위가 가장 높은 후보만 남는다
const LANDMARK_GAP = 50; // m, 이름난 시설끼리는 이만큼만 떨어지면 둘 다 둔다
const LOBBY_MIN_H = 90; // m, 로비 앞에 승강장을 둘 업무 빌딩
const MEET_CLEAR = 8; // m, 다른 도로 면에서 띄우는 거리(건널목 4 m와 신호 대기 줄)
const SIDE_CLEAR = 6; // m, 좁은 곁길에서
const END_CLEAR = 10; // m, 도로 끝에서
const WALK_LEFT = 1.5; // m, 정차 칸과 건물 사이에 남길 보도
const PILLAR_CLEAR = 3; // m
const FRONT_REACH = 80; // m, 랜드마크 모서리에서 승강장까지
// m, 문 앞에서 길을 따라 비켜 보는 거리(0, -4, 4, -8, …)
const shifts = (max: number): number[] =>
  Array.from({ length: max / 2 + 1 }, (_, i) => (i % 2 ? -4 : 4) * Math.ceil(i / 2));
const OFFICE_SHIFTS = shifts(32);
const LANDMARK_SHIFTS = shifts(72);

// 이름난 시설 가운데 차로 찾아오는 곳
const STAND_LANDMARKS: ReadonlyMap<LandmarkId, TaxiStand['reason']> = new Map([
  ['seoul-station', 'station'],
  ['yongsan-apex', 'landmark'],
  ['yeouido-gold', 'landmark'],
  ['yeouido-parc1', 'landmark'],
  ['yeouido-assembly', 'landmark'],
  ['jamsil-blade', 'landmark'],
  ['jamsil-stadium', 'landmark'],
  ['yeongdong-hall', 'landmark'],
  ['sangam-stadium', 'landmark'],
  ['dongdaemun-plaza', 'landmark'],
  ['seoul-cityhall', 'landmark'],
]);

interface Site {
  roads: readonly Road[];
  buildings: readonly BuildingSpec[];
  blocks: readonly Block[];
  highways: readonly Highway[];
  landmarks: readonly Landmark[];
  keepout: readonly Obb[];
}

type Draft = Omit<TaxiStand, 'id'> & { rank: number };

export const standBox = (
  s: Pick<TaxiStand, 'x' | 'z' | 'rotY' | 'length' | 'taper' | 'depth'>,
): Obb => ({
  x: s.x,
  z: s.z,
  hw: s.length / 2 + s.taper, // 테이퍼까지
  hd: s.depth / 2,
  rotY: s.rotY,
});

// 둥글린 대로는 짧은 토막으로 이어진다: 끝을 맞대고 거의 곧게 이어지는 토막은 교차로가 아니다
const continues = (r: Road, end: Vec2, o: Road): boolean => {
  const near = Math.hypot(o.a.x - end.x, o.a.z - end.z) < 1;
  if (!near && Math.hypot(o.b.x - end.x, o.b.z - end.z) >= 1) return false;
  const cross = (r.b.x - r.a.x) * (o.b.z - o.a.z) - (r.b.z - r.a.z) * (o.b.x - o.a.x);
  const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z) * Math.hypot(o.b.x - o.a.x, o.b.z - o.a.z);
  return o.width === r.width && Math.abs(cross) < 0.2 * len;
};

const aligned = (a: number, b: number): boolean => Math.abs(Math.sin(2 * (a - b))) < 0.01;

export function makeTaxiStands(seed: number, site: Site): TaxiStand[] {
  const { roads, buildings, blocks, highways, landmarks, keepout } = site;
  const reach = MEET_CLEAR + 1;
  const roadHash = new GridHash();
  roads.forEach((r, i) => roadHash.insert(i, segmentBounds(r.a, r.b, r.width / 2 + reach)));
  const feet = buildings.map(footprintObb);
  const footHash = new GridHash();
  feet.forEach((o, i) => footHash.insert(i, obbBounds(o)));
  const slabs = blocks.map((b): Obb => {
    const walk = SIDEWALK[b.district] ?? 0;
    return { x: b.x, z: b.z, hw: b.w / 2 + walk, hd: b.d / 2 + walk, rotY: b.rotY };
  });
  const slabHash = new GridHash();
  slabs.forEach((o, i) => slabHash.insert(i, obbBounds(o)));
  const pillars = highways.flatMap((h) => h.pillars);

  const fits = (o: Obb, own: Road): boolean => {
    const bounds = obbBounds(o);
    for (const i of roadHash.query(bounds)) {
      const r = roads[i] as Road;
      if (r === own || r.kind === 'stair') continue;
      const onward = continues(own, own.a, r) || continues(own, own.b, r);
      const clear = onward ? -0.4 : r.kind === 'alley' ? 3 : r.width < 8 ? SIDE_CLEAR : MEET_CLEAR;
      if (obbSegmentDistance(o, r.a, r.b) < r.width / 2 + clear) return false;
    }
    if (footHash.query(bounds).some((i) => obbOverlap(o, feet[i] as Obb, WALK_LEFT))) return false;
    // 보도 판은 판과 나란한 칸만 파낼 수 있다(buildings/roads.ts)
    if (
      slabHash.query(bounds).some((i) => {
        const s = slabs[i] as Obb;
        return !aligned(s.rotY, o.rotY) && obbOverlap(o, s);
      })
    )
      return false;
    if (inKeepout(keepout, o.x, o.z, o.hw)) return false;
    if (
      pillars.some((p) => {
        const l = toLocal(p.x - o.x, p.z - o.z, o.rotY);
        return Math.abs(l.x) < o.hw + PILLAR_CLEAR && Math.abs(l.z) < o.hd + PILLAR_CLEAR;
      })
    )
      return false;
    return [-1, 0, 1].every((k) => {
      const x = o.x + Math.cos(o.rotY) * o.hw * k;
      const z = o.z - Math.sin(o.rotY) * o.hw * k;
      return surfaceHeight(x, z) === 0;
    });
  };

  // door에서 가장 가까운 r의 가장자리에 줄을 놓는다
  const draft = (
    r: Road,
    door: Vec2,
    sizes: readonly number[],
    reason: TaxiStand['reason'],
    name: string,
  ): Draft | null => {
    const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
    const ux = (r.b.x - r.a.x) / len;
    const uz = (r.b.z - r.a.z) / len;
    const at = closestSegmentT(door, r.a, r.b) * len;
    const l = -(door.x - r.a.x) * uz + (door.z - r.a.z) * ux;
    const dir = l > 0 ? 1 : -1; // roadLanes와 같이 진행 방향 오른쪽
    const endClear = (end: Vec2): number =>
      roads.some((o) => o !== r && continues(r, end, o)) ? 1 : END_CLEAR;
    const [clearA, clearB] = [endClear(r.a), endClear(r.b)];
    const off = dir * (r.width / 2 + TAXI_BAY.depth / 2);
    for (const shift of reason === 'office' ? OFFICE_SHIFTS : LANDMARK_SHIFTS) {
      for (const bays of sizes) {
        const length = bays * TAXI_BAY.len;
        const half = length / 2 + TAXI_BAY.taper;
        const s = at + shift;
        if (s < half + clearA || s > len - half - clearB) continue;
        const x = r.a.x + ux * s - uz * off;
        const z = r.a.z + uz * s + ux * off;
        const rotY = Math.atan2(-uz, ux);
        const box: Obb = { x, z, hw: half, hd: TAXI_BAY.depth / 2, rotY };
        if (!fits(box, r)) continue;
        const rng = spotRng(seed, 'taxiStand', { x, z });
        const rank = rng.next() + (reason === 'office' ? 0 : 1);
        return {
          roadId: r.id,
          dir,
          s,
          length,
          taper: TAXI_BAY.taper,
          depth: TAXI_BAY.depth,
          bays,
          x,
          y: 0,
          z,
          rotY,
          seed: rng.int(0, 1e9),
          reason,
          name,
          rank,
        };
      }
    }
    return null;
  };

  const wide = roads.filter((r) => (r.kind === 'arterial' || r.kind === 'street') && r.width >= 12);
  const wideHash = new GridHash();
  wide.forEach((r, i) => wideHash.insert(i, segmentBounds(r.a, r.b, r.width / 2)));
  const front = (from: Vec2, within: number, ok: (p: Vec2) => boolean): Road[] => {
    const box = {
      minX: from.x - within,
      maxX: from.x + within,
      minZ: from.z - within,
      maxZ: from.z + within,
    };
    return wideHash
      .query(box)
      .map((i) => {
        const r = wide[i] as Road;
        const t = closestSegmentT(from, r.a, r.b);
        const p = { x: r.a.x + (r.b.x - r.a.x) * t, z: r.a.z + (r.b.z - r.a.z) * t };
        return { r, p, d: Math.hypot(p.x - from.x, p.z - from.z) - r.width / 2 };
      })
      .filter((q) => q.d < within && ok(q.p))
      .sort((p, q) => p.d - q.d)
      .map((q) => q.r);
  };

  const drafts: Draft[] = [];
  for (const m of landmarks) {
    const reason = STAND_LANDMARKS.get(m.id);
    if (!reason) continue;
    const within = Math.hypot(m.w, m.d) / 2 + FRONT_REACH;
    for (const r of front(m, within, () => true)) {
      const d = draft(r, m, [4, 3], reason, m.name) ?? draft(r, m, [2], reason, m.name);
      if (!d || Math.hypot(d.x - m.x, d.z - m.z) > within) continue;
      drafts.push(d);
      break;
    }
  }
  for (const b of buildings) {
    if (b.h < LOBBY_MIN_H || b.tags.landmark) continue;
    const base = baseKind(b.district);
    if (base !== 'core' && base !== 'midtown') continue;
    const n = sideNormal(b.front, b.rotY);
    const half = (b.front === 'px' || b.front === 'nx' ? b.w : b.d) / 2;
    const door = { x: b.x + n.x * half, z: b.z + n.z * half };
    const ahead = (p: Vec2): boolean =>
      (p.x - door.x) * n.x + (p.z - door.z) * n.z > 0.9 * Math.hypot(p.x - door.x, p.z - door.z);
    const r = front(door, 14, ahead)[0];
    const d = r && draft(r, door, [3, 2], 'office', b.tags.name);
    if (d) drafts.push(d);
  }
  const beaten = (d: Draft): boolean =>
    drafts.some((o) => {
      const gap = d.reason !== 'office' && o.reason !== 'office' ? LANDMARK_GAP : TAXI_GAP;
      return o.rank > d.rank && Math.hypot(o.x - d.x, o.z - d.z) < gap;
    });
  return drafts.filter((d) => !beaten(d)).map(({ rank: _, ...d }, id) => ({ id, ...d }));
}
