import type { CatmullRomCurve3 } from 'three';
import { CITY, highwayCurve, type Highway } from '../city/layout';
import { clamp } from '../city/math';
import { terrainHeight } from '../city/mountains';
import { frameAt, norm, type Frame, type V3 } from './mesh';
import { BARRIER } from './profile';

const RING_STEP = 6; // m

export const AT_GRADE_THICKNESS = 0.6; // m

export const SAME_LEVEL = 4; // 높이 차가 이보다 작으면 같은 층(램프 접속부, m)

const OVERLAP_SINK = 0.06; // 겹친 램프를 부모 데크보다 낮춰 z-fighting을 막는다(m)

export interface DeckRing {
  p: V3; // y는 부모 데크 아래로 내려갔을 수 있다
  t: V3;
  f: Frame;
  s: number; // 곡선 시작부터 호 길이(m)
  hidden: boolean; // 다른 데크 안에 완전히 든 램프 링
  overlap: boolean; // 다른 데크와 겹친 램프 링: 도색, 가로등 없음
  barrierL: boolean; // l < 0 쪽
  barrierR: boolean;
}

export interface HwPath {
  hw: Highway;
  readonly curve: CatmullRomCurve3;
  readonly pts: readonly V3[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  drawn: readonly [number, number]; // 데크, 차량 곡선, 터널 입구가 모두 이 pts 구간에서 끝난다
}

const pathCache = new WeakMap<Highway, HwPath>();

// 고가가 산비탈에 닿은 자리부터는 터널이라 그리지 않는다
const inHill = (hw: Highway, p: V3): boolean =>
  hw.kind === 'elevated' && terrainHeight(p[0], p[2]) > p[1] - 1;

function drawnRange(hw: Highway, pts: readonly V3[]): [number, number] {
  let best: [number, number] = [0, -1];
  let start = -1;
  pts.forEach((p, i) => {
    if (!inMap(p) || inHill(hw, p)) {
      start = -1;
      return;
    }
    if (start < 0) start = i;
    if (i - start > best[1] - best[0]) best = [start, i];
  });
  return best;
}

// Highway 객체마다 캐시하므로 첫 호출 뒤에 highway를 바꾸면 안 된다.
export function hwPath(hw: Highway): HwPath {
  let path = pathCache.get(hw);
  if (!path) {
    path = makePath(hw);
    pathCache.set(hw, path);
  }
  return path;
}

function makePath(hw: Highway): HwPath {
  const curve = highwayCurve(hw);
  const n = Math.max(2, Math.ceil(curve.getLength() / RING_STEP));
  const pts = curve.getSpacedPoints(n).map((v): V3 => [v.x, v.y, v.z]);
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of pts) {
    minX = Math.min(minX, p[0]);
    maxX = Math.max(maxX, p[0]);
    minZ = Math.min(minZ, p[2]);
    maxZ = Math.max(maxZ, p[2]);
  }
  const drawn: [number, number] = hw.closed ? [0, pts.length - 1] : drawnRange(hw, pts);
  return { hw, curve, pts, minX, maxX, minZ, maxZ, drawn };
}

// 수평 거리와 그 지점의 데크 y.
export function nearestOnPath(path: HwPath, x: number, z: number): { d: number; y: number } {
  const pad = path.hw.width;
  if (x < path.minX - pad || x > path.maxX + pad || z < path.minZ - pad || z > path.maxZ + pad) {
    return { d: Infinity, y: 0 };
  }
  let best2 = Infinity;
  let y = 0;
  const pts = path.pts;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i] as V3;
    const b = pts[i + 1] as V3;
    const abx = b[0] - a[0];
    const abz = b[2] - a[2];
    const l2 = abx * abx + abz * abz || 1;
    const t = clamp(((x - a[0]) * abx + (z - a[2]) * abz) / l2, 0, 1);
    const dx = x - (a[0] + abx * t);
    const dz = z - (a[2] + abz * t);
    const d2 = dx * dx + dz * dz;
    if (d2 < best2) {
      best2 = d2;
      y = a[1] + (b[1] - a[1]) * t;
    }
  }
  return { d: Math.sqrt(best2), y };
}

export const isRaised = (hw: Highway): boolean => hw.kind !== 'atGrade';

const EDGE_PAD = 10; // 지도 밖으로 데크를 그리는 거리(m), 그 너머는 땅이 없다

const inMap = (p: V3): boolean =>
  Math.abs(p[0]) <= CITY.halfX + EDGE_PAD && Math.abs(p[2]) <= CITY.halfZ + EDGE_PAD;

const sameFlags = (a: DeckRing, b: DeckRing): boolean =>
  a.hidden === b.hidden &&
  a.overlap === b.overlap &&
  a.barrierL === b.barrierL &&
  a.barrierR === b.barrierR;

const SPARSE_TOL = 0.12; // 건너뛴 링과 남긴 링 사이 현의 거리 한도(m)

const SPARSE_COS = Math.cos((1.5 * Math.PI) / 180); // 앞 링에서 꺾이는 각 한도

const SPARSE_TOL_Y = 0.01; // 대시는 실제 곡선의 PAINT_Y 위에 칠하므로 현이 더 뜨면 슬래브에 묻힌다

const SPARSE_MAX = 6; // 연속으로 건너뛰는 링 수 한도

function straightBetween(rings: readonly DeckRing[], k: number, m: number): boolean {
  const a = (rings[k] as DeckRing).p;
  const b = (rings[m] as DeckRing).p;
  const ab: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const l2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2] || 1;
  const tk = (rings[k] as DeckRing).t;
  for (let i = k + 1; i <= m; i++) {
    const r = rings[i] as DeckRing;
    const t = r.t;
    if (t[0] * tk[0] + t[1] * tk[1] + t[2] * tk[2] < SPARSE_COS) return false;
    if (i === m) break;
    const ap: V3 = [r.p[0] - a[0], r.p[1] - a[1], r.p[2] - a[2]];
    const u = clamp((ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / l2, 0, 1);
    const dy = ap[1] - ab[1] * u;
    if (Math.abs(dy) > SPARSE_TOL_Y) return false;
    if (Math.hypot(ap[0] - ab[0] * u, dy, ap[2] - ab[2] * u) > SPARSE_TOL) return false;
  }
  return true;
}

// 직선 구간의 링을 솎되, 플래그가 바뀌는 링은 남겨 runs()가 똑같이 나뉘게 한다.
export function sparseRings(rings: readonly DeckRing[]): DeckRing[] {
  if (rings.length <= 2) return rings.slice();
  const out = [rings[0] as DeckRing];
  let k = 0;
  for (let j = 1; j < rings.length - 1; j++) {
    const r = rings[j] as DeckRing;
    const next = rings[j + 1] as DeckRing;
    const keep =
      !sameFlags(r, rings[k] as DeckRing) ||
      !sameFlags(r, next) ||
      j + 1 - k > SPARSE_MAX ||
      !straightBetween(rings, k, j + 1);
    if (keep) {
      out.push(r);
      k = j;
    }
  }
  out.push(rings[rings.length - 1] as DeckRing);
  return out;
}

export function deckRings(path: HwPath, others: readonly HwPath[]): DeckRing[] {
  const { hw, curve } = path;
  const half = hw.width / 2;
  const n = path.pts.length - 1;
  const length = curve.getLength();
  const level = others.filter((o) => o.hw.id !== hw.id && isRaised(o.hw) && isRaised(hw));
  return path.pts.map((p0, i) => {
    const u = i / n;
    const tv = curve.getTangentAt(Math.min(1, u));
    const t: V3 = [tv.x, tv.y, tv.z];
    let p: V3 = p0;
    let hidden = false;
    let overlap = false;
    for (const o of level) {
      const q = nearestOnPath(o, p0[0], p0[2]);
      if (Math.abs(q.y - p0[1]) > SAME_LEVEL) continue;
      const oh = o.hw.width / 2;
      if (hw.kind === 'ramp' && q.d < oh + half) {
        overlap = true;
        if (q.d < oh - half) hidden = true;
        p = [p[0], Math.min(p[1], q.y - OVERLAP_SINK), p[2]];
      }
    }
    const f = frameAt(p, t);
    const side = (sgn: 1 | -1): boolean => {
      const l = sgn * (half - BARRIER.base / 2);
      const bx = p[0] + f.lat[0] * l;
      const bz = p[2] + f.lat[2] * l;
      for (const o of level) {
        const q = nearestOnPath(o, bx, bz);
        if (Math.abs(q.y - p[1]) > SAME_LEVEL) continue;
        if (q.d < o.hw.width / 2 + 0.2) return false;
      }
      return true;
    };
    return {
      p,
      t,
      f,
      s: u * length,
      hidden,
      overlap,
      barrierL: !hidden && side(-1),
      barrierR: !hidden && side(1),
    };
  });
}

export function runs<T>(items: readonly T[], keep: (item: T, i: number) => boolean): T[][] {
  const out: T[][] = [];
  let cur: T[] = [];
  items.forEach((it, i) => {
    if (keep(it, i)) {
      cur.push(it);
    } else {
      if (cur.length >= 2) out.push(cur);
      cur = [];
    }
  });
  if (cur.length >= 2) out.push(cur);
  return out;
}

export function ringsCovering(
  rings: readonly DeckRing[],
  s0: number,
  s1: number,
  length: number,
): DeckRing[] {
  const n = rings.length - 1;
  const i0 = Math.max(0, Math.floor((s0 / length) * n));
  const i1 = Math.min(n, Math.ceil((s1 / length) * n));
  return rings.slice(i0, i1 + 1);
}

const PORTAL_TRAFFIC = 6; // 차량 곡선이 터널 입구 블록 안으로 들어가 가려지는 거리(m)

export const portalEnd = inHill;

// InfraApi.curves(neon 차량)용 제어점.
export function visiblePoints(path: HwPath): V3[] {
  const { hw, pts } = path;
  if (hw.closed) return pts.slice();
  const [i0, i1] = path.drawn;
  if (i1 < i0) return [];
  const out = pts.slice(i0, i1 + 1);
  const extend = (inside: V3, outside: V3): V3 | null => {
    if (!portalEnd(hw, outside)) return null;
    const d = norm([outside[0] - inside[0], 0, outside[2] - inside[2]]);
    return [inside[0] + d[0] * PORTAL_TRAFFIC, inside[1], inside[2] + d[2] * PORTAL_TRAFFIC];
  };
  const before = pts[i0 - 1];
  const after = pts[i1 + 1];
  const head = before ? extend(pts[i0] as V3, before) : null;
  const tail = after ? extend(pts[i1] as V3, after) : null;
  return [...(head ? [head] : []), ...out, ...(tail ? [tail] : [])];
}
