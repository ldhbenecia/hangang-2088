import { terrainHeight, type Layout } from '../city/layout';
import { ZONES, zoneAt } from '../city/districts';
import { gridRange, gridToWorld, hasGrid, onRange, spotRng } from '../city/generator/ground';
import { highwaySamples, onAtGradeHighway } from '../city/highways';
import { obbCorners, toLocal, toWorld } from '../city/math';
import { waterClear } from '../city/river';
import { GridHash, boundsOverlap, segmentBounds, type Bounds } from '../city/spatial';
import type {
  DistrictKind,
  DistrictZone,
  Infill,
  InfillKind,
  Road,
  Segment,
  Vec2,
} from '../city/types';
import { lakeParks } from '../terrain/lake';
import { SIDEWALK_H } from './roads';
import { NO_WALK, clipBy, pavement, polyBounds } from './verges';

// 도로 격자의 칸마다 차도, 보도, 건물을 덜어 내고 남은 맨땅을 광장, 녹지, 주차장 바닥으로 바꾼다

const EPS = 1e-6;
const MIN_PIECE = 0.05; // ㎡, 뺄셈이 남긴 부스러기
const MIN_THICK = 0.2; // m, 보도 판과 차도 사이 틈(0.05)처럼 가느다란 조각은 버린다
const MIN_AREA = 2; // ㎡
const STAND_AREA = 25; // ㎡, 이보다 작으면 틈을 메운 바닥일 뿐이라 아무도 세우지 않는다
const MAX_AREA = 13_000; // ㎡, 이보다 크면 도시 바깥 들판이다
const FIELD = 0.97; // 칸이 이만큼 비었으면 도시 바깥 들판이다
const SAMPLE = 4; // m
const COARSE = 1500; // ㎡, 이보다 큰 조각은 표본 칸을 두 배로 잡는다
const ROAD_GAP = 0.05; // m, 보도 판처럼 차도와 띄우는 틈
const TOUCH = 0.12; // m, 보도 판과 차도 사이 틈(0.05)보다 넓게
const BAY_W = 2.5; // m
const BAY_D = 5;
const AISLE = 6;

const cross = (a: Vec2, b: Vec2, p: Vec2): number =>
  (b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x);

const signedArea = (p: readonly Vec2[]): number =>
  p.reduce((n, a, i) => {
    const b = p[(i + 1) % p.length] as Vec2;
    return n + (a.x * b.z - b.x * a.z) / 2;
  }, 0);

const clockwise = (p: readonly Vec2[]): Vec2[] => (signedArea(p) < 0 ? [...p].reverse() : [...p]);

const mix = (p: Vec2, q: Vec2, t: number): Vec2 => ({
  x: p.x + (q.x - p.x) * t,
  z: p.z + (q.z - p.z) * t,
});

// 선 a-b에서 떨어진 거리(안쪽이 +)
function offsets(poly: readonly Vec2[], a: Vec2, b: Vec2): number[] {
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  return poly.map((p) => cross(a, b, p) / len);
}

const size = (p: readonly Vec2[]): number => (p.length < 3 ? 0 : signedArea(p));

function intersect(a: readonly Vec2[], b: readonly Vec2[]): Vec2[] {
  let p = [...a];
  for (const e of sides(b)) {
    if (p.length < 3) break;
    if (lengthOf([e]) > 1e-4) p = clipBy(p, offsets(p, e.a, e.b), mix, EPS);
  }
  return p;
}

// 볼록 a에서 볼록 b를 뺀 나머지(볼록 조각들). 둘 다 시계 방향
export function subtract(a: Vec2[], b: readonly Vec2[]): Vec2[][] {
  const E = sides(b).filter((e) => lengthOf([e]) > 1e-4); // 뾰족한 보도 띠에는 길이 0인 변이 있다
  // 대부분은 둘레 사각형만 겹친다: 갈라놓는 변이 있으면 자르지 않는다
  for (const e of E) if (a.every((p) => cross(e.a, e.b, p) <= 0)) return [a];
  const out: Vec2[][] = [];
  let rest = a;
  for (const e of E) {
    const d = offsets(rest, e.a, e.b);
    if (d.every((v) => v >= -EPS)) continue;
    const cut = clipBy(
      rest,
      d.map((v) => -v),
      mix,
      EPS,
    );
    if (size(cut) > MIN_PIECE) out.push(cut);
    rest = clipBy(rest, d, mix, EPS);
    if (size(rest) < 1e-3) return [a]; // 만나지 않는다
  }
  return out;
}

const thick = (p: readonly Vec2[]): boolean => {
  const around = p.reduce((n, a, i) => {
    const b = p[(i + 1) % p.length] as Vec2;
    return n + Math.hypot(b.x - a.x, b.z - a.z);
  }, 0);
  return (2 * size(p)) / around > MIN_THICK;
};

const center = (p: readonly Vec2[]): Vec2 => ({
  x: p.reduce((n, q) => n + q.x, 0) / p.length,
  z: p.reduce((n, q) => n + q.z, 0) / p.length,
});

// 볼록 다각형의 변을 모두 d만큼 바깥으로 민다
function swell(p: readonly Vec2[], d: number): Vec2[] {
  const lines = p.flatMap((a, i) => {
    const b = p[(i + 1) % p.length] as Vec2;
    const n = Math.hypot(b.x - a.x, b.z - a.z);
    if (n < 1e-3) return [];
    const [ux, uz] = [(b.x - a.x) / n, (b.z - a.z) / n];
    return [{ x: a.x + uz * d, z: a.z - ux * d, ux, uz }];
  });
  return lines.map((l, i) => {
    const k = lines[(i + lines.length - 1) % lines.length] as typeof l;
    const den = k.ux * l.uz - k.uz * l.ux;
    if (Math.abs(den) < 0.05) return { x: l.x, z: l.z };
    const t = ((l.x - k.x) * l.uz - (l.z - k.z) * l.ux) / den;
    return { x: k.x + k.ux * t, z: k.z + k.uz * t };
  });
}

interface Cover {
  poly: Vec2[];
  box: Bounds;
}

// 바닥이 이미 있거나 깔면 안 되는 볼록 모양들
function covers(L: Layout): { list: Cover[]; grid: GridHash; add(poly: Vec2[]): void } {
  const list: Cover[] = [];
  const grid = new GridHash(48);
  const add = (raw: Vec2[]): void => {
    const poly = clockwise(raw);
    const box = polyBounds(poly);
    grid.insert(list.length, box);
    list.push({ poly, box });
  };
  const band = (a: Vec2, b: Vec2, h: number): void => {
    const n = Math.hypot(b.x - a.x, b.z - a.z);
    const rotY = Math.atan2(a.z - b.z, b.x - a.x);
    add(obbCorners({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, hw: n / 2 + 0.5, hd: h, rotY }));
  };
  for (const s of pavement(L).shapes) add(s.slab ? s.poly : swell(clockwise(s.poly), ROAD_GAP));
  const ends = new Map<string, { r: Road; p: Vec2 }[]>();
  for (const r of L.roads) {
    if (r.kind === 'alley' || r.kind === 'stair') continue;
    for (const p of [r.a, r.b]) {
      const k = `${Math.round(p.x)},${Math.round(p.z)}`;
      ends.set(k, [...(ends.get(k) ?? []), { r, p }]);
    }
  }
  for (const list of ends.values()) {
    if (list.length < 2) continue; // 꺾인 도로 이음매의 쐐기는 roadGeo.ts의 jointWedge가 아스팔트로 메운다
    add(
      hull(
        list.flatMap(({ r, p }) => {
          const n = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z) || 1;
          const [nx, nz] = [
            (-(r.b.z - r.a.z) / n) * (r.width / 2),
            ((r.b.x - r.a.x) / n) * (r.width / 2),
          ];
          return [
            { x: p.x + nx, z: p.z + nz },
            { x: p.x - nx, z: p.z - nz },
          ];
        }),
      ),
    );
  }
  for (const b of L.buildings)
    add(obbCorners({ x: b.x, z: b.z, hw: b.w / 2, hd: b.d / 2, rotY: b.rotY }));
  for (const b of L.bridges) band(b.landA, b.landB, b.width / 2 + 3);
  for (const h of L.highways) {
    const s = highwaySamples(h, 8);
    s.forEach((p, i) => i > 0 && band(s[i - 1] as Vec2, p, h.corridorHalf));
  }
  for (const k of lakeParks(L.lakes, L.roads, L.blocks))
    add([
      { x: k.x0, z: k.z0 },
      { x: k.x1, z: k.z0 },
      { x: k.x1, z: k.z1 },
      { x: k.x0, z: k.z1 },
    ]);
  return { list, grid, add };
}

const SKIP: ReadonlySet<DistrictKind> = new Set([...NO_WALK, 'apartment'] as DistrictKind[]); // 아파트 땅은 aptGrounds.ts가 덮는다

const raised = (x: number, z: number): boolean => onRange(x, z) && terrainHeight(x, z) > 0;

// (x, z) 둘레 r 안에서 물, 지상 고가, 다른 바닥을 쓰는 구역을 피했는지 묻는 함수. 물과 고가가 멀면 점마다 다시 묻지 않는다
function dryNear(x: number, z: number, r: number): (x: number, z: number) => boolean {
  const water = !waterClear(x, z, 8 + r);
  const highway = onAtGradeHighway(x, z, 2 + r);
  return (px, pz) =>
    (!water || waterClear(px, pz, 8)) &&
    (!highway || !onAtGradeHighway(px, pz, 2)) &&
    !SKIP.has(zoneAt(px, pz).kind);
}

// 물, 비탈, 다른 바닥을 쓰는 구역에 걸친 조각은 표본 칸으로 덜어 낸다
function trimGround(p: Vec2[], zone: DistrictZone): Vec2[][] {
  if (size(p) < SAMPLE * SAMPLE) {
    const c = center(p);
    return dryNear(c.x, c.z, 0)(c.x, c.z) && !raised(c.x, c.z) && !p.some((q) => raised(q.x, q.z))
      ? [p]
      : [];
  }
  const step = size(p) > COARSE ? 2 * SAMPLE : SAMPLE;
  const l = p.map((q) => toLocal(q.x, q.z, zone.gridAngle));
  const b = polyBounds(l);
  const mid = toWorld((b.minX + b.maxX) / 2, (b.minZ + b.maxZ) / 2, zone.gridAngle);
  const r = Math.hypot(b.maxX - b.minX, b.maxZ - b.minZ) / 2 + 2 * step;
  const hilly = onRange(mid.x, mid.z, r);
  const dry = dryNear(mid.x, mid.z, r);
  const known = new Map<string, boolean>();
  const high = (u: number, v: number): boolean => {
    const key = `${u},${v}`;
    let h = known.get(key);
    if (h === undefined) {
      const q = toWorld(u * step, v * step, zone.gridAngle);
      known.set(key, (h = raised(q.x, q.z)));
    }
    return h;
  };
  const reach = -step * Math.SQRT1_2 - 0.1;
  const apart = (x: number, z: number): boolean =>
    l.some((q, i) => {
      const r = l[(i + 1) % l.length] as Vec2;
      return cross(q, r, { x, z }) < reach * Math.hypot(r.x - q.x, r.z - q.z);
    });
  let left = [p];
  const [u0, u1] = [Math.floor(b.minX / step), Math.ceil(b.maxX / step)];
  for (let v = Math.floor(b.minZ / step); v * step < b.maxZ; v++) {
    let [first, end] = [u0, u1];
    while (first < end && apart((first + 0.5) * step, (v + 0.5) * step)) first++;
    while (first < end && apart((end - 0.5) * step, (v + 0.5) * step)) end--;
    let from: number | null = null;
    for (let u = first; u <= end; u++) {
      const c = toWorld((u + 0.5) * step, (v + 0.5) * step, zone.gridAngle);
      const wet =
        u < end &&
        (!dry(c.x, c.z) ||
          (hilly &&
            (high(u + 0.5, v + 0.5) ||
              high(u, v) ||
              high(u + 1, v) ||
              high(u, v + 1) ||
              high(u + 1, v + 1))));
      if (wet && from === null) from = u;
      if (wet || from === null) continue;
      // 조각 밖으로 이어지는 쪽은 끝까지 늘려, 자르는 선이 조각을 더 나누지 않게 한다
      const [x0, x1] = [from === first ? u0 : from, u === end ? u1 : u];
      const m = toWorld(((x0 + x1) / 2) * step, (v + 0.5) * step, zone.gridAngle);
      const o = {
        ...m,
        hw: ((x1 - x0) / 2) * step + 0.01,
        hd: step / 2 + 0.01,
        rotY: zone.gridAngle,
      };
      left = left.flatMap((q) => subtract(q, clockwise(obbCorners(o))));
      from = null;
    }
  }
  return left;
}

function hull(pts: readonly Vec2[]): Vec2[] {
  const s = [...pts].sort((a, b) => a.x - b.x || a.z - b.z);
  const chain = (list: readonly Vec2[]): Vec2[] => {
    const out: Vec2[] = [];
    for (const p of list) {
      while (out.length > 1 && cross(out.at(-2) as Vec2, out.at(-1) as Vec2, p) <= 1e-4) out.pop();
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return [...chain(s), ...chain(s.reverse())];
}

// 합쳐도 볼록한 조각끼리 합친다. 겹치지 않으므로 볼록 껍질의 넓이가 두 넓이의 합이면 합친 모양이 곧 껍질이다
function merge(pieces: Vec2[][]): Vec2[][] {
  const list = pieces.map((p) => ({ p, n: size(p), box: polyBounds(p) }));
  for (let i = 0; i < list.length; i++) {
    for (let j = 0; j < list.length; j++) {
      const [a, b] = [list[i], list[j]] as [(typeof list)[number], (typeof list)[number]];
      if (i === j || !boundsOverlap(a.box, b.box)) continue;
      const h = hull([...a.p, ...b.p]);
      const n = size(h);
      if (n - a.n - b.n > 0.02) continue;
      list[i] = { p: h, n, box: polyBounds(h) };
      list.splice(j, 1);
      if (j < i) i--;
      j = -1;
    }
  }
  return list.map((l) => l.p);
}

type Piece = { poly: Vec2[]; zone: DistrictZone; box: Bounds };

const spread = (b: Bounds): number => (b.maxX - b.minX) * (b.maxZ - b.minZ);

const boxed = (poly: Vec2[]): Cover => ({ poly, box: polyBounds(poly) });

function cut(p: Cover, by: readonly Vec2[]): Cover[] {
  const rest = subtract(p.poly, by);
  return rest[0] === p.poly ? [p] : rest.map(boxed);
}

function barePieces(L: Layout): Piece[] {
  const C = covers(L);
  const out: Piece[] = [];
  for (const zone of ZONES) {
    if (!hasGrid(zone) || SKIP.has(zone.kind)) continue;
    const { u0, u1, v0, v1 } = gridRange(zone);
    const [P, Q] = [zone.roadPitch, zone.roadPitchV];
    for (let i = Math.floor(u0 / P); i < Math.ceil(u1 / P); i++) {
      for (let j = Math.floor(v0 / Q); j < Math.ceil(v1 / Q); j++) {
        const cell = clockwise(
          (
            [
              [i, j],
              [i + 1, j],
              [i + 1, j + 1],
              [i, j + 1],
            ] as const
          ).map(([a, b]) => gridToWorld(zone, a * P, b * Q)),
        );
        if (![...cell, center(cell)].some((p) => zoneAt(p.x, p.z).id === zone.id)) continue;
        let left = [boxed(cell)];
        const box = polyBounds(cell);
        const near = C.grid
          .query(box)
          .map((k) => C.list[k] as Cover)
          .filter((s) => boundsOverlap(box, s.box))
          .sort((p, q) => spread(q.box) - spread(p.box)); // 큰 모양부터 빼야 조각이 적다
        for (const s of near) {
          if (!left.some((p) => boundsOverlap(p.box, s.box))) continue;
          left = left.flatMap((p) => (boundsOverlap(p.box, s.box) ? cut(p, s.poly) : [p]));
          if (left.length === 0) break;
        }
        if (left.reduce((n, p) => n + size(p.poly), 0) > size(cell) * FIELD) continue;
        for (const p of merge(
          merge(left.map((p) => p.poly))
            .filter(thick)
            .flatMap((q) => trimGround(q, zone)),
        )) {
          if (!thick(p)) continue;
          out.push({ poly: p, zone, box: polyBounds(p) });
          C.add(p); // 이웃 구역의 격자 칸이 겹쳐도 한 번만 깐다
        }
      }
    }
  }
  return out;
}

// 선분 a-b에서 다른 선분들이 맞닿은 구간을 뺀 나머지
function uncovered(a: Vec2, b: Vec2, others: readonly Segment[], tol: number): Segment[] {
  const n = Math.hypot(b.x - a.x, b.z - a.z);
  if (n < 1e-3) return [];
  const [ux, uz] = [(b.x - a.x) / n, (b.z - a.z) / n];
  const cuts: [number, number][] = [];
  for (const o of others) {
    const off = (p: Vec2): number => Math.abs((p.x - a.x) * uz - (p.z - a.z) * ux);
    if (off(o.a) > tol || off(o.b) > tol) continue;
    const along = (p: Vec2): number => (p.x - a.x) * ux + (p.z - a.z) * uz;
    const [s, t] = [along(o.a), along(o.b)];
    cuts.push([Math.min(s, t), Math.max(s, t)]);
  }
  cuts.sort((p, q) => p[0] - q[0]);
  const at = (s: number): Vec2 => ({ x: a.x + ux * s, z: a.z + uz * s });
  const out: Segment[] = [];
  let s = 0;
  for (const [c0, c1] of [...cuts, [n, n] as [number, number]]) {
    if (Math.min(c0, n) - s > 0.02) out.push({ a: at(s), b: at(Math.min(c0, n)) });
    s = Math.max(s, c1);
  }
  return out;
}

const sides = (p: readonly Vec2[]): Segment[] =>
  p.map((a, i) => ({ a, b: p[(i + 1) % p.length] as Vec2 }));

const lengthOf = (list: readonly Segment[]): number =>
  list.reduce((n, s) => n + Math.hypot(s.b.x - s.a.x, s.b.z - s.a.z), 0);

function groups(pieces: readonly Piece[]): { all: Piece[]; edges: Segment[] }[] {
  const grid = new GridHash(48);
  pieces.forEach((p, i) => grid.insert(i, p.box));
  const parent = pieces.map((_, i) => i);
  const root = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i] as number] as number;
    return i;
  };
  const edges = pieces.map((p, i) => {
    const near = grid.query(p.box).filter((j) => j !== i);
    return sides(p.poly).flatMap((e) => {
      const full = Math.hypot(e.b.x - e.a.x, e.b.z - e.a.z);
      let left = [e];
      for (const j of near) {
        if (!left.length) break;
        const next = left.flatMap((s) =>
          uncovered(s.a, s.b, sides((pieces[j] as Piece).poly), 0.03),
        );
        if (full - lengthOf(next) > 0.5 && lengthOf(left) - lengthOf(next) > 0.5)
          parent[root(i)] = root(j);
        left = next;
      }
      return left;
    });
  });
  const by = new Map<number, { all: Piece[]; edges: Segment[] }>();
  pieces.forEach((p, i) => {
    const g = by.get(root(i)) ?? { all: [], edges: [] };
    g.all.push(p);
    g.edges.push(...(edges[i] as Segment[]));
    by.set(root(i), g);
  });
  return [...by.values()];
}

const inside = (pieces: readonly Vec2[][], box: Vec2[]): boolean => {
  const want = size(box);
  let got = 0;
  for (const p of pieces) if ((got += size(intersect(p, box))) > want * 0.995) return true;
  return false;
};

// 길에 닿는 긴 변을 등지고 칸 한 줄과 통로가 들어가는 자리를 찾는다
function parkingBays(pieces: readonly Vec2[][], fronts: readonly Segment[]): Infill['bays'] {
  const long = [...fronts].sort((p, q) => lengthOf([q]) - lengthOf([p])).slice(0, 4);
  let best: Infill['bays'] = [];
  for (const f of long) {
    const n = lengthOf([f]);
    const [ux, uz] = [(f.b.x - f.a.x) / n, (f.b.z - f.a.z) / n];
    const rotY = Math.atan2(-uz, ux);
    const bays: Infill['bays'] = [];
    for (let k = 0; k < Math.floor(n / BAY_W); k++) {
      const s = (k + 0.5) * BAY_W;
      const box = (
        depth: number,
        len: number,
      ): Vec2 & { hw: number; hd: number; rotY: number } => ({
        x: f.a.x + ux * s - uz * depth, // 진행 방향 오른쪽이 안쪽
        z: f.a.z + uz * s + ux * depth,
        hw: BAY_W / 2 - 0.02,
        hd: len / 2 - 0.02,
        rotY,
      });
      const need = 1 + BAY_D + AISLE;
      if (!inside(pieces, clockwise(obbCorners(box(need / 2, need))))) continue;
      const c = box(1 + BAY_D / 2, BAY_D);
      bays.push({ x: c.x, z: c.z, rotY });
    }
    if (bays.length > best.length) best = bays;
  }
  return best;
}

// 구역별 [주차장, 나머지 가운데 녹지]의 몫
const SHARE: Partial<Record<DistrictKind, readonly [number, number]>> = {
  campus: [0, 0.9],
  sangga: [0.45, 0.4],
  industrial: [0.5, 0.5],
  datacenter: [0.6, 0.6],
  brick: [0.35, 0.4],
  midtown: [0.3, 0.45],
  corridor: [0.2, 0.35],
  megacore: [0, 0.45],
  oldtown: [0, 0.35],
};

function kindOf(kind: DistrictKind, area: number, bays: number, seed: number): InfillKind {
  if (area < 120) return 'plaza';
  const [lots, green] = SHARE[kind] ?? [0, 0];
  const parking = bays >= 4 && area < 3000 ? lots : 0;
  if (seed < parking) return 'parking';
  const rest = (seed - parking) / (1 - parking);
  return rest < green ? 'green' : 'plaza';
}

export function planInfills(L: Layout): Infill[] {
  const { shapes, grid } = pavement(L);
  const touching = (e: Segment): boolean => {
    const box = segmentBounds(e.a, e.b, TOUCH);
    const walk = grid
      .query(box)
      .flatMap((i) => sides((shapes[i] as (typeof shapes)[number]).poly))
      .filter((s) => boundsOverlap(segmentBounds(s.a, s.b, 0), box));
    return lengthOf(uncovered(e.a, e.b, walk, TOUCH)) < lengthOf([e]) / 2;
  };
  const out: Infill[] = [];
  for (const { all, edges } of groups(barePieces(L))) {
    const area = all.reduce((n, p) => n + size(p.poly), 0);
    if (area < MIN_AREA || area > MAX_AREA) continue;
    const fronts = edges.filter(touching);
    const back = fronts.length === 0; // 길에 닿지 않는 건물 뒤편
    if (back && area < STAND_AREA) continue;
    const main = all.reduce((p, q) => (size(q.poly) > size(p.poly) ? q : p));
    const c = center(main.poly);
    const seed = spotRng(L.seed, 'infill', c).next();
    const pieces = all.map((p) => p.poly);
    const spots = area >= 200 ? parkingBays(pieces, fronts) : [];
    const kind = back ? 'green' : kindOf(main.zone.kind, area, spots.length, seed);
    out.push({
      id: out.length,
      zoneId: main.zone.id,
      kind,
      stand: kind !== 'parking' && !back && area >= STAND_AREA,
      x: c.x,
      z: c.z,
      y: SIDEWALK_H, // terrainHeight가 0인 평지에만 깐다
      area,
      pieces,
      edges: area < STAND_AREA ? [] : edges,
      fronts: area < STAND_AREA ? [] : fronts,
      bays: kind === 'parking' ? spots : [],
      seed,
    });
  }
  return out;
}
