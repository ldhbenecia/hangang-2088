import { districtAt, onBridge, terrainHeight, type Layout } from '../city/layout';
import { onAtGradeHighway } from '../city/highways';
import { obbCorners, pointInPolygon, pointSegmentDistance } from '../city/math';
import { onRange } from '../city/generator/ground';
import { waterClear } from '../city/river';
import { GridHash, boundsOverlap, segmentBounds, type Bounds } from '../city/spatial';
import type { Bridge, Lake, Road, TaxiStand, Vec2, VergeStrip } from '../city/types';
import { SIDEWALK_H, joint, pavedBlocks, taperLength } from './roads';

// 필지가 빠진 자리에는 보도 판이 없어 차도가 맨땅과 바로 맞닿고 가로등이 흙 위에 선다.
// 도로 양쪽 가장자리를 훑어 판, 다른 차도, 먼저 놓은 띠 사이의 빈 곳을 보도 띠로 채운다

export interface Verge {
  road: Road;
  side: 1 | -1; // l의 부호: (-dz, dx) 쪽이 +
  s0: number; // m, 도로 a에서
  s1: number;
  w0: number; // m, 차도 가장자리에서 띠 바깥까지(s0, s1에서)
  w1: number;
  i0: number; // m, 차도 가장자리에서 띠 안쪽까지. 승강장 뒤에서만 0보다 크다
  i1: number;
  back: boolean; // 바깥 변이 판에 붙지 않아 턱이 보인다
  capA: boolean; // 끝이 다른 띠나 판에 이어지지 않는다
  capB: boolean;
}

const WALK_W = 3.4; // m, 뒤에 판이 없을 때 띠의 폭. 가로등·가로수·정류장 자리(가장자리에서 2 m)를 덮는다
const REACH = 8; // m, 이 안에 판이 있으면 판까지 넓힌다
const CURB = 0.05; // m, 보도 판과 차도 사이 틈(roads.ts의 PAVE_GAP)
const BEHIND_BAY = 1.5; // m, 판이 없을 때 승강장 뒤에 두는 보도
const END_GAP = 0.002; // m, 띠 끝이 이웃 도로 시작선에 겹치지 않게 두는 틈
const MIN_W = 0.3;
const MIN_LEN = 0.5;
const GROUND_STEP = 12; // m
export const NO_WALK: ReadonlySet<string> = new Set(['hillside', 'riverside', 'palace', 'park']);

type Point = [number, number];

// 볼록 다각형에서 꼭짓점 값 d가 0 이상인 쪽만 남긴다
export function clipBy<T>(
  poly: readonly T[],
  d: readonly number[],
  mix: (p: T, q: T, t: number) => T,
  eps: number,
): T[] {
  const out: T[] = [];
  poly.forEach((p, i) => {
    const j = (i + 1) % poly.length;
    const [a, b] = [d[i] as number, d[j] as number];
    if (a >= -eps) out.push(p);
    if ((a > eps && b < -eps) || (a < -eps && b > eps)) out.push(mix(p, poly[j] as T, a / (a - b)));
  });
  return out;
}

export interface Shape {
  poly: Vec2[]; // 볼록
  slab: boolean; // 보도(판이나 띠)인지, 아니면 차도나 랜드마크 부지인지
}

const grow = (b: Bounds, pad: number): Bounds => ({
  minX: b.minX - pad,
  minZ: b.minZ - pad,
  maxX: b.maxX + pad,
  maxZ: b.maxZ + pad,
});

export function polyBounds(p: readonly Vec2[]): Bounds {
  const b: Bounds = { minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity };
  for (const q of p) {
    if (q.x < b.minX) b.minX = q.x;
    if (q.x > b.maxX) b.maxX = q.x;
    if (q.z < b.minZ) b.minZ = q.z;
    if (q.z > b.maxZ) b.maxZ = q.z;
  }
  return b;
}

// 도로 좌표(s, l)의 네 점을 세계 좌표로
function trapezoid(r: Road, pts: readonly (readonly [number, number])[]): Vec2[] {
  const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
  const ux = (r.b.x - r.a.x) / len;
  const uz = (r.b.z - r.a.z) / len;
  return pts.map(([s, l]) => ({ x: r.a.x + ux * s - uz * l, z: r.a.z + uz * s + ux * l }));
}

// 볼록 다각형이 s에서 갖는 가장 작은 l
function lowerAt(poly: readonly (readonly [number, number])[], s: number): number {
  let best = Infinity;
  poly.forEach(([s0, l0], i) => {
    const [s1, l1] = poly[(i + 1) % poly.length] as readonly [number, number];
    if (Math.min(s0, s1) > s || Math.max(s0, s1) < s) return;
    if (Math.abs(s1 - s0) < 1e-9) best = Math.min(best, l0, l1);
    else best = Math.min(best, l0 + ((l1 - l0) * (s - s0)) / (s1 - s0));
  });
  return best;
}

export interface Pavement {
  verges: Verge[];
  shapes: Shape[];
  grid: GridHash; // shapes 인덱스
}

const cache = new WeakMap<Layout, Pavement>(); // 배치(infills.ts)와 메시(roadGeo.ts)가 같은 계산을 나눠 쓴다

export function pavement(L: Layout): Pavement {
  let p = cache.get(L);
  if (!p) cache.set(L, (p = planPavement(L)));
  return p;
}

export const planVerges = (L: Layout): Verge[] => pavement(L).verges;

function planPavement(L: Layout): Pavement {
  const shapes: Shape[] = [];
  const grid = new GridHash(48);
  const add = (poly: Vec2[], slab: boolean): void => {
    grid.insert(shapes.length, polyBounds(poly));
    shapes.push({ poly, slab });
  };
  const roads = L.roads.filter((r) => r.kind !== 'stair');
  const len = (r: Road): number => Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
  const ends = new GridHash(48);
  roads.forEach((r, i) => ends.insert(i, segmentBounds(r.a, r.b, 1)));
  const shapeOf = new Map<Road, number>();
  for (const r of roads) {
    const n = len(r);
    if (n < 0.5) continue;
    const h = r.width / 2;
    shapeOf.set(r, shapes.length);
    add(
      trapezoid(r, [
        [-END_GAP, -h],
        [n + END_GAP, -h],
        [n + END_GAP, h],
        [-END_GAP, h],
      ]),
      false,
    );
    for (const e of [r.a, r.b]) {
      for (const i of ends.query({ minX: e.x, minZ: e.z, maxX: e.x, maxZ: e.z })) {
        const o = roads[i] as Road;
        const j = o.width > r.width ? joint(r, o) : null;
        if (!j || (j === 'a' ? r.a : r.b) !== e) continue;
        const T = Math.min(n / 2, taperLength(r.width, o.width));
        const [s0, s1] = j === 'a' ? [0, T] : [n, n - T];
        add(
          trapezoid(r, [
            [s0, -o.width / 2],
            [s1, -h],
            [s1, h],
            [s0, o.width / 2],
          ]),
          false,
        );
      }
    }
  }
  for (const { block: b, rect: q } of pavedBlocks(L)) {
    const c = Math.cos(b.rotY);
    const s = Math.sin(b.rotY);
    add(
      (
        [
          [q.x0, q.z0],
          [q.x1, q.z0],
          [q.x1, q.z1],
          [q.x0, q.z1],
        ] as const
      ).map(([x, z]) => ({ x: b.x + c * x + s * z, z: b.z - s * x + c * z })),
      true,
    );
  }
  const bayOf = new Map<number, TaxiStand[]>();
  const standShape = new Map<number, TaxiStand>();
  for (const t of L.taxiStands) {
    bayOf.set(t.roadId, [...(bayOf.get(t.roadId) ?? []), t]);
    standShape.set(shapes.length, t);
    add(
      obbCorners({ x: t.x, z: t.z, hw: t.length / 2 + t.taper, hd: t.depth / 2, rotY: t.rotY }),
      false,
    );
  }
  for (const m of L.landmarks)
    if (m.buildingId === null && m.w > 0)
      add(obbCorners({ x: m.x, z: m.z, hw: m.w / 2, hd: m.d / 2, rotY: m.rotY }), false);

  let bridges: readonly Bridge[] = [];
  let lakes: readonly Lake[] = [];
  const open = (x: number, z: number): boolean =>
    !NO_WALK.has(districtAt(x, z)) &&
    (!onRange(x, z) || terrainHeight(x, z) <= 0) &&
    waterClear(x, z, 6) &&
    !onAtGradeHighway(x, z, 2) &&
    !onBridge(bridges, { x, z }, 1) &&
    !lakes.some(
      (k) =>
        pointInPolygon({ x, z }, k.poly) ||
        k.poly.some(
          (p, i) =>
            pointSegmentDistance({ x, z }, p, k.poly[(i + 1) % k.poly.length] as Vec2) < k.shoreW,
        ),
    );

  const out: Verge[] = [];
  for (const r of roads) {
    if (r.kind === 'alley' || NO_WALK.has(r.district)) continue;
    const n = len(r);
    if (n < 2) continue;
    const hw = r.width / 2;
    const ux = (r.b.x - r.a.x) / n;
    const uz = (r.b.z - r.a.z) / n;
    const reach = grow(segmentBounds(r.a, r.b, hw), REACH);
    bridges = L.bridges.filter((b) =>
      boundsOverlap(reach, segmentBounds(b.landA, b.landB, b.width / 2 + 1)),
    );
    lakes = L.lakes.filter((k) => boundsOverlap(reach, grow(polyBounds(k.poly), k.shoreW)));
    const near = grid.query(reach).filter((i) => i !== shapeOf.get(r));
    for (const side of [1, -1] as const) {
      const bays = (bayOf.get(r.id) ?? []).filter((t) => t.dir === side);
      const inner = (s: number): number =>
        Math.max(0, ...bays.map((t) => bayDepth(t, Math.abs(s - t.s))));
      const local: { poly: [number, number][]; slab: boolean; lo: number; hi: number }[] = [];
      const cuts = [0, n];
      for (const t of bays) {
        const h = t.length / 2;
        cuts.push(t.s - h - t.taper, t.s - h, t.s + h, t.s + h + t.taper);
      }
      for (const i of near) {
        if (standShape.get(i)?.roadId === r.id) continue; // 제 승강장은 띠가 뒤로 돌아간다
        const shape = shapes[i] as Shape;
        let poly = shape.poly.map((p): [number, number] => {
          const dx = p.x - r.a.x;
          const dz = p.z - r.a.z;
          return [dx * ux + dz * uz, (-dx * uz + dz * ux) * side - hw];
        });
        poly = clip(poly, ([, l]) => l);
        poly = clip(poly, ([, l]) => REACH - l);
        if (poly.length < 3) continue;
        const ss = poly.map((p) => p[0]);
        const lo = Math.min(...ss);
        const hi = Math.max(...ss);
        if (hi <= 0 || lo >= n) continue;
        local.push({ poly, slab: shape.slab, lo, hi });
        cuts.push(...ss);
        poly.forEach(([s0, l0], k) => {
          const [s1, l1] = poly[(k + 1) % poly.length] as [number, number];
          if ((l0 - WALK_W) * (l1 - WALK_W) < 0)
            cuts.push(s0 + ((s1 - s0) * (WALK_W - l0)) / (l1 - l0));
        });
      }
      const S = cuts.filter((s) => s >= 0 && s <= n).sort((a, b) => a - b);
      const runs: Verge[] = [];
      for (let k = 1; k < S.length; k++) {
        const s0 = S[k - 1] as number;
        const s1 = S[k] as number;
        if (s1 - s0 < 1e-3) continue;
        const e = Math.min(1e-4, (s1 - s0) / 4);
        const at = (s: number): { w: number; slab: boolean } => {
          let w = Infinity;
          let slab = false;
          for (const o of local) {
            if (o.lo > s || o.hi < s) continue;
            const l = lowerAt(o.poly, s);
            if (l < w) {
              w = l;
              slab = o.slab;
            }
          }
          return slab
            ? { w, slab }
            : { w: Math.min(w - CURB, Math.max(WALK_W, inner(s) + BEHIND_BAY)), slab };
        };
        const a = at(s0 + e);
        const b = at(s1 - e);
        const [i0, i1] = [inner(s0 + e), inner(s1 - e)];
        if (Math.max(a.w - i0, b.w - i1) < MIN_W) continue;
        const prev = runs.at(-1);
        const back = !(a.slab && b.slab);
        const flat = Math.abs(a.w - b.w) < 0.02;
        if (
          prev &&
          flat &&
          prev.back === back &&
          Math.abs(prev.s1 - s0) < 2e-3 &&
          Math.max(prev.i0, prev.i1, i0, i1) < 0.02 &&
          Math.abs(prev.w0 - prev.w1) < 0.02 &&
          Math.abs(prev.w1 - a.w) < 0.02
        )
          prev.s1 = s1;
        else
          runs.push({
            road: r,
            side,
            s0,
            s1,
            w0: a.w,
            w1: b.w,
            i0,
            i1,
            back,
            capA: true,
            capB: true,
          });
      }
      const kept = runs
        .map(trimTips)
        .flatMap((v) => groundRuns(v, open))
        .filter((v) => v.s1 - v.s0 >= MIN_LEN);
      kept.forEach((v, k) => {
        const p = kept[k - 1];
        if (p && Math.abs(p.s1 - v.s0) < 2e-3) p.capB = v.capA = false;
      });
      for (const v of kept) {
        out.push(v);
        add(vergeCorners(v), true);
      }
    }
  }
  return { verges: out, shapes, grid };
}

export function vergeCorners(v: Verge): Vec2[] {
  const h = v.road.width / 2;
  return trapezoid(v.road, [
    [v.s0, (h + Math.max(CURB, v.i0)) * v.side],
    [v.s1, (h + Math.max(CURB, v.i1)) * v.side],
    [v.s1, (h + Math.max(CURB, v.i1, v.w1)) * v.side],
    [v.s0, (h + Math.max(CURB, v.i0, v.w0)) * v.side],
  ]);
}

export function vergeStrip(v: Verge): VergeStrip {
  const c = vergeCorners(v);
  return { poly: v.side > 0 ? c : c.reverse(), y: SIDEWALK_H };
}

// 줄 가운데에서 u만큼 떨어진 곳의 승강장 깊이(테이퍼에서 얕아진다)
const bayDepth = (t: TaxiStand, u: number): number =>
  t.depth * Math.max(0, Math.min(1, (t.length / 2 + t.taper - u) / t.taper));

const mixPoint = (p: Point, q: Point, t: number): Point => [
  p[0] + (q[0] - p[0]) * t,
  p[1] + (q[1] - p[1]) * t,
];

export const clip = (poly: readonly Point[], f: (p: Point) => number): Point[] =>
  clipBy(poly, poly.map(f), mixPoint, 0);

// 비스듬한 차도에 닿아 뾰족해진 끝은 폭이 CURB인 곳까지만 남긴다. 더 가면 그 차도를 덮는다
function trimTips(v: Verge): Verge {
  if (v.i0 > 0 || v.i1 > 0) return v;
  const at = (w: number): number => v.s0 + ((v.s1 - v.s0) * (w - v.w0)) / (v.w1 - v.w0);
  if (v.w0 < CURB) return { ...v, s0: at(CURB), w0: CURB };
  if (v.w1 < CURB) return { ...v, s1: at(CURB), w1: CURB };
  return v;
}

// 물, 비탈, 공원, 고가·대교 진입로에 걸치는 토막을 뺀다
function groundRuns(v: Verge, open: (x: number, z: number) => boolean): Verge[] {
  const n = Math.max(1, Math.ceil((v.s1 - v.s0) / GROUND_STEP));
  const w = (t: number): number => v.w0 + (v.w1 - v.w0) * t;
  const inn = (t: number): number => v.i0 + (v.i1 - v.i0) * t;
  const h = v.road.width / 2;
  const ok = Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n;
    const s = v.s0 + (v.s1 - v.s0) * t;
    return trapezoid(v.road, [
      [s, (h + w(t)) * v.side],
      [s, (h + inn(t)) * v.side],
    ]).every((p) => open(p.x, p.z));
  });
  if (ok.every(Boolean)) return [v];
  const out: Verge[] = [];
  for (let i = 0; i < n;) {
    let j = i;
    while (j < n && ok[j] && ok[j + 1]) j++;
    if (j > i) {
      const [a, b] = [i / n, j / n];
      const s = (t: number): number => v.s0 + (v.s1 - v.s0) * t;
      out.push({ ...v, s0: s(a), s1: s(b), w0: w(a), w1: w(b), i0: inn(a), i1: inn(b) });
    }
    i = Math.max(j, i + 1);
  }
  return out;
}
