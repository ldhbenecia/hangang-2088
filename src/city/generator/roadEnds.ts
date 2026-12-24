import { EDGE_ZONE_IDS, edgeHalfX, zoneAt, zoneBank } from '../districts';
import { onAtGradeHighway } from '../highways';
import type { Obb } from '../math';
import { waterClear } from '../river';
import { GridHash, segmentBounds, type Bounds } from '../spatial';
import type { Bridge, Road, Vec2 } from '../types';
import { buildableGround, hasGrid, inKeepout } from './ground';
import { underLowDeck } from './roads';

type EndKind =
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

const REACH = 70; // m, 끊긴 끝을 이웃 도로까지 늘리는 최대 길이
const LANE_REACH = 40; // m, 좁은 길은 멀리 늘이면 집이 줄어 짧게 둔다
const FAR = 14; // m, 이 폭부터 REACH까지 늘인다
const WIDE = 14; // m, 이 폭부터 가로지르는 길로 묶는다
const TRIM = 110; // m, 이웃이 없으면 마지막 교차점까지 잘라 내는 최대 토막
const STEP = 2;
const PROBE = 6; // m, 가로지르는 길의 땅을 보는 간격
const PARALLEL_COS = 0.97;
const TOUCH = 1.5; // m, 다른 도로 면에 이만큼 가까우면 이어진 끝
const MIN_PIECE = 24; // m, 큰길 옆을 잘라 낸 뒤 남는 이보다 짧은 조각은 버린다
const STUB = 78; // m, 이보다 짧은데 한쪽이 막힌 토막은 지운다
const LINK = 240; // m, 나란히 끊긴 두 끝을 가로지르는 길로 묶는 최대 간격
const PIECE_MAX = 12; // 이보다 많은 도로가 이어진 덩어리는 떨어진 조각으로 보지 않는다
const LINK_SLIP = 10; // m, 묶을 때 끝을 제 방향으로 옮기는 최대 거리

export interface EndContext {
  bridges: readonly Bridge[];
  keepout: readonly Obb[];
  box: Bounds; // 도로 끝이 닿은 범위, 여기서 15 m 안은 지도 가장자리
  seen?: Map<string, EndKind | null>; // blockedAt 결과. 여러 단계가 같은 자리를 되풀이해 묻는다
}

const unit = (r: Road): { len: number; dx: number; dz: number } => {
  const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z) || 1;
  return { len, dx: (r.b.x - r.a.x) / len, dz: (r.b.z - r.a.z) / len };
};

function onRoad(o: Road, x: number, z: number, pad: number): boolean {
  const { len, dx, dz } = unit(o);
  const rx = x - o.a.x;
  const rz = z - o.a.z;
  const s = rx * dx + rz * dz;
  return s >= -pad && s <= len + pad && Math.abs(-rx * dz + rz * dx) <= o.width / 2 + pad;
}

function blockedAt(r: Road, x: number, z: number, ctx: EndContext): EndKind | null {
  const half = r.width / 2 + 1;
  if (!ctx.seen) return blockedBy(half, x, z, ctx);
  const key = `${x},${z},${half}`;
  let why = ctx.seen.get(key);
  if (why === undefined) {
    why = blockedBy(half, x, z, ctx);
    ctx.seen.set(key, why);
  }
  return why;
}

function blockedBy(half: number, x: number, z: number, ctx: EndContext): EndKind | null {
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

// 간선도로는 설계한 끝이 있고, 좁은 길은 멀리 옮기면 집과 거리 풍경이 바뀐다
const far = (r: Road): boolean => r.kind === 'street' && r.width >= FAR;

const meets = (u: Vec2, o: Road): boolean => {
  const g = unit(o);
  return Math.abs(u.x * g.dz - u.z * g.dx) >= 0.5;
};

function extend(ix: RoadIndex, i: number, end: 'a' | 'b', ctx: EndContext): boolean {
  const r = ix.roads[i] as Road;
  const e = r[end];
  const u = outward(r, end);
  const parallel = (o: Road): boolean => {
    const g = unit(o);
    return Math.abs(u.x * g.dx + u.z * g.dz) >= PARALLEL_COS;
  };
  const reach = far(r) ? REACH : LANE_REACH;
  for (let k = STEP; k <= reach; k += STEP) {
    const x = e.x + u.x * k;
    const z = e.z + u.z * k;
    for (const j of ix.near(x, z)) {
      const o = ix.roads[j] as Road;
      if (j === i || o.kind === 'stair') continue;
      if (parallel(o) && onRoad(o, x, z, r.width / 2 - 0.5)) return false; // 나란한 길 옆으로 늘이면 두 면이 겹친다
      if (k > LANE_REACH && !meets(u, o) && onRoad(o, x, z, r.width / 2)) return false; // 얕은 각으로 스치면 차선이 엉킨다
      if (!onRoad(o, x, z, 0)) continue;
      const t = meet(e, u, o);
      if (t !== null) {
        r[end] = { x: e.x + u.x * t, z: e.z + u.z * t };
        return true;
      }
      const near = Math.hypot(o.a.x - x, o.a.z - z) < Math.hypot(o.b.x - x, o.b.z - z) ? o.a : o.b;
      if (k > LANE_REACH || Math.hypot(near.x - x, near.z - z) > 2 * STEP + o.width / 2)
        return false; // 나란한 길에 비스듬히 들어가면 면이 겹친다
      r[end] = { x: near.x, z: near.z };
      return true;
    }
    if (k % (2 * STEP) === 0 && blockedAt(r, x, z, ctx)) return false;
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

interface Loose {
  r: Road;
  end: 'a' | 'b';
  u: Vec2;
}

// p에서 q까지 폭 width의 길을 새로 놓아도 되는지: 나란한 길과 겹치지 않고 막힌 땅을 지나지 않는다
function freeLine(ix: RoadIndex, p: Vec2, q: Vec2, width: number, ctx: EndContext): boolean {
  const link = { ...(ix.roads[0] as Road), a: p, b: q, width };
  const { len, dx, dz } = unit(link);
  for (let t = 0; t <= len; t += STEP) {
    const x = p.x + dx * t;
    const z = p.z + dz * t;
    for (const j of ix.near(x, z)) {
      const o = ix.roads[j] as Road;
      const g = unit(o);
      if (o.kind === 'stair' || Math.abs(g.dx * dx + g.dz * dz) < PARALLEL_COS) continue;
      if (onRoad(o, x, z, width / 2 - 0.5)) return false;
    }
  }
  for (let t = 0; t <= len; t += PROBE)
    if (blockedAt(link, p.x + dx * t, p.z + dz * t, ctx)) return false; // 구역을 묻는 비싼 검사라 뒤에서 성기게 본다
  return true;
}

// 같은 선 위에 나란히 끊긴 끝들을 가로지르는 길 하나로 묶는다
function linkEnds(roads: readonly Road[], ctx: EndContext): Road[] {
  const ix = new RoadIndex(roads);
  const loose: Loose[] = [];
  roads.forEach((r, i) => {
    if (r.kind === 'stair' || r.kind === 'alley' || r.width < WIDE) return;
    for (const end of ['a', 'b'] as const) {
      if (classify(ix, i, end, ctx) === 'dead') loose.push({ r, end, u: outward(r, end) });
    }
  });
  const out: Road[] = [];
  const used = new Set<Loose>();
  for (const seed of loose) {
    if (used.has(seed)) continue;
    const line = { x: -seed.u.z, z: seed.u.x };
    const o = seed.r[seed.end];
    const along = (l: Loose): number =>
      (l.r[l.end].x - o.x) * line.x + (l.r[l.end].z - o.z) * line.z;
    const width = Math.min(seed.r.width, 14);
    const at = (t: number): Vec2 => ({ x: o.x + line.x * t, z: o.z + line.z * t });
    const row = loose
      .filter((l) => {
        if (used.has(l) || Math.abs(l.u.x * seed.u.x + l.u.z * seed.u.z) < PARALLEL_COS)
          return false;
        const e = l.r[l.end];
        return Math.abs((e.x - o.x) * seed.u.x + (e.z - o.z) * seed.u.z) <= LINK_SLIP;
      })
      .sort((p, q) => along(p) - along(q));
    let lo = row.indexOf(seed);
    let hi = lo;
    const joins = (i: number, k: number): boolean => {
      const p = row[i];
      const q = row[k];
      if (!p || !q) return false;
      const [s, t] = [along(p), along(q)];
      const out = (d: number): Vec2 => ({
        x: at(d).x + (seed.u.x * width) / 2,
        z: at(d).z + (seed.u.z * width) / 2,
      });
      return (
        t - s <= LINK &&
        freeLine(ix, at(s), at(t), width, ctx) &&
        freeLine(ix, out(s), out(t), width, ctx)
      );
    };
    while (joins(lo - 1, lo)) lo--;
    while (joins(hi, hi + 1)) hi++;
    const group = row.slice(lo, hi + 1);
    const oneWay = group.every((l) => l.u.x * seed.u.x + l.u.z * seed.u.z > 0);
    const t0 = along(group[0] as Loose);
    const t1 = along(group[group.length - 1] as Loose);
    if (t1 - t0 < MIN_PIECE) continue;
    const overEdge = [at(t0), at(t1)].some(
      (p) =>
        EDGE_ZONE_IDS.has(seed.r.zoneId) &&
        Math.abs(p.x + (seed.u.x * width) / 2) >= edgeHalfX(seed.r.zoneId),
    );
    const slip = oneWay && !overEdge ? width / 2 : 0; // 끝 옆 필지를 자르지 않게 끝 바깥에 놓는다
    const shift = (p: Vec2): Vec2 => ({
      x: p.x + seed.u.x * slip,
      z: p.z + seed.u.z * slip,
    });
    const link: Road = { ...seed.r, kind: 'street', width, a: shift(at(t0)), b: shift(at(t1)) };
    for (const l of group) {
      used.add(l);
      const t = meet(l.r[l.end], l.u, link);
      const e = l.r[l.end];
      if (t !== null) l.r[l.end] = { x: e.x + l.u.x * t, z: e.z + l.u.z * t };
    }
    out.push(link);
  }
  return out;
}

// 서로 닿는 도로끼리 묶은 번호. 번호가 같으면 한 덩어리다
function roadPieces(ix: RoadIndex): number[] {
  const root = ix.roads.map((_, i) => i);
  const find = (i: number): number => {
    let k = i;
    while (root[k] !== k) k = root[k] as number;
    return k;
  };
  ix.roads.forEach((r, i) => {
    if (r.kind === 'stair') return;
    const { len, dx, dz } = unit(r);
    const n = Math.max(1, Math.ceil(len / 6));
    for (let s = 0; s <= n; s++) {
      const x = r.a.x + (dx * len * s) / n;
      const z = r.a.z + (dz * len * s) / n;
      for (const j of ix.near(x, z)) {
        const o = ix.roads[j] as Road;
        if (j !== i && o.kind !== 'stair' && onRoad(o, x, z, TOUCH)) root[find(i)] = find(j);
      }
    }
  });
  return root.map((_, i) => find(i));
}

// 어디에도 이어지지 않은 도로 덩어리마다 가장 가까운 이웃 도로로 가는 길을 하나 놓는다
function tiePieces(roads: readonly Road[], ctx: EndContext): Road[] {
  const ix = new RoadIndex(roads);
  const piece = roadPieces(ix);
  const members = new Map<number, number[]>();
  piece.forEach((p, i) => members.set(p, [...(members.get(p) ?? []), i]));
  const out: Road[] = [];
  const bySize = [...members].sort((p, q) => p[1].length - q[1].length);
  for (const [id, list] of bySize.slice(0, -1)) {
    if (list.length > PIECE_MAX || list.every((i) => (roads[i] as Road).width < 10)) continue;
    const tries: { len: number; a: Vec2; b: Vec2; r: Road; to: number }[] = [];
    for (const i of list) {
      const r = roads[i] as Road;
      if (r.kind === 'stair' || r.width < 10) continue;
      const { len, dx, dz } = unit(r);
      for (const t of [0, 0.25, 0.5, 0.75, 1]) {
        const a = { x: r.a.x + dx * len * t, z: r.a.z + dz * len * t };
        const dirs = [
          { x: -dz, z: dx },
          { x: dz, z: -dx },
        ];
        if (t === 0) dirs.push({ x: -dx, z: -dz });
        if (t === 1) dirs.push({ x: dx, z: dz });
        for (const u of dirs) {
          let hit: Vec2 | null = null;
          let to = id;
          for (let k = STEP; k <= LINK && !hit; k += STEP) {
            const x = a.x + u.x * k;
            const z = a.z + u.z * k;
            for (const j of ix.near(x, z)) {
              const o = roads[j] as Road;
              if (piece[j] === id || o.kind === 'stair' || o.kind === 'alley') continue;
              if (!meets(u, o) || !onRoad(o, x, z, 0)) continue;
              const d = meet(a, u, o);
              if (d === null) continue;
              hit = { x: a.x + u.x * d, z: a.z + u.z * d };
              to = piece[j] as number;
            }
          }
          if (hit) tries.push({ len: Math.hypot(hit.x - a.x, hit.z - a.z), a, b: hit, r, to });
        }
      }
    }
    tries.sort((p, q) => p.len - q.len);
    const best = tries.find((t) => {
      const k = Math.min(0.4, 16 / t.len); // 양 끝에서 마주 이어지는 길은 겹침으로 보지 않는다
      const at = (f: number): Vec2 => ({
        x: t.a.x + (t.b.x - t.a.x) * f,
        z: t.a.z + (t.b.z - t.a.z) * f,
      });
      return freeLine(ix, at(k), at(1 - k), Math.min(t.r.width, 14), ctx);
    });
    if (!best) continue;
    out.push({
      ...best.r,
      kind: 'street',
      width: Math.min(best.r.width, 14),
      a: best.a,
      b: best.b,
    });
    piece.forEach((p, i) => {
      if (p === id) piece[i] = best.to; // 두 덩어리가 서로에게 길을 하나씩 놓지 않게
    });
  }
  return out;
}

// 구역 경계에서 끊긴 격자 도로를 이웃 도로까지 잇고, 이을 곳이 없으면 마지막 교차점까지 잘라 막다른 토막을 없앤다
export function joinRoadEnds(
  roads: readonly Road[],
  bridges: readonly Bridge[],
  keepout: readonly Obb[],
): Road[] {
  const out = clipParallel(roads).map((r) => ({ ...r, a: { ...r.a }, b: { ...r.b } }));
  const ctx: EndContext = { bridges, keepout, box: roadBox(roads), seen: new Map() };
  const deadEnds = (
    fix: (ix: RoadIndex, i: number, end: 'a' | 'b') => void,
    kinds: readonly EndKind[] = ['dead'],
  ): void => {
    const ix = new RoadIndex(out);
    out.forEach((r, i) => {
      if (r.kind === 'stair') return;
      for (const end of ['a', 'b'] as const)
        if (kinds.includes(classify(ix, i, end, ctx))) fix(ix, i, end);
    });
  };
  const reach = (): void => {
    deadEnds((ix, i, end) => extend(ix, i, end, ctx));
  };
  reach();
  reach(); // 나중에 늘어난 이웃을 앞 도로가 만나게 한 번 더
  out.push(...linkEnds(out, ctx));
  reach();
  const dropStubs = (): void => {
    const kinds = roadEndKinds(out, ctx);
    const keep = out.filter((r, i) => {
      const k = kinds[i] as { a: EndKind; b: EndKind };
      return unit(r).len >= STUB || (k.a !== 'dead' && k.b !== 'dead');
    });
    out.splice(0, out.length, ...keep);
  };
  out.push(...tiePieces(out, ctx));
  deadEnds(trim, ['dead', 'edge']); // 지도 끝을 지나 밭 앞에서 끊기는 토막도 마지막 교차점까지 자른다
  dropStubs();
  deadEnds(trim); // 지운 토막에 기대던 끝
  return out;
}
