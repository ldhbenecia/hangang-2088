import * as THREE from 'three';
import { terrainHeight } from '../city/layout';
import { zoneById } from '../city/districts';
import { closestSegmentPoint, pointInPolygon, toLocal, toWorld } from '../city/math';
import { GridHash, segmentBounds, type Bounds } from '../city/spatial';
import { planBands, type BandSpan } from './avenueBand';
import type { Block, Infill, Layout, Road, TaxiStand, Vec2 } from '../city/types';
import { TERRAIN_COLORS } from '../core/palette';
import { ROAD } from './colors';
import { QUIET } from './edgeSpan';
import { laneSplit } from './laneSplit';
import { mergeIntervals } from './params';
import { clip, planVerges, vergeCorners, type Verge } from './verges';
import {
  SIDEWALK_H,
  isHill,
  roadLanes,
  markCell,
  markGroup,
  TERRAIN_STEP,
  terrainBreaks,
  maxTerrainAlong,
  roadHeight,
  joint,
  taperLength,
  crossingHalf,
  roadMesh,
  type TJunction,
  tJunction,
  type PaveRect,
  pavedBlocks,
} from './roads';

// 도시 워커(와 그 대체 경로)만 부르는 도로·보도 메시 빌더. roads.ts는 앱이 처음부터 쓰므로 여기서 거꾸로 불러오지 않는다

type EdgeSpan = readonly [x0: number, x1: number, z0: number, z1: number]; // m
const NO_EDGE: readonly EdgeSpan[] = Array.from({ length: 4 }, () => [-1, -1, -1, -1] as const);

class FlatBuilder {
  pos: number[] = [];
  col: number[] = [];
  nrm: number[] = [];
  idx: number[] = [];
  edge: number[] = []; // 보도만 쓴다: 정점마다 판의 네 변까지 거리(EdgeSpan)
  private c = new THREE.Color();
  quad(
    p: readonly (readonly [number, number, number])[],
    hex: number,
    n: readonly [number, number, number] = [0, 1, 0],
    edge: readonly EdgeSpan[] = NO_EDGE,
  ): void {
    this.c.setHex(hex);
    for (const e of edge) this.edge.push(...e);
    const base = this.pos.length / 3;
    for (const v of p) {
      this.pos.push(v[0], v[1], v[2]);
      this.col.push(this.c.r, this.c.g, this.c.b);
      this.nrm.push(n[0], n[1], n[2]);
    }
    const same = (i: number, j: number): boolean =>
      p[i]?.[0] === p[j]?.[0] && p[i]?.[2] === p[j]?.[2] && p[i]?.[1] === p[j]?.[1];
    if (!same(0, 1) && !same(1, 2)) this.idx.push(base, base + 1, base + 2); // 접힌 삼각형은 정점만 두고 그리지 않는다
    if (!same(2, 3) && !same(3, 0)) this.idx.push(base, base + 2, base + 3);
  }
  append(o: FlatBuilder): void {
    const base = this.pos.length / 3;
    this.pos.push(...o.pos);
    this.col.push(...o.col);
    this.nrm.push(...o.nrm);
    this.edge.push(...o.edge);
    for (const i of o.idx) this.idx.push(base + i);
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

class MarkSink {
  private cells = new Map<number, [near: FlatBuilder, far: FlatBuilder]>();
  at(x: number, z: number): [FlatBuilder, FlatBuilder] {
    const c = markCell(x, z);
    let b = this.cells.get(c);
    if (!b) {
      b = [new FlatBuilder(), new FlatBuilder()];
      this.cells.set(c, b);
    }
    return b;
  }
  appendTo(B: FlatBuilder, groups: [number, number, number][]): void {
    for (const [cell, pair] of [...this.cells].sort((a, b) => a[0] - b[0])) {
      pair.forEach((b, k) => {
        const start = B.idx.length;
        B.append(b);
        if (B.idx.length > start)
          groups.push([start, B.idx.length - start, markGroup(cell, k === 1)]);
      });
    }
  }
}

const mixHex = (a: number, b: number, t: number): number =>
  new THREE.Color(a).lerp(new THREE.Color(b), t).getHex();

const SLAB_STEP = 6; // m, 보도 윗면이 0.15 m 떠 있어 도로보다 성겨도 됨

// 끝이 상대 도로 면 안에서 멈춘 T자 교차도 교차로 본다(허용 폭은 m 단위로 상대 반폭 + 1)
function crossT(r: Road, o: Road): number | null {
  const { a, b } = r;
  const { a: c, b: d } = o;
  const rx = b.x - a.x;
  const rz = b.z - a.z;
  const sx = d.x - c.x;
  const sz = d.z - c.z;
  const den = rx * sz - rz * sx;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((c.x - a.x) * sz - (c.z - a.z) * sx) / den;
  const u = ((c.x - a.x) * rz - (c.z - a.z) * rx) / den;
  const tt = Math.max(0.02, (o.width / 2 + 1) / (Math.hypot(rx, rz) || 1));
  const tu = Math.max(0.02, (r.width / 2 + 1) / (Math.hypot(sx, sz) || 1));
  if (t < -tt || t > 1 + tt || u < -tu || u > 1 + tu) return null;
  return t;
}

// 이음매 바깥쪽에 벌어지는 쐐기 틈을 아스팔트 삼각형으로 메운다
function jointWedge(B: FlatBuilder, r: Road, o: Road): void {
  const side = (s: Road, at: Road['a']): [number, number][] => {
    const l = Math.hypot(s.b.x - s.a.x, s.b.z - s.a.z) || 1;
    const px = (-(s.b.z - s.a.z) / l) * (s.width / 2);
    const pz = ((s.b.x - s.a.x) / l) * (s.width / 2);
    return [
      [at.x + px, at.z + pz],
      [at.x - px, at.z - pz],
    ];
  };
  const p = r.b;
  const y = (x: number, z: number): number => roadHeight(r, x, z); // 안쪽 겹침은 같은 색, 같은 법선이라 깜박임이 안 보인다
  const sr = side(r, p);
  const so = side(o, p);
  for (let k = 0; k < 2; k++) {
    const [ax, az] = sr[k] as [number, number];
    const [bx, bz] = so[k] as [number, number];
    const cw = (ax - p.x) * (bz - p.z) - (az - p.z) * (bx - p.x) > 0;
    const v = (x: number, z: number): [number, number, number] => [x, y(x, z), z];
    const tri: [number, number, number][] = cw
      ? [v(p.x, p.z), v(bx, bz), v(ax, az), v(ax, az)]
      : [v(p.x, p.z), v(ax, az), v(bx, bz), v(bx, bz)];
    B.quad(tri, ROAD.asphalt);
  }
}

// 좁은 길 끝을 넓은 길 폭까지 사다리꼴로 벌린다
function taper(B: FlatBuilder, r: Road, o: Road, end: 'a' | 'b'): number {
  const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
  const T = Math.min(len / 2, taperLength(r.width, o.width));
  const dx = (r.b.x - r.a.x) / len;
  const dz = (r.b.z - r.a.z) / len;
  const P = (s: number, l: number): [number, number, number] => {
    const x = r.a.x + dx * s - dz * l;
    const z = r.a.z + dz * s + dx * l;
    return [x, roadHeight(r, x, z), z];
  };
  const hn = r.width / 2;
  const hw = o.width / 2;
  if (end === 'b') B.quad([P(len - T, hn), P(len, hw), P(len, -hw), P(len - T, -hn)], ROAD.asphalt);
  else B.quad([P(0, hw), P(T, hn), P(T, -hn), P(0, -hw)], ROAD.asphalt);
  return T;
}

function strip(
  B: FlatBuilder,
  r: Road,
  s0: number,
  s1: number,
  l0: number,
  l1: number,
  lift: number,
  hex: number,
): void {
  const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
  const dx = (r.b.x - r.a.x) / len;
  const dz = (r.b.z - r.a.z) / len;
  const m = roadMesh(r);
  const P = (s: number, l: number): [number, number, number] => [
    r.a.x + dx * s - dz * l,
    m.y(s, l) + lift,
    r.a.z + dz * s + dx * l,
  ];
  const st = [s0, ...m.s.filter((v) => v > s0 + 1e-6 && v < s1 - 1e-6), s1];
  for (let i = 1; i < st.length; i++) {
    const a = st[i - 1] as number;
    const b = st[i] as number;
    const n = Math.max(1, Math.ceil((m.sub((a + b) / 2) * (l1 - l0)) / r.width - 1e-9));
    for (let k = 0; k < n; k++) {
      const lo = l0 + ((l1 - l0) * k) / n;
      const hi = l0 + ((l1 - l0) * (k + 1)) / n;
      B.quad([P(a, hi), P(b, hi), P(b, lo), P(a, lo)], hex); // 대각선 (a, hi)–(b, lo): RoadMesh.y가 같은 삼각형으로 잰다
    }
  }
}

// T자 끝: o의 면을 r의 연석선까지 비스듬히 자른 조각. 비탈에서는 strip과 같은 정점 줄로 나눠 면이 어긋나지 않는다
function teeEnd(B: FlatBuilder, t: TJunction, hex: number): void {
  const o = t.o;
  const len = Math.hypot(o.b.x - o.a.x, o.b.z - o.a.z);
  const dx = (o.b.x - o.a.x) / len;
  const dz = (o.b.z - o.a.z) / len;
  const m = roadMesh(o);
  const hw = o.width / 2;
  const P = (s: number, l: number): [number, number, number] => [
    o.a.x + dx * s - dz * l,
    m.y(s, l),
    o.a.z + dz * s + dx * l,
  ];
  const edge = (l: number): number => t.sl + ((t.sr - t.sl) * (l + hw)) / (2 * hw);
  const sub = m.sub((t.sm + (t.sl + t.sr) / 2) / 2);
  const n = sub * Math.max(1, Math.ceil(Math.abs(t.sl - t.sr) / TERRAIN_STEP / sub));
  for (let k = 0; k < n; k++) {
    const lo = -hw + (2 * hw * k) / n;
    const hi = -hw + (2 * hw * (k + 1)) / n;
    const eLo = edge(lo);
    const eHi = edge(hi);
    const b = t.end === 'b';
    const s0 = b ? Math.min(eLo, eHi) : Math.max(eLo, eHi); // 곧은 칸이 끝나는 곳
    const inner = Math.min(s0, t.sm);
    const outer = Math.max(s0, t.sm);
    const cols =
      outer - inner < 1e-6
        ? []
        : [inner, ...m.s.filter((v) => v > inner + 1e-6 && v < outer - 1e-6), outer];
    for (let i = 1; i < cols.length; i++) {
      const p = cols[i - 1] as number;
      const q = cols[i] as number;
      B.quad([P(p, hi), P(q, hi), P(q, lo), P(p, lo)], hex);
    }
    if (Math.abs(eLo - eHi) < 1e-6) continue;
    const farLo = b ? eLo > eHi : eLo < eHi;
    const far = farLo ? eLo : eHi;
    const p = Math.min(s0, far);
    const q = Math.max(s0, far);
    if (farLo && b) B.quad([P(p, hi), P(p, hi), P(q, lo), P(p, lo)], hex);
    else if (b) B.quad([P(p, hi), P(q, hi), P(p, lo), P(p, lo)], hex);
    else if (farLo) B.quad([P(q, hi), P(q, hi), P(q, lo), P(p, lo)], hex);
    else B.quad([P(p, hi), P(q, hi), P(q, lo), P(q, lo)], hex);
  }
}

const ICON_GAP = 45; // m
const ICON_TALL = 2; // 눈높이에서 눌려 보이는 만큼 진행 방향으로 늘린다
const PAINT_FLAT = 0.002; // m, 도로 칸이 이보다 덜 비틀리면 사각형 하나로 둔다
const PAINT_STEP = 50; // m, 표시 칸(MARK_CELL)마다 나눠 담게 자르는 길이

// 넓은 색 바닥. 점선처럼 가까운 칸에서만 그린다. 비틀린 칸에서는 도로 삼각형의 대각선이 지나는 곳에서 잘라 도로 면과 정확히 겹친다(깜박임은 wetSurface.ts가 몇 mm 띄워 막는다)
function paint(
  marks: MarkSink,
  r: Road,
  s0: number,
  s1: number,
  a: number,
  b: number,
  hex: number,
): void {
  const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
  const m = roadMesh(r);
  const [lo, hi] = [Math.min(a, b), Math.max(a, b)];
  const put = (p: number, q: number, l0: number, l1: number): void => {
    const t = (p + q) / 2 / len;
    const [near] = marks.at(r.a.x + (r.b.x - r.a.x) * t, r.a.z + (r.b.z - r.a.z) * t);
    strip(near, r, p, q, l0, l1, 0, hex);
  };
  const n = Math.max(1, Math.ceil((s1 - s0) / PAINT_STEP));
  let from = s0; // 평평한 칸은 PAINT_STEP까지 이어 붙인다
  const flush = (to: number): void => {
    const k = Math.max(1, Math.ceil(((to - from) / (s1 - s0)) * n - 1e-9));
    if (to - from > 1e-6)
      for (let i = 0; i < k; i++)
        put(from + ((to - from) * i) / k, from + ((to - from) * (i + 1)) / k, lo, hi);
  };
  const hw = r.width / 2;
  for (let i = 1; i < m.s.length; i++) {
    const [ca, cb] = [m.s[i - 1] as number, m.s[i] as number];
    const [p, q] = [Math.max(s0, ca), Math.min(s1, cb)];
    if (q - p < 1e-6) continue;
    const e = 1e-6;
    const twist = m.y(ca + e, -hw) + m.y(cb - e, hw) - m.y(ca + e, hw) - m.y(cb - e, -hw);
    if (Math.abs(twist) < PAINT_FLAT) continue;
    flush(p);
    from = q;
    const subs = m.sub((ca + cb) / 2);
    for (let k = 0; k < subs; k++) {
      const [g0, g1] = [-hw + (r.width * k) / subs, -hw + (r.width * (k + 1)) / subs];
      const [l0, l1] = [Math.max(lo, g0), Math.min(hi, g1)];
      if (l1 - l0 < 1e-6) continue;
      const cut = (l: number): number => ca + (cb - ca) * (1 - (l - g0) / (g1 - g0));
      const st = [p, ...[cut(l1), cut(l0)].filter((v) => v > p + 1e-6 && v < q - 1e-6), q];
      for (let j = 1; j < st.length; j++) put(st[j - 1] as number, st[j] as number, l0, l1);
    }
  }
  flush(s1);
}

// 서비스 차로 바닥의 로봇 그림. [진행 방향 s0, s1, 옆 l0, l1] (m)
const ROBOT: readonly (readonly [number, number, number, number])[] = [
  [0, 0.3, -0.7, -0.25],
  [0, 0.3, 0.25, 0.7],
  [0.45, 1.1, -0.7, 0.7],
  [1.1, 1.6, -0.7, -0.42],
  [1.1, 1.6, -0.14, 0.14],
  [1.1, 1.6, 0.42, 0.7],
  [1.6, 2, -0.7, 0.7],
  [2, 2.7, -0.07, 0.07],
];

function serviceIcon(marks: MarkSink, r: Road, s: number, l: number, dir: number): void {
  const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
  const t = s / len;
  const [near] = marks.at(r.a.x + (r.b.x - r.a.x) * t, r.a.z + (r.b.z - r.a.z) * t);
  for (const [s0, s1, l0, l1] of ROBOT) {
    const [a, b] = [s + dir * s0 * ICON_TALL, s + dir * s1 * ICON_TALL];
    strip(near, r, Math.min(a, b), Math.max(a, b), l + l0, l + l1, 0.03, ROAD.markWhite);
  }
}

const LINE_STEP = 100; // m, 긴 선을 가까운 칸에 나눠 담는 길이

export function buildRoads(L: Layout): THREE.BufferGeometry {
  const B = new FlatBuilder();
  const marks = new MarkSink();
  const zebraFar = mixHex(ROAD.asphalt, ROAD.markWhite, 0.5); // 0.6 m 줄, 1.2 m 간격
  const dashFar = mixHex(ROAD.asphalt, ROAD.markWhite, 0.35); // 3 m 점선, 8~9 m 간격
  const yellowFar = mixHex(ROAD.asphalt, ROAD.markYellow, 0.43); // 0.7 m에 0.15 m 두 줄
  const roads = L.roads.filter((r) => r.kind !== 'stair');
  const crossBounds = (r: Road): Bounds =>
    segmentBounds(r.a, r.b, 0.03 * Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z) + 1);
  const grid = new GridHash();
  roads.forEach((r, id) => grid.insert(id, crossBounds(r)));
  const wide = new GridHash();
  roads.forEach((r, id) => wide.insert(id, segmentBounds(r.a, r.b, r.width / 2 + 1)));
  const tees = new Map<Road, TJunction[]>(); // o와 r 둘 다에서 찾는다
  for (const o of roads) {
    for (const end of [o.a, o.b]) {
      for (const id of wide.query({ minX: end.x, minZ: end.z, maxX: end.x, maxZ: end.z })) {
        const r = roads[id];
        if (!r || r === o) continue;
        const t = tJunction(o, r);
        if (!t || (t.end === 'a' ? o.a : o.b) !== end) continue;
        for (const k of [o, r]) {
          const list = tees.get(k);
          if (list) list.push(t);
          else tees.set(k, [t]);
        }
      }
    }
  }
  const bands = new Map<Road, BandSpan[]>();
  for (const s of planBands(L)) bands.set(s.road, [...(bands.get(s.road) ?? []), s]);
  for (const r of roads) {
    const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
    if (len < 0.5) continue;
    const hw = r.width / 2;
    const color = r.kind === 'alley' ? ROAD.alley : ROAD.asphalt;
    const own = (tees.get(r) ?? []).filter((t) => t.o === r);
    const tA = own.find((t) => t.end === 'a');
    const tB = own.find((t) => t.end === 'b');
    strip(B, r, tA ? tA.sm : 0, tB ? tB.sm : len, -hw, hw, 0, color);
    for (const t of own) teeEnd(B, t, color);
    if (r.kind === 'alley' || isHill(r)) continue;
    const mouths = (tees.get(r) ?? []).filter((t) => t.r === r);

    const crossings: { t: number; half: number }[] = [];
    let joinA = false;
    let joinB = false;
    let edgeA = 0;
    let edgeB = 0;
    for (const id of grid.query(crossBounds(r))) {
      const o = roads[id];
      if (!o || o === r || o.kind === 'alley') continue;
      const j = joint(r, o);
      if (j) {
        if (j === 'a') joinA = true;
        else joinB = true;
        if (o.width > r.width) {
          const T = taper(B, r, o, j);
          if (j === 'a') edgeA = T;
          else edgeB = T;
        } else if (j === 'b' && o.width === r.width) jointWedge(B, r, o);
        continue;
      }
      if (mouths.some((m) => m.o === o)) continue;
      const t = crossT(r, o);
      if (t !== null) crossings.push({ t, half: crossingHalf(r, o) });
    }
    const spans = (iv: [number, number][]): [number, number][] => {
      const free: [number, number][] = [];
      let cur = 0;
      for (const [a, b] of iv) {
        if (a * len > cur) free.push([cur, a * len]);
        cur = Math.max(cur, b * len);
      }
      if (cur < len) free.push([cur, len]);
      return free.filter(([f0, f1]) => f1 - f0 >= 6);
    };
    // T자 입구에서 건널목과 중앙선은 입구 전체에서 끊고, 차로 점선과 가장자리 선은 곁길 쪽만 끊는다
    const mouthIv = (side: number): { t: number; half: number }[] =>
      mouths
        .filter((m) => m.side === side)
        .map((m) => ({
          t: (m.mouth[0] + m.mouth[1]) / 2 / len,
          half: (m.mouth[1] - m.mouth[0]) / 2 + 1,
        }));
    const lift = 0.03;
    const markRange = (f0: number, f1: number): [number, number] => [
      f0 + (f0 === 0 && joinA ? 0 : 4.5),
      f1 - (f1 === len && joinB ? 0 : 4.5),
    ];
    const dashes = (lane: number, step: number, m0: number, m1: number): void => {
      let from = -1;
      let to = -1;
      let farB: FlatBuilder | null = null;
      const flush = (): void => {
        if (farB && to > from) strip(farB, r, from, to, lane - 0.075, lane + 0.075, lift, dashFar);
      };
      for (let s = m0; s < m1 - 3; s += step) {
        const t = (s + 1.5) / len;
        const [near, far] = marks.at(r.a.x + (r.b.x - r.a.x) * t, r.a.z + (r.b.z - r.a.z) * t);
        strip(near, r, s, s + 3, lane - 0.075, lane + 0.075, lift, ROAD.markWhite);
        if (far !== farB) {
          flush();
          farB = far;
          from = s;
        }
        to = s + 3;
      }
      flush();
    };
    const line = (m0: number, m1: number, at: number[], hex: number, farHex?: number): void => {
      const n = Math.ceil((m1 - m0) / LINE_STEP);
      for (let i = 0; i < n; i++) {
        const [s0, s1] = [m0 + ((m1 - m0) * i) / n, m0 + ((m1 - m0) * (i + 1)) / n];
        const t = (s0 + s1) / 2 / len;
        const [near, far] = marks.at(r.a.x + (r.b.x - r.a.x) * t, r.a.z + (r.b.z - r.a.z) * t);
        for (const l of at) strip(near, r, s0, s1, l - 0.075, l + 0.075, lift, hex);
        if (farHex !== undefined) strip(far, r, s0, s1, -0.35, 0.35, lift, farHex);
      }
    };
    const arterial = r.kind === 'arterial';
    const all = [...crossings, ...mouthIv(-1), ...mouthIv(1)];
    for (const [f0, f1] of spans(mergeIntervals(all, len))) {
      const zebra = r.kind === 'arterial' || r.kind === 'street';
      for (const [edge, dir] of [
        [f0, 1],
        [f1, -1],
      ] as const) {
        if (!zebra || edge <= 0.01 || edge >= len - 0.01) continue;
        const z0 = edge + dir * 0.6;
        const z1 = edge + dir * 3.6;
        const [s0, s1] = [Math.min(z0, z1), Math.max(z0, z1)];
        const t = (s0 + s1) / 2 / len;
        const [near, far] = marks.at(r.a.x + (r.b.x - r.a.x) * t, r.a.z + (r.b.z - r.a.z) * t);
        let last = -hw + 0.8;
        for (let l = -hw + 0.8; l < hw - 0.8; l += 1.2) {
          strip(near, r, s0, s1, l, l + 0.6, lift, ROAD.markWhite);
          last = l + 0.6;
        }
        if (last > -hw + 0.8) strip(far, r, s0, s1, -hw + 0.8, last, lift, zebraFar);
      }
      const [m0, m1] = markRange(f0, f1);
      if (m1 - m0 < 2) continue;
      if (arterial) {
        line(m0, m1, [-0.275, 0.275], ROAD.markYellow, yellowFar);
      } else {
        dashes(0, 8, m0, m1);
      }
    }
    const lanes = roadLanes(r.width, arterial);
    const { band, service } = laneSplit(lanes, arterial);
    const laneHalf = lanes.length > 1 ? ((lanes[1] as number) - (lanes[0] as number)) / 2 : 0;
    for (const s of bands.get(r) ?? [])
      paint(marks, r, s.s0, s.s1, s.l0 * s.side, s.l1 * s.side, ROAD.band);
    for (const side of [-1, 1]) {
      for (const [f0, f1] of spans(mergeIntervals([...crossings, ...mouthIv(side)], len))) {
        const [m0, m1] = markRange(f0, f1);
        if (m1 - m0 < 2) continue;
        for (let k = 1; k < lanes.length; k++) {
          const l = ((lanes[k - 1] as number) + (lanes[k] as number)) / 2;
          if (band && l > band[0] + 0.1 && l < band[1] - 0.1) continue; // 차가 다니지 않는 띠 안
          dashes(side * l, 9, m0, m1);
        }
        if (service !== undefined) {
          const w = laneHalf - 0.2;
          paint(marks, r, m0, m1, side * service - w, side * service + w, ROAD.service);
          for (let s = m0 + 12; s < m1 - 8; s += ICON_GAP)
            serviceIcon(marks, r, s, side * service, side);
        }
        const e0 = Math.max(m0, f0 === 0 ? edgeA : 0); // 벌어지는 구간에는 가장자리 선을 긋지 않는다
        const e1 = Math.min(m1, f1 === len ? len - edgeB : len);
        if (e1 - e0 > 1) {
          const l = side * (hw - 0.475);
          line(e0, e1, [l], ROAD.markWhite); // 0.15 m라 300 m 밖에서는 반 픽셀이 안 되어 먼 칸 몫은 없다
        }
      }
    }
  }
  for (const s of L.taxiStands) taxiBay(B, marks, L.roads[s.roadId] as Road, s);
  return withMarks(B, marks);
}

// 묶음 0은 늘 그리고, 나머지는 칸마다 가까이서만 그린다(roadMarks.ts)
function withMarks(B: FlatBuilder, marks: MarkSink): THREE.BufferGeometry {
  const groups: [number, number, number][] = [[0, B.idx.length, 0]];
  marks.appendTo(B, groups);
  const g = B.build();
  for (const [start, count, m] of groups) g.addGroup(start, count, m);
  return g;
}

type V3 = [number, number, number];

// 보도 턱은 0.15 m라 멀리서는 한 픽셀이 안 된다: 가까운 칸에서만 그린다
function curb(sink: MarkSink, p: [V3, V3, V3, V3], n: V3): void {
  const [near] = sink.at((p[0][0] + p[1][0]) / 2, (p[0][2] + p[1][2]) / 2);
  near.quad(p, ROAD.curb, n);
}

const BAY_LINE = 0.12; // m

// 보도를 파낸 승강장 바닥과 칸 선. 보도 판 쪽 턱은 notchedSlab이 만든다
function taxiBay(B: FlatBuilder, marks: MarkSink, r: Road, t: TaxiStand): void {
  const near = (r.width / 2) * t.dir;
  const far = (r.width / 2 + t.depth) * t.dir;
  const [l0, l1] = [Math.min(near, far), Math.max(near, far)];
  const s0 = t.s - t.length / 2;
  const s1 = t.s + t.length / 2;
  strip(B, r, s0, s1, l0, l1, 0, ROAD.asphalt);
  const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
  const [ux, uz] = [(r.b.x - r.a.x) / len, (r.b.z - r.a.z) / len];
  const P = (s: number, l: number): [number, number, number] => {
    const [x, z] = [r.a.x + ux * s - uz * l, r.a.z + uz * s + ux * l];
    return [x, roadHeight(r, x, z), z];
  };
  for (const e of [-1, 1]) {
    const s = t.s + (e * t.length) / 2;
    const [inner, tip, back] = [P(s, near), P(s + e * t.taper, near), P(s, far)];
    if (e * t.dir > 0) B.quad([tip, inner, back, back], ROAD.asphalt);
    else B.quad([inner, tip, back, back], ROAD.asphalt);
  }
  const [nearMarks] = marks.at(t.x, t.z);
  const lift = 0.03;
  const step = t.length / t.bays;
  for (let k = 0; k <= t.bays; k++) {
    const s = Math.min(s1 - BAY_LINE, Math.max(s0, s0 + step * k - BAY_LINE / 2));
    strip(nearMarks, r, s, s + BAY_LINE, l0, l1, lift, ROAD.markYellow);
  }
  const edge = far - (t.dir * BAY_LINE) / 2 - t.dir * 0.1;
  strip(nearMarks, r, s0, s1, edge - BAY_LINE / 2, edge + BAY_LINE / 2, lift, ROAD.markYellow);
}

const VERGE_CUT = 192; // m, 긴 띠를 자르는 길이. 변 거리가 Int16에 들고 무늬(24 m 주기)가 이어진다

function verge(B: FlatBuilder, curbs: MarkSink, v: Verge): void {
  const [a, b, c, d] = vergeCorners(v) as [Vec2, Vec2, Vec2, Vec2]; // 차도 쪽 두 점, 바깥 두 점
  const H = SIDEWALK_H;
  const V = (p: Vec2, y: number): [number, number, number] => [p.x, y, p.z];
  // 첫 변은 늘 도로 방향이고(wetSurface.ts) 위에서 볼 때 감김이 slab과 같다
  const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  const [ux, uz] = [(b.x - a.x) / l, (b.z - a.z) / l];
  const n = Math.max(1, Math.ceil(l / VERGE_CUT - 1e-6));
  const mix = (p: Vec2, q: Vec2, t: number): Vec2 => ({
    x: p.x + (q.x - p.x) * t,
    z: p.z + (q.z - p.z) * t,
  });
  for (let i = 0; i < n; i++) {
    const [t0, t1] = [(i * VERGE_CUT) / l, i === n - 1 ? 1 : ((i + 1) * VERGE_CUT) / l];
    const [pa, pb, pc, pd] = [mix(a, b, t0), mix(a, b, t1), mix(d, c, t1), mix(d, c, t0)];
    const span = (p: Vec2): EdgeSpan => {
      const along = (p.x - a.x) * ux + (p.z - a.z) * uz - i * VERGE_CUT;
      const across = Math.abs((p.z - a.z) * ux - (p.x - a.x) * uz);
      return [QUIET + 20 + along, QUIET + 100, across, QUIET + 100]; // 차도 쪽 변에만 경계석과 점자블록
    };
    const four = v.side > 0 ? [pd, pc, pb, pa] : [pa, pb, pc, pd];
    B.quad(
      four.map((p) => V(p, H)),
      ROAD.pavement,
      UP,
      four.map(span),
    );
  }
  const face = (p: Vec2, q: Vec2): void => {
    const l = Math.hypot(q.x - p.x, q.z - p.z);
    if (l < 0.05) return;
    curb(curbs, [V(p, 0), V(q, 0), V(q, H), V(p, H)], [-(q.z - p.z) / l, 0, (q.x - p.x) / l]);
  };
  const edge = (p: Vec2, q: Vec2): void => (v.side > 0 ? face(q, p) : face(p, q));
  edge(a, b);
  if (v.back) edge(c, d);
  if (v.capB) edge(b, c);
  if (v.capA) edge(d, a);
}

const BAY = { w: 2.5, d: 5 } as const; // m, infills.ts의 주차 칸

const FAR_INFILL = 120; // ㎡, 이보다 작은 틈은 멀리서 안 보여 가까운 칸에서만 그린다

function infill(far: FlatBuilder, near: MarkSink, f: Infill): void {
  const B = f.area < FAR_INFILL ? near.at(f.x, f.z)[0] : far;
  const V = (x: number, z: number, y = f.y): V3 => [x, y, z];
  const u = zoneById(f.zoneId).gridAngle;
  if (f.kind === 'green') {
    // 첫 변을 접으면 보도블록 무늬가 빠진다(wetSurface.ts addLanes)
    for (const p of f.pieces)
      for (let i = p.length - 1; i > 1; i--) {
        const [a, b, c] = [p[0], p[i], p[i - 1]] as [Vec2, Vec2, Vec2];
        B.quad([V(a.x, a.z), V(a.x, a.z), V(b.x, b.z), V(c.x, c.z)], TERRAIN_COLORS.park);
      }
  } else {
    const hex = f.kind === 'parking' ? ROAD.alley : ROAD.pavement;
    for (const p of f.pieces)
      for (const q of rows(p, u))
        B.quad(
          q.map((c) => V(c.x, c.z)),
          hex,
        );
  }
  for (const b of f.bays) {
    const [sink] = near.at(b.x, b.z);
    const at = (lx: number, lz: number): V3 => {
      const o = toWorld(lx, lz, b.rotY);
      return V(b.x + o.x, b.z + o.z, f.y + 0.02);
    };
    const line = (x0: number, x1: number, z0: number, z1: number): void =>
      sink.quad([at(x0, z1), at(x1, z1), at(x1, z0), at(x0, z0)], ROAD.markWhite);
    line(-BAY.w / 2 - 0.05, -BAY.w / 2 + 0.05, -BAY.d / 2, BAY.d / 2);
    line(BAY.w / 2 - 0.05, BAY.w / 2 + 0.05, -BAY.d / 2, BAY.d / 2);
    line(-BAY.w / 2, BAY.w / 2, -BAY.d / 2, -BAY.d / 2 + 0.1);
  }
}

// 볼록 다각형을 격자 방향 띠로 나눈다. 띠의 첫 변이 모두 격자 방향이라 보도블록 무늬가 조각 사이에서 이어진다
function rows(poly: readonly Vec2[], angle: number): Vec2[][] {
  const p = poly.map((q) => toLocal(q.x, q.z, angle));
  const vs = [...new Set(p.map((q) => Math.round(q.z * 1e3) / 1e3))].sort((a, b) => a - b);
  const span = (v: number): [number, number] => {
    let [lo, hi] = [Infinity, -Infinity];
    p.forEach((a, i) => {
      const b = p[(i + 1) % p.length] as Vec2;
      if (Math.min(a.z, b.z) > v + 1e-3 || Math.max(a.z, b.z) < v - 1e-3) return;
      const flat = Math.abs(b.z - a.z) < 2e-3;
      const t = flat ? 0 : Math.max(0, Math.min(1, (v - a.z) / (b.z - a.z)));
      for (const x of flat ? [a.x, b.x] : [a.x + (b.x - a.x) * t]) {
        lo = Math.min(lo, x);
        hi = Math.max(hi, x);
      }
    });
    return [lo, hi];
  };
  const out: Vec2[][] = [];
  for (let i = 1; i < vs.length; i++) {
    const [v0, v1] = [vs[i - 1] as number, vs[i] as number];
    if (v1 - v0 < 0.01) continue;
    const [a0, a1] = span(v0);
    const [b0, b1] = span(v1);
    const W = (x: number, z: number): Vec2 => toWorld(x, z, angle);
    out.push(
      b1 - b0 > 0.01
        ? [W(b0, v1), W(b1, v1), W(a1, v0), W(a0, v0)]
        : [W(a1, v0), W(a0, v0), W(b0, v1), W(b1, v1)],
    );
  }
  return out;
}

const UP: V3 = [0, 1, 0];

// 큰길이나 거리에 닿지 않는 변에는 QUIET를 더해 셰이더가 점자블록을 빼게 한다
function edgeSpan(r: PaveRect, off: EdgeSpan, x: number, z: number): EdgeSpan {
  return [x - r.x0 + off[0], r.x1 - x + off[1], z - r.z0 + off[2], r.z1 - z + off[3]];
}

// 보도 띠에 붙은 변은 연석이 아니다: 띠의 폭을 더해 거리가 진짜 연석에서부터 이어지게 한다
function quietEdges(L: Layout, verges: readonly Verge[]): (block: Block, r: PaveRect) => EdgeSpan {
  const roads = L.roads.filter((r) => r.kind === 'arterial' || r.kind === 'street');
  const grid = new GridHash();
  roads.forEach((r, id) => grid.insert(id, segmentBounds(r.a, r.b, r.width / 2 + 2)));
  const strips = verges.map((v) => vergeCorners(v));
  const stripGrid = new GridHash();
  strips.forEach((q, id) => {
    const [xs, zs] = [q.map((p) => p.x), q.map((p) => p.z)];
    stripGrid.insert(id, {
      minX: Math.min(...xs),
      minZ: Math.min(...zs),
      maxX: Math.max(...xs),
      maxZ: Math.max(...zs),
    });
  });
  const stripWidth = (p: Vec2): number | null => {
    for (const id of stripGrid.query({ minX: p.x, minZ: p.z, maxX: p.x, maxZ: p.z })) {
      if (!pointInPolygon(p, strips[id] as Vec2[])) continue;
      const o = (verges[id] as Verge).road;
      return Math.max(0, closestSegmentPoint(p, o.a, o.b).d - o.width / 2);
    }
    return null;
  };
  return (block, r) => {
    const c = Math.cos(block.rotY);
    const s = Math.sin(block.rotY);
    const world = (lx: number, lz: number): Vec2 => ({
      x: block.x + c * lx + s * lz,
      z: block.z - s * lx + c * lz,
    });
    const busy = (lx: number, lz: number): boolean => {
      const p = world(lx, lz);
      return grid.query({ minX: p.x, minZ: p.z, maxX: p.x, maxZ: p.z }).some((id) => {
        const o = roads[id] as Road;
        return closestSegmentPoint(p, o.a, o.b).d < o.width / 2 + 2;
      });
    };
    const cx = (r.x0 + r.x1) / 2;
    const cz = (r.z0 + r.z1) / 2;
    const side = (x0: number, z0: number, x1: number, z1: number): number => {
      const [ox, oz] = x0 === x1 ? [Math.sign(x0 - cx) * 0.1, 0] : [0, Math.sign(z0 - cz) * 0.1];
      const at = (t: number): [number, number] => [x0 + (x1 - x0) * t, z0 + (z1 - z0) * t];
      const widths = [0.1, 0.3, 0.5, 0.7, 0.9]
        .map((t) => stripWidth(world(at(t)[0] + ox, at(t)[1] + oz)))
        .filter((w): w is number => w !== null);
      if (widths.length > 2) return widths.reduce((a, w) => a + w, 0) / widths.length;
      return [0.25, 0.5, 0.75].some((t) => busy(...at(t))) ? 0 : QUIET;
    };
    return [
      side(r.x0, r.z0, r.x0, r.z1),
      side(r.x1, r.z0, r.x1, r.z1),
      side(r.x0, r.z0, r.x1, r.z0),
      side(r.x0, r.z1, r.x1, r.z1),
    ];
  };
}

export function buildSidewalks(L: Layout): THREE.BufferGeometry {
  const B = new FlatBuilder();
  const curbs = new MarkSink();
  const verges = planVerges(L);
  const plain = quietEdges(L, verges);
  for (const { block, rect } of pavedBlocks(L)) {
    const off = plain(block, rect);
    const cuts = L.taxiStands
      .map((t) => bayCut(block, rect, t, L.roads[t.roadId] as Road))
      .filter((c): c is BayCut => c !== null);
    if (cuts.length) notchedSlab(B, curbs, block, rect, off, cuts);
    else slab(B, curbs, block, rect, off);
  }
  for (const v of verges) verge(B, curbs, v);
  for (const f of L.infills) infill(B, curbs, f);
  return withMarks(B, curbs);
}

  for (const v of verges) verge(B, curbs, v);
  const g = withMarks(B, curbs);
  g.setAttribute('edge', new THREE.Float32BufferAttribute(B.edge, 4));
  return g;
}

interface BayCut {
  cx: number; // 블록 좌표
  cz: number;
  alongX: boolean; // 줄 방향이 블록의 x축인지
  out: 1 | -1; // 차도에서 보도 쪽
  half: number; // m, 칸 줄의 반길이
  taper: number;
  depth: number;
}

// 차도 가장자리(v = 0)에서 depth까지 좁아지는 사다리꼴 안인지
function inBay(c: BayCut, x: number, z: number): boolean {
  const u = Math.abs(c.alongX ? x - c.cx : z - c.cz);
  const v = (c.alongX ? z - c.cz : x - c.cx) * c.out + c.depth / 2;
  return v < c.depth && u < c.half + c.taper * (1 - v / c.depth);
}

// 승강장은 판과 나란하다(taxiStands.ts)
function bayCut(block: Block, r: PaveRect, t: TaxiStand, road: Road): BayCut | null {
  const p = toLocal(t.x - block.x, t.z - block.z, block.rotY);
  const alongX = Math.abs(Math.cos(t.rotY - block.rotY)) > 0.5;
  const hu = t.length / 2 + t.taper;
  const hx = alongX ? hu : t.depth / 2;
  const hz = alongX ? t.depth / 2 : hu;
  if (p.x + hx <= r.x0 || p.x - hx >= r.x1 || p.z + hz <= r.z0 || p.z - hz >= r.z1) return null;
  const n = toLocal(-(road.b.z - road.a.z) * t.dir, (road.b.x - road.a.x) * t.dir, block.rotY);
  return {
    cx: p.x,
    cz: p.z,
    alongX,
    out: (alongX ? n.z : n.x) > 0 ? 1 : -1,
    half: t.length / 2,
    taper: t.taper,
    depth: t.depth,
  };
}

type P2 = [x: number, z: number];

// 볼록 다각형에서 f >= 0인 쪽만 남긴다

// 평지의 판에서 승강장을 파낸다. 파낸 줄로 판 전체를 나눠 T자 접합 틈이 없다
function notchedSlab(
  B: FlatBuilder,
  curbs: MarkSink,
  block: Block,
  r: PaveRect,
  off: EdgeSpan,
  cuts: readonly BayCut[],
): void {
  const xs = [r.x0, r.x1];
  const zs = [r.z0, r.z1];
  for (const k of cuts) {
    const [us, vs, cu, cv] = k.alongX ? [xs, zs, k.cx, k.cz] : [zs, xs, k.cz, k.cx];
    us.push(cu - k.half - k.taper, cu - k.half, cu + k.half, cu + k.half + k.taper);
    vs.push(cv + (k.out * k.depth) / 2);
  }
  const lines = (v: number[], lo: number, hi: number): number[] =>
    [...new Set(v)].filter((q) => q >= lo && q <= hi).sort((a, b) => a - b);
  const X = lines(xs, r.x0, r.x1);
  const Z = lines(zs, r.z0, r.z1);
  const c = Math.cos(block.rotY);
  const s = Math.sin(block.rotY);
  const V = ([x, z]: P2, y: number): [number, number, number] => [
    block.x + c * x + s * z,
    y,
    block.z - s * x + c * z,
  ];
  const solid = (x: number, z: number): boolean =>
    x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1 && !cuts.some((k) => inBay(k, x, z));
  const H = SIDEWALK_H;
  for (let i = 1; i < X.length; i++) {
    for (let k = 1; k < Z.length; k++) {
      const [x0, x1] = [X[i - 1] as number, X[i] as number];
      const [z0, z1] = [Z[k - 1] as number, Z[k] as number];
      let poly: P2[] = [
        [x0, z1],
        [x1, z1],
        [x1, z0],
        [x0, z0],
      ];
      const mx = (x0 + x1) / 2;
      const mz = (z0 + z1) / 2;
      for (const q of cuts) {
        const v = (q.alongX ? mz - q.cz : mx - q.cx) * q.out + q.depth / 2;
        const u = Math.abs(q.alongX ? mx - q.cx : mz - q.cz);
        if (v > q.depth || u > q.half + q.taper) continue;
        poly = clip(poly, ([x, z]) => {
          const pu = Math.abs(q.alongX ? x - q.cx : z - q.cz);
          const pv = (q.alongX ? z - q.cz : x - q.cx) * q.out + q.depth / 2;
          return u < q.half ? -1 : pu - q.half - q.taper * (1 - pv / q.depth);
        });
      }
      if (poly.length < 3) continue;
      const flat = poly.findIndex((a, m) => {
        const b = poly[(m + 1) % poly.length] as P2;
        return Math.abs(a[1] - b[1]) < 1e-6 && Math.abs(a[0] - b[0]) > 1e-3;
      });
      if (flat > 0) poly = [...poly.slice(flat), ...poly.slice(0, flat)]; // 바닥 무늬(wetSurface.ts)가 사각형의 첫 변을 판석 방향으로 읽는다
      for (let m = 1; m < poly.length - 1; m += 2) {
        const [a, b, d] = [poly[0], poly[m], poly[m + 1]] as [P2, P2, P2];
        const four = [a, b, d, poly[m + 2] ?? d] as const;
        B.quad(
          four.map((q) => V(q, H)),
          ROAD.pavement,
          UP,
          four.map((q) => edgeSpan(r, off, q[0], q[1])),
        );
      }
      poly.forEach((a, m) => {
        const b = poly[(m + 1) % poly.length] as P2;
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (l < 1e-6) return;
        const nx = -(b[1] - a[1]) / l;
        const nz = (b[0] - a[0]) / l;
        if (solid((a[0] + b[0]) / 2 + nx * 0.01, (a[1] + b[1]) / 2 + nz * 0.01)) return;
        const n: [number, number, number] = [c * nx + s * nz, 0, -s * nx + c * nz];
        curb(curbs, [V(a, 0), V(b, 0), V(b, H), V(a, H)], n);
      });
    }
  }
}

function slab(B: FlatBuilder, curbs: MarkSink, block: Block, r: PaveRect, off: EdgeSpan): void {
  const c = Math.cos(block.rotY);
  const s = Math.sin(block.rotY);
  const wx = (lx: number, lz: number): number => block.x + c * lx + s * lz;
  const wz = (lx: number, lz: number): number => block.z - s * lx + c * lz;
  const corners: [number, number][] = [
    [r.x0, r.z1],
    [r.x1, r.z1],
    [r.x1, r.z0],
    [r.x0, r.z0],
  ];
  let up = 0;
  for (let i = 0; i < 4; i++) {
    const [ax, az] = corners[i] as [number, number];
    const [bx, bz] = corners[(i + 1) % 4] as [number, number];
    up = Math.max(up, maxTerrainAlong(wx(ax, az), wz(ax, az), wx(bx, bz), wz(bx, bz)));
  }
  up = Math.max(up, terrainHeight(block.x, block.z));
  // 산자락 격자는 모든 행과 열에서 같은 꺾임 위치를 써야 T자 접합 틈이 생기지 않음
  const ground = up > 0 ? (x: number, z: number): number => terrainHeight(x, z) : (): number => 0;
  const nx = up > 0 ? Math.max(1, Math.ceil((r.x1 - r.x0) / SLAB_STEP)) : 1;
  const nz = up > 0 ? Math.max(1, Math.ceil((r.z1 - r.z0) / SLAB_STEP)) : 1;
  const lxAt = (i: number): number => r.x0 + ((r.x1 - r.x0) * i) / nx;
  const lzAt = (k: number): number => r.z0 + ((r.z1 - r.z0) * k) / nz;
  const H: number[][] = [];
  for (let k = 0; k <= nz; k++) {
    const row: number[] = [];
    for (let i = 0; i <= nx; i++) {
      const lx = lxAt(i);
      const lz = lzAt(k);
      row.push(ground(wx(lx, lz), wz(lx, lz)));
    }
    H.push(row);
  }
  const xs = new Set<number>();
  const zs = new Set<number>();
  for (const row of H) for (const i of terrainBreaks(row)) xs.add(i);
  for (let i = 0; i <= nx; i++)
    for (const k of terrainBreaks(H.map((row) => row[i] as number))) zs.add(k);
  const xi = [...xs].sort((a, b) => a - b);
  const zi = [...zs].sort((a, b) => a - b);
  const y = SIDEWALK_H;
  const V = (i: number, k: number, dy: number): [number, number, number] => {
    const lx = lxAt(i);
    const lz = lzAt(k);
    return [wx(lx, lz), ((H[k] as number[])[i] as number) + dy, wz(lx, lz)];
  };
  for (let a = 1; a < xi.length; a++) {
    for (let b = 1; b < zi.length; b++) {
      const i0 = xi[a - 1] as number;
      const i1 = xi[a] as number;
      const k0 = zi[b - 1] as number;
      const k1 = zi[b] as number;
      const four = [
        [i0, k1],
        [i1, k1],
        [i1, k0],
        [i0, k0],
      ] as const;
      B.quad(
        four.map(([i, k]) => V(i, k, y)),
        ROAD.pavement,
        UP,
        four.map(([i, k]) => edgeSpan(r, off, lxAt(i), lzAt(k))),
      );
    }
  }
  const edges: { pts: [number, number][]; n: [number, number] }[] = [
    { pts: xi.map((i) => [i, nz]), n: [0, 1] },
    { pts: [...zi].reverse().map((k) => [nx, k]), n: [1, 0] },
    { pts: [...xi].reverse().map((i) => [i, 0]), n: [0, -1] },
    { pts: zi.map((k) => [0, k]), n: [-1, 0] },
  ];
  for (const e of edges) {
    const n: [number, number, number] = [c * e.n[0] + s * e.n[1], 0, -s * e.n[0] + c * e.n[1]];
    for (let j = 1; j < e.pts.length; j++) {
      const [ia, ka] = e.pts[j - 1] as [number, number];
      const [ib, kb] = e.pts[j] as [number, number];
      curb(curbs, [V(ia, ka, 0), V(ib, kb, 0), V(ib, kb, y), V(ia, ka, y)], n);
    }
  }
}
