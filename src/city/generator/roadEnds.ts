import { zoneAt, zoneBank } from '../districts';
import { onAtGradeHighway } from '../highways';
import type { Obb } from '../math';
import { waterClear } from '../river';
import { GridHash, segmentBounds, type Bounds } from '../spatial';
import type { Bridge, Road, Vec2 } from '../types';
import { buildableGround, hasGrid, inKeepout } from './ground';
import { underLowDeck } from './roads';

export type EndKind =
  | 'joined'
  | 'bridge'
  | 'edge'
  | 'water'
  | 'park'
  | 'hill'
  | 'keepout'
  | 'deck'
  | 'highway' // 올림픽대로(지면 고속도로) 앞에서 끝남
  | 'dead';

const REACH = 40; // m, 끊긴 끝을 이웃 도로까지 늘리는 최대 길이
const TRIM = 70; // m, 이웃이 없으면 마지막 교차점까지 잘라 내는 최대 토막
const STEP = 2;
const PARALLEL_COS = 0.97;
const TOUCH = 1.5;
const MIN_PIECE = 24; // m, 큰길 옆을 잘라 낸 뒤 남는 이보다 짧은 조각은 버린다
const STUB = 16; // m, 이보다 짧은데 한쪽이 막힌 토막은 지운다 // m, 다른 도로 면에 이만큼 가까우면 이어진 끝

export interface EndContext {
  bridges: readonly Bridge[];
  keepout: readonly Obb[];
  box: Bounds; // 도로 끝이 닿은 범위, 여기서 15 m 안은 지도 가장자리
}

const unit = (r: Road): { len: number; dx: number; dz: number } => {
  const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z) || 1;
  return { len, dx: (r.b.x - r.a.x) / len, dz: (r.b.z - r.a.z) / len };
};

export function onRoad(o: Road, x: number, z: number, pad: number): boolean {
  const { len, dx, dz } = unit(o);
  const rx = x - o.a.x;
  const rz = z - o.a.z;
  const s = rx * dx + rz * dz;
  return s >= -pad && s <= len + pad && Math.abs(-rx * dz + rz * dx) <= o.width / 2 + pad;
}

function blockedAt(r: Road, x: number, z: number, ctx: EndContext): EndKind | null {
  const half = r.width / 2 + 1;
  if (!waterClear(x, z, half)) return 'water';
  const zone = zoneAt(x, z);
  if (!hasGrid(zone) || zone.kind === 'palace' || (zone.kind === 'apartment' && zoneBank(zone.id)))
    return 'park'; // 공원, 궁, 강변 아파트 띠는 격자 도로를 들이지 않는다
  if (!buildableGround(zone, x, z)) return 'hill';
  if (inKeepout(ctx.keepout, x, z, half)) return 'keepout';
  if (underLowDeck(ctx.bridges, x, z, half)) return 'deck';
  if (onAtGradeHighway(x, z, half)) return 'highway';
  return null;
}

const outward = (r: Road, end: 'a' | 'b'): Vec2 => {
  const { dx, dz } = unit(r);
  return end === 'b' ? { x: dx, z: dz } : { x: -dx, z: -dz };
};

class RoadIndex {
  private grid = new GridHash();
  constructor(readonly roads: readonly Road[]) {
    roads.forEach((r, i) => this.grid.insert(i, segmentBounds(r.a, r.b, r.width / 2 + REACH)));
  }
  near(x: number, z: number): number[] {
    return this.grid.query({ minX: x, maxX: x, minZ: z, maxZ: z });
  }
}

function classify(ix: RoadIndex, i: number, end: 'a' | 'b', ctx: EndContext): EndKind {
  const r = ix.roads[i] as Road;
  const e = r[end];
  const touch = ix
    .near(e.x, e.z)
    .some((j) => j !== i && onRoad(ix.roads[j] as Road, e.x, e.z, TOUCH));
  if (touch) return 'joined';
  if (
    ctx.bridges.some((b) =>
      [b.landA, b.landB].some((l) => Math.hypot(l.x - e.x, l.z - e.z) < b.width / 2 + 12),
    )
  )
    return 'bridge';
  const { box } = ctx;
  if (e.x < box.minX + 15 || e.x > box.maxX - 15 || e.z < box.minZ + 15 || e.z > box.maxZ - 15)
    return 'edge';
  const u = outward(r, end);
  for (const k of [4, 10, 16]) {
    const why = blockedAt(r, e.x + u.x * k, e.z + u.z * k, ctx);
    if (why) return why;
  }
  return 'dead';
}

export function roadBox(roads: readonly Road[]): Bounds {
  const b: Bounds = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (const r of roads) {
    for (const p of [r.a, r.b]) {
      b.minX = Math.min(b.minX, p.x);
      b.maxX = Math.max(b.maxX, p.x);
      b.minZ = Math.min(b.minZ, p.z);
      b.maxZ = Math.max(b.maxZ, p.z);
    }
  }
  return b;
}

export function roadEndKinds(
  roads: readonly Road[],
  ctx: EndContext,
): { a: EndKind; b: EndKind }[] {
  const ix = new RoadIndex(roads);
  return roads.map((r, i) =>
    r.kind === 'stair'
      ? { a: 'joined', b: 'joined' }
      : { a: classify(ix, i, 'a', ctx), b: classify(ix, i, 'b', ctx) },
  );
}

// r의 중심선이 o의 중심선과 만나는 r 위 거리(끝 e에서 바깥쪽 u로)
function meet(e: Vec2, u: Vec2, o: Road): number | null {
  const ox = o.b.x - o.a.x;
  const oz = o.b.z - o.a.z;
  const den = u.x * oz - u.z * ox;
  if (Math.abs(den) < 0.5 * Math.hypot(ox, oz)) return null; // 30° 안쪽은 교차가 아니라 나란한 길
  return ((o.a.x - e.x) * oz - (o.a.z - e.z) * ox) / den;
}

function extend(ix: RoadIndex, i: number, end: 'a' | 'b', ctx: EndContext): boolean {
  const r = ix.roads[i] as Road;
  const e = r[end];
  const u = outward(r, end);
  const parallel = (o: Road): boolean => {
    const g = unit(o);
    return Math.abs(u.x * g.dx + u.z * g.dz) >= PARALLEL_COS;
  };
  for (let k = STEP; k <= REACH; k += STEP) {
    const x = e.x + u.x * k;
    const z = e.z + u.z * k;
    for (const j of ix.near(x, z)) {
      const o = ix.roads[j] as Road;
      if (j === i || o.kind === 'stair') continue;
      if (parallel(o) && onRoad(o, x, z, r.width / 2 - 0.5)) return false; // 나란한 길 옆으로 늘이면 두 면이 겹친다
      if (!onRoad(o, x, z, 0)) continue;
      const t = meet(e, u, o);
      if (t !== null) {
        r[end] = { x: e.x + u.x * t, z: e.z + u.z * t };
        return true;
      }
      const near = Math.hypot(o.a.x - x, o.a.z - z) < Math.hypot(o.b.x - x, o.b.z - z) ? o.a : o.b;
      if (Math.hypot(near.x - x, near.z - z) > 2 * STEP + o.width / 2) return false; // 나란한 길에 비스듬히 들어가면 면이 겹친다
      r[end] = { x: near.x, z: near.z };
      return true;
    }
    if (blockedAt(r, x, z, ctx)) return false;
  }
  return false;
}

function trim(ix: RoadIndex, i: number, end: 'a' | 'b'): boolean {
  const r = ix.roads[i] as Road;
  const e = r[end];
  const u = outward(r, end);
  const { len } = unit(r);
  let best: number | null = null;
  for (const j of ix.near(e.x, e.z)) {
    const o = ix.roads[j] as Road;
    if (j === i || o.kind === 'stair') continue;
    const t = meet(e, u, o);
    if (t === null || t >= 0 || -t > TRIM || len + t < 8) continue; // t < 0: 도로 안쪽
    const p = { x: e.x + u.x * t, z: e.z + u.z * t };
    if (!onRoad(o, p.x, p.z, 0)) continue;
    if (best === null || t > best) best = t;
  }
  if (best === null) return false;
  r[end] = { x: e.x + u.x * best, z: e.z + u.z * best };
  return true;
}

// 넓은 길(같은 폭이면 먼저 난 길) 면 안을 나란히 달리는 구간을 잘라 낸다. 두 면이 같은 높이로 겹쳐 깜박인다
export function clipParallel(roads: readonly Road[]): Road[] {
  const ix = new RoadIndex(roads);
  const out: Road[] = [];
  roads.forEach((r, i) => {
    if (r.kind === 'stair') {
      out.push(r);
      return;
    }
    const f = unit(r);
    const cut: boolean[] = [];
    const n = Math.max(1, Math.round(f.len));
    const keepers = ix
      .near((r.a.x + r.b.x) / 2, (r.a.z + r.b.z) / 2)
      .map((j) => ({ j, o: roads[j] as Road }))
      .filter(({ j, o }) => {
        if (j === i || o.kind === 'stair' || o.width < r.width || (o.width === r.width && j > i))
          return false;
        const g = unit(o);
        return Math.abs(f.dx * g.dx + f.dz * g.dz) >= PARALLEL_COS;
      });
    if (keepers.length === 0) {
      out.push(r);
      return;
    }
    for (let k = 0; k <= n; k++) {
      const x = r.a.x + f.dx * ((k * f.len) / n);
      const z = r.a.z + f.dz * ((k * f.len) / n);
      cut.push(keepers.some(({ o }) => onRoad({ ...o, width: o.width + r.width - 1 }, x, z, -1)));
    }
    let start: number | null = null;
    for (let k = 0; k <= n + 1; k++) {
      const free = k <= n && !cut[k];
      if (free && start === null) start = k;
      if (!free && start !== null) {
        const t0 = (start * f.len) / n;
        const t1 = ((k - 1) * f.len) / n;
        if (t1 - t0 >= MIN_PIECE) {
          const at = (t: number): Vec2 => ({ x: r.a.x + f.dx * t, z: r.a.z + f.dz * t });
          out.push({ ...r, a: start === 0 ? r.a : at(t0), b: k - 1 === n ? r.b : at(t1) });
        }
        start = null;
      }
    }
  });
  return out;
}

// 구역 경계에서 끊긴 격자 도로를 이웃 도로까지 잇고, 이을 곳이 없으면 마지막 교차점까지 잘라 막다른 토막을 없앤다
export function joinRoadEnds(
  roads: readonly Road[],
  bridges: readonly Bridge[],
  keepout: readonly Obb[],
): Road[] {
  const out = clipParallel(roads).map((r) => ({ ...r, a: { ...r.a }, b: { ...r.b } }));
  const ctx: EndContext = { bridges, keepout, box: roadBox(roads) };
  const ix = new RoadIndex(out);
  out.forEach((r, i) => {
    if (r.kind === 'stair') return;
    for (const end of ['a', 'b'] as const) {
      if (classify(ix, i, end, ctx) !== 'dead') continue;
      if (!extend(ix, i, end, ctx)) trim(ix, i, end);
    }
  });
  const kinds = roadEndKinds(out, ctx);
  return out.filter((r, i) => {
    const k = kinds[i] as { a: EndKind; b: EndKind };
    return unit(r).len >= STUB || (k.a !== 'dead' && k.b !== 'dead');
  });
}
