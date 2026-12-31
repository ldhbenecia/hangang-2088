import { buildingsInAabb, districtAt, toLocal, type Layout, type Road } from '../city/layout';
import type { Block } from '../city/types';
import { pavedBlocks, type PaveRect } from '../buildings/roads';
import { planVerges, vergeCorners } from '../buildings/verges';
import { footprintObb, obbCorners } from '../city/math';
import { GridHash, segmentBounds } from '../city/spatial';
import { SIZE, planStreetProps } from '../buildings/streetProps';
import type { SlotKind } from '../city/types';

export type V3 = readonly [number, number, number];

// 인도 위 한 바퀴 트랙: a→b(바깥 차선), b에서 건물 쪽으로 shift만큼, b→a, 다시 a로. 같은 트랙은 모두 같은 속도라 앞뒤가 겹치지 않는다
export interface Loop {
  a: V3;
  b: V3;
  side: number; // ±1, (-dz, dx)에 곱하면 건물 쪽
  shift: number; // m
  door?: number; // m, 있으면 한 방향이다: a에서 건물 쪽 shift 안의 문에서 나와 b에서 door 안의 문으로 들어간다
  bow?: number; // m, 트랙 가운데가 (-dz, dx) 쪽으로 휜 만큼(강변 길)
}

export const TURN_MS = 2; // m/s, 이보다 빠르면 트랙 끝에서 반원으로 돈다

export const ROUTE_WIDTH = 1024; // 점 텍스처의 폭
// crossing: 연석에서 신호를 기다렸다 건너는 길. 첫 세 점의 넷째 값이 멈추는 자리(m), 기다리는 시간(s), 주기(s)이고 phase는 건너기 시작하는 때(s)다
export const RouteEnd = { openHead: 1, openTail: 2, closed: 4, crossing: 8 } as const;

// 꺾인 길(routes.ts)도 Loop로 다닌다: side는 첫 점의 번호, shift는 -점의 수, door는 길이(m), bow는 RouteEnd, a와 b는 둘레 상자
export const isRoute = (l: Pick<Loop, 'shift'>): boolean => l.shift < 0;

// 셰이더 routeAlong과 같은 계산. 걷고 있지 않은 때(문 안)는 음수
function routeAlong(
  l: Loop,
  phase: number,
  speed: number,
  t: number,
  points: Float32Array,
): number {
  const length = l.door || 1;
  if ((l.bow ?? 0) < RouteEnd.crossing) {
    const f = phase + (speed * t) / length;
    return (f - Math.floor(f)) * length;
  }
  const [hold = 0, pause = 0, period = 1] = [0, 1, 2].map((k) => points[(l.side + k) * 4 + 3]);
  const x = t - phase - Math.floor((t - phase) / period) * period;
  const on = hold + speed * x;
  return on < length ? on : Math.min(hold - speed * (period - pause - x), hold);
}

function routeAt(l: Loop, d: number, points: Float32Array): ReturnType<typeof loopAt> {
  const last = -l.shift - 1;
  const q = Math.max(0, d / (l.door || 1)) * last;
  const i = Math.min(Math.floor(q), last - 1);
  const f = q - i;
  const p = (k: number, c: number): number =>
    points[(l.side + Math.min(Math.max(k, 0), last)) * 4 + c] ?? 0;
  const mid = (c: number): number => p(i, c) + (p(i + 1, c) - p(i, c)) * f;
  const turn = (c: number): number =>
    (p(i + 1, c) - p(i - 1, c)) * (1 - f) + (p(i + 2, c) - p(i, c)) * f;
  const [fx, fz] = [turn(0), turn(2)];
  const len = Math.hypot(fx, fz) || 1;
  return { x: mid(0), y: mid(1), z: mid(2), fx: fx / len, fz: fz / len };
}

export function loopLength(l: Loop): number {
  if (isRoute(l)) return l.door ?? 0;
  if (l.door) return l.shift + Math.hypot(l.b[0] - l.a[0], l.b[2] - l.a[2]) + l.door;
  return 2 * Math.hypot(l.b[0] - l.a[0], l.b[2] - l.a[2]) + 2 * l.shift;
}

const DOOR_FADE = 1.3; // m, 문 앞에서 이만큼 걷는 동안 옅어지고 짙어진다
const OPEN_FADE = 7; // m, 문이 없는 길의 끝
export const OPEN_END = 0.02; // m, 문이 없는 한 방향 트랙의 shift와 door

const CORNER = 0.35; // m, 문과 길 사이의 모퉁이에서 앞뒤로 이만큼 걷는 동안 몸을 돌린다

const smooth = (at: number, d: number): number => {
  const q = Math.min(Math.max((d - at + CORNER) / (2 * CORNER), 0), 1);
  return q * q * (3 - 2 * q);
};

const NO_ROUTES = new Float32Array(0);

// 셰이더 trackFrame과 같은 계산
export function loopAt(
  l: Loop,
  phase: number,
  speed: number,
  t: number,
  routes: Float32Array = NO_ROUTES,
): { x: number; y: number; z: number; fx: number; fz: number } {
  if (isRoute(l)) return routeAt(l, routeAlong(l, phase, speed, t, routes), routes);
  const dx = l.b[0] - l.a[0];
  const dz = l.b[2] - l.a[2];
  const len = Math.max(Math.hypot(dx, dz), 0.01);
  const ux = dx / len;
  const uz = dz / len;
  const nx = -uz * l.side;
  const nz = ux * l.side;
  const L = l.door ? l.shift + len + l.door : 2 * len + 2 * l.shift;
  const f = phase + (speed * t) / L;
  const d = (f - Math.floor(f)) * L;
  let s: number;
  let o: number;
  let fx: number;
  let fz: number;
  if (l.door) {
    s = Math.min(Math.max(d - l.shift, 0), len);
    o = Math.max(l.shift - d, 0) + Math.max(d - l.shift - len, 0);
    const out = 1 - smooth(l.shift, d);
    const into = smooth(l.shift + len, d);
    fx = ux * (1 - out - into) + nx * (into - out);
    fz = uz * (1 - out - into) + nz * (into - out);
  } else if (d < len) [s, o, fx, fz] = [d, 0, ux, uz];
  else if (d < len + l.shift) [s, o, fx, fz] = [len, d - len, nx, nz];
  else if (d < 2 * len + l.shift) [s, o, fx, fz] = [2 * len + l.shift - d, l.shift, -ux, -uz];
  else [s, o, fx, fz] = [0, L - d, -nx, -nz];
  const back = d >= 2 * len + l.shift;
  if (!l.door && speed > TURN_MS && (back || (d >= len && d < len + l.shift))) {
    const q = ((back ? L - d : d - len) / l.shift) * Math.PI;
    const k = back ? -1 : 1;
    s += (k * Math.sin(q) * l.shift) / 2;
    o = ((1 - Math.cos(q)) * l.shift) / 2;
    fx = ux * Math.cos(q) + nx * Math.sin(q) * k;
    fz = uz * Math.cos(q) + nz * Math.sin(q) * k;
  }
  const w = Math.min(Math.max(s / len, 0), 1);
  const bow = 4 * (l.bow ?? 0) * w * (1 - w);
  const lean = (4 * (l.bow ?? 0) * (1 - 2 * w)) / len;
  const run = (fx * ux + fz * uz) * lean;
  [fx, fz] = [fx - uz * run, fz + ux * run];
  const f1 = Math.hypot(fx, fz);
  [fx, fz] = [fx / f1, fz / f1];
  return {
    x: l.a[0] + ux * s + nx * o - uz * bow,
    y: l.a[1] + ((l.b[1] - l.a[1]) * s) / len,
    z: l.a[2] + uz * s + nz * o + ux * bow,
    fx,
    fz,
  };
}

export const TRACK_GLSL = /* glsl */ `
uniform highp sampler2D uRoute;
vec4 routeTexel(float at) {
  int k = int(at + 0.5);
  return texelFetch(uRoute, ivec2(k % ${ROUTE_WIDTH}, k / ${ROUTE_WIDTH}), 0);
}
vec3 routePoint(float from, float i, float last) {
  return routeTexel(from + clamp(i, 0.0, last)).xyz;
}
float routeAlong(float side, float len, float ends, float phase, float speed, float t, out float still) {
  still = 0.0;
  if (ends < ${RouteEnd.crossing}.0) return fract(phase + speed * t / len) * len;
  float hold = routeTexel(side).w;
  float period = routeTexel(side + 2.0).w;
  float x = mod(t - phase, period);
  float on = hold + speed * x;
  if (on < len) return on;
  float back = hold - speed * (period - routeTexel(side + 1.0).w - x);
  still = step(hold, back);
  return min(back, hold);
}
float trackShow(vec3 a, vec3 b, float side, float shift, float door, float bow, float phase, float speed, float t) {
  if (shift < 0.0) {
    float ends = mod(bow, ${RouteEnd.crossing}.0);
    if (ends > 3.5) return 1.0;
    float still;
    float d = routeAlong(side, door, bow, phase, speed, t, still);
    return smoothstep(0.0, mod(ends, 2.0) > 0.5 ? ${OPEN_FADE.toFixed(1)} : ${DOOR_FADE}, d) * smoothstep(0.0, ends > 1.5 ? ${OPEN_FADE.toFixed(1)} : ${DOOR_FADE}, door - d);
  }
  if (door <= 0.0) return 1.0;
  float L = shift + max(length(b.xz - a.xz), 0.01) + door;
  float d = fract(phase + speed * t / L) * L;
  return smoothstep(0.0, shift < 0.1 ? ${OPEN_FADE.toFixed(1)} : ${DOOR_FADE}, d) * smoothstep(0.0, door < 0.1 ? ${OPEN_FADE.toFixed(1)} : ${DOOR_FADE}, L - d);
}
void trackFrame(vec3 a, vec3 b, float side, float shift, float phase, float speed, float bow, float door, float t,
    out vec3 P, out vec2 F, out float still) {
  still = 0.0;
  if (shift < 0.0) {
    float last = -shift - 1.0;
    float q = max(routeAlong(side, door, bow, phase, speed, t, still), 0.0) / door * last;
    float i = min(floor(q), last - 1.0);
    vec3 p0 = routePoint(side, i, last);
    vec3 p1 = routePoint(side, i + 1.0, last);
    P = mix(p0, p1, q - i);
    F = normalize(mix(p1.xz - routePoint(side, i - 1.0, last).xz, routePoint(side, i + 2.0, last).xz - p0.xz, max(q - i, still)));
    return;
  }
  vec2 dv = b.xz - a.xz;
  float len = max(length(dv), 0.01);
  vec2 u = dv / len;
  vec2 n = vec2(-u.y, u.x) * side;
  float L = door > 0.0 ? shift + len + door : 2.0 * len + 2.0 * shift;
  float d = fract(phase + speed * t / L) * L;
  float s;
  float o;
  if (door > 0.0) {
    s = clamp(d - shift, 0.0, len);
    o = max(shift - d, 0.0) + max(d - shift - len, 0.0);
    float away = 1.0 - smoothstep(shift - ${CORNER}, shift + ${CORNER}, d);
    float into = smoothstep(shift + len - ${CORNER}, shift + len + ${CORNER}, d);
    F = u * (1.0 - away - into) + n * (into - away);
  } else if (d < len) { s = d; o = 0.0; F = u; }
  else if (d < len + shift) { s = len; o = d - len; F = n; }
  else if (d < 2.0 * len + shift) { s = 2.0 * len + shift - d; o = shift; F = -u; }
  else { s = 0.0; o = L - d; F = -n; }
  bool back = d >= 2.0 * len + shift;
  if (door <= 0.0 && speed > ${TURN_MS.toFixed(1)} && (back || (d >= len && d < len + shift))) {
    float q = (back ? L - d : d - len) / shift * 3.14159;
    float k = back ? -1.0 : 1.0;
    s += k * sin(q) * shift * 0.5;
    o = (1.0 - cos(q)) * shift * 0.5;
    F = u * cos(q) + n * sin(q) * k;
  }
  float w = clamp(s / len, 0.0, 1.0);
  vec2 side0 = vec2(-u.y, u.x);
  F = normalize(F + side0 * dot(F, u) * 4.0 * bow * (1.0 - 2.0 * w) / len);
  vec2 xz = a.xz + u * s + n * o + side0 * 4.0 * bow * w * (1.0 - w);
  P = vec3(xz.x, mix(a.y, b.y, s / len), xz.y);
}
`;

interface Disc {
  x: number;
  z: number;
  r: number;
}

const SLOT_R: Record<SlotKind, number> = {
  tree: 0.45,
  streetLight: 0.25,
  signPole: 0.25,
  stairLamp: 0.2,
  busStop: 2.4,
  pojangmacha: 2.2,
};

type P2 = { s: number; l: number };

// 볼록 다각형을 l0 <= l <= l1 띠로 자른 뒤 s 범위
function stripRange(poly: readonly P2[], l0: number, l1: number): [number, number] | null {
  const clip = (pts: P2[], keep: (p: P2) => number): P2[] => {
    const out: P2[] = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i] as P2;
      const q = pts[(i + 1) % pts.length] as P2;
      const kp = keep(p);
      const kq = keep(q);
      if (kp >= 0) out.push(p);
      if (kp * kq < 0) {
        const t = kp / (kp - kq);
        out.push({ s: p.s + (q.s - p.s) * t, l: p.l + (q.l - p.l) * t });
      }
    }
    return out;
  };
  const pts = clip(
    clip([...poly], (p) => p.l - l0),
    (p) => l1 - p.l,
  );
  if (pts.length === 0) return null;
  let a = Infinity;
  let b = -Infinity;
  for (const p of pts) {
    a = Math.min(a, p.s);
    b = Math.max(b, p.s);
  }
  return [a, b];
}

// 인도 띠를 막는 것: 거리 슬롯, 거리 소품, 건물 외곽, 다른 차로, 미리 세운 로봇과 충전 독
export class Obstacles {
  private discs: Disc[] = [];
  private discGrid = new GridHash(16);
  private roadGrid = new GridHash(64);

  constructor(
    private readonly L: Layout,
    private readonly roads: readonly Road[],
  ) {
    for (const s of L.slots) this.add({ x: s.x, z: s.z, r: SLOT_R[s.kind] });
    for (const p of planStreetProps(L)) {
      const [w, d] = SIZE[p.kind];
      this.add({ x: p.x, z: p.z, r: Math.hypot(w, d) / 2 + 0.1 });
    }
    roads.forEach((r, id) => this.roadGrid.insert(id, segmentBounds(r.a, r.b, r.width / 2 + 1)));
  }

  add(d: Disc): void {
    this.discGrid.insert(this.discs.length, {
      minX: d.x - d.r,
      minZ: d.z - d.r,
      maxX: d.x + d.r,
      maxZ: d.z + d.r,
    });
    this.discs.push(d);
  }

  // 도로 r에서 side 쪽으로 [l0, l1] 사이에 있는 건물 벽. s에서 벽까지의 l을 돌려준다(없으면 Infinity)
  walls(r: Road, s0: number, s1: number, side: number, l1: number): (s: number) => number {
    const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
    const [ux, uz] = [(r.b.x - r.a.x) / len, (r.b.z - r.a.z) / len];
    const at = (s: number, l: number): { x: number; z: number } => ({
      x: r.a.x + ux * s - uz * l * side,
      z: r.a.z + uz * s + ux * l * side,
    });
    const box = [at(s0, 0), at(s1, 0), at(s1, l1), at(s0, l1)];
    const [xs, zs] = [box.map((p) => p.x), box.map((p) => p.z)];
    const hulls = buildingsInAabb(
      this.L,
      Math.min(...xs),
      Math.min(...zs),
      Math.max(...xs),
      Math.max(...zs),
    ).flatMap((id) => {
      const b = this.L.buildings[id];
      return b
        ? [
            obbCorners(footprintObb(b)).map((c) => ({
              s: (c.x - r.a.x) * ux + (c.z - r.a.z) * uz,
              l: (-(c.x - r.a.x) * uz + (c.z - r.a.z) * ux) * side,
            })),
          ]
        : [];
    });
    return (s) => {
      let best = Infinity;
      for (const h of hulls)
        h.forEach((p, i) => {
          const q = h[(i + 1) % h.length] as P2;
          if ((p.s - s) * (q.s - s) > 0 || p.s === q.s) return;
          best = Math.min(best, p.l + ((q.l - p.l) * (s - p.s)) / (q.s - p.s));
        });
      return best;
    };
  }

  // 점 하나가 비었는지(소품, 건물, 차로). 정지 로봇 자리를 고를 때 쓴다
  freeAt(x: number, z: number, r: number): boolean {
    for (const id of this.discGrid.query({ minX: x - r, minZ: z - r, maxX: x + r, maxZ: z + r })) {
      const d = this.discs[id] as Disc;
      if (Math.hypot(d.x - x, d.z - z) < d.r + r) return false;
    }
    if (buildingsInAabb(this.L, x - r, z - r, x + r, z + r).length > 0) return false;
    for (const id of this.roadGrid.query({ minX: x, minZ: z, maxX: x, maxZ: z })) {
      const o = this.roads[id] as Road;
      const dx = o.b.x - o.a.x;
      const dz = o.b.z - o.a.z;
      const t = Math.max(
        0,
        Math.min(1, ((x - o.a.x) * dx + (z - o.a.z) * dz) / (dx * dx + dz * dz || 1)),
      );
      if (Math.hypot(x - o.a.x - dx * t, z - o.a.z - dz * t) < o.width / 2 + r) return false;
    }
    return true;
  }

  // 도로 r의 틀(a에서 s, 수직 (-dz,dx)로 l)에서 [s0,s1] × [l0,l1] 띠가 막힌 s 구간들
  blocked(r: Road, s0: number, s1: number, l0: number, l1: number): [number, number][] {
    const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
    const ux = (r.b.x - r.a.x) / len;
    const uz = (r.b.z - r.a.z) / len;
    const to = (x: number, z: number): P2 => ({
      s: (x - r.a.x) * ux + (z - r.a.z) * uz,
      l: -(x - r.a.x) * uz + (z - r.a.z) * ux,
    });
    const corner = (s: number, l: number): { x: number; z: number } => ({
      x: r.a.x + ux * s - uz * l,
      z: r.a.z + uz * s + ux * l,
    });
    const box = [corner(s0, l0), corner(s1, l0), corner(s1, l1), corner(s0, l1)];
    const bounds = {
      minX: Math.min(...box.map((p) => p.x)),
      minZ: Math.min(...box.map((p) => p.z)),
      maxX: Math.max(...box.map((p) => p.x)),
      maxZ: Math.max(...box.map((p) => p.z)),
    };
    const out: [number, number][] = [];
    for (const id of this.discGrid.query(bounds)) {
      const d = this.discs[id] as Disc;
      const p = to(d.x, d.z);
      if (p.l + d.r > l0 && p.l - d.r < l1) out.push([p.s - d.r, p.s + d.r]);
    }
    for (const id of buildingsInAabb(this.L, bounds.minX, bounds.minZ, bounds.maxX, bounds.maxZ)) {
      const b = this.L.buildings[id];
      if (!b) continue;
      const hit = stripRange(
        obbCorners(footprintObb(b)).map((c) => to(c.x, c.z)),
        l0,
        l1,
      );
      if (hit) out.push(hit);
    }
    for (const id of this.roadGrid.query(bounds)) {
      const o = this.roads[id] as Road;
      if (o === r) continue;
      const ol = Math.hypot(o.b.x - o.a.x, o.b.z - o.a.z) || 1;
      const pad = o.width / 2 + 0.3; // 끝도 반폭만큼 늘린다: 골목 입구가 인도를 끊는다
      const ex = ((o.b.x - o.a.x) / ol) * pad;
      const ez = ((o.b.z - o.a.z) / ol) * pad;
      const hit = stripRange(
        [
          to(o.a.x - ex - ez, o.a.z - ez + ex),
          to(o.b.x + ex - ez, o.b.z + ez + ex),
          to(o.b.x + ex + ez, o.b.z + ez - ex),
          to(o.a.x - ex + ez, o.a.z - ez - ex),
        ],
        l0,
        l1,
      );
      if (hit) out.push(hit);
    }
    return out;
  }
}

// [s0,s1]에서 막힌 구간을 빼고 남은 구간(길이 min 이상)
export function freeSpans(
  s0: number,
  s1: number,
  cuts: readonly (readonly [number, number])[],
  min: number,
): [number, number][] {
  const sorted = [...cuts].sort((p, q) => p[0] - q[0]);
  const out: [number, number][] = [];
  let cur = s0;
  for (const [a, b] of sorted) {
    if (a > cur && Math.min(a, s1) - cur >= min) out.push([cur, Math.min(a, s1)]);
    cur = Math.max(cur, b);
    if (cur >= s1) break;
  }
  if (s1 - cur >= min) out.push([cur, s1]);
  return out;
}

interface Rect {
  cx: number;
  cz: number;
  ux: number;
  uz: number;
  hu: number;
  hn: number;
}

function loopRect(l: Loop, pad: number): Rect {
  const dx = l.b[0] - l.a[0];
  const dz = l.b[2] - l.a[2];
  const len = Math.max(Math.hypot(dx, dz), 0.01);
  const ux = dx / len;
  const uz = dz / len;
  return {
    cx: l.a[0] + dx / 2 - uz * l.side * (l.shift / 2),
    cz: l.a[2] + dz / 2 + ux * l.side * (l.shift / 2),
    ux,
    uz,
    hu: len / 2 + pad,
    hn: l.shift / 2 + pad,
  };
}

function rectsOverlap(p: Rect, q: Rect): boolean {
  const dx = q.cx - p.cx;
  const dz = q.cz - p.cz;
  for (const [ax, az] of [
    [p.ux, p.uz],
    [-p.uz, p.ux],
    [q.ux, q.uz],
    [-q.uz, q.ux],
  ] as const) {
    const reach = (r: Rect): number =>
      r.hu * Math.abs(r.ux * ax + r.uz * az) + r.hn * Math.abs(-r.uz * ax + r.ux * az);
    if (Math.abs(dx * ax + dz * az) > reach(p) + reach(q)) return false;
  }
  return true;
}

// 꺾인 길의 안쪽 모서리처럼 다른 도로의 트랙이 겹치는 곳에서 나중 트랙을 버린다
export class LoopSet {
  private rects: Rect[] = [];
  private grid = new GridHash(32);

  constructor(private readonly pad = 0.3) {}

  // 문을 드나드는 트랙은 줄 하나와 문까지의 두 걸음을 함께 본다
  add(l: Loop): boolean {
    if (!l.door) return this.put([loopRect(l, this.pad)]);
    const len = Math.max(Math.hypot(l.b[0] - l.a[0], l.b[2] - l.a[2]), 0.01);
    const n = [(-(l.b[2] - l.a[2]) / len) * l.side, ((l.b[0] - l.a[0]) / len) * l.side] as const;
    const leg = (p: V3, depth: number): Loop => ({
      a: p,
      b: [p[0] + n[0] * depth, p[1], p[2] + n[1] * depth],
      side: 1,
      shift: 0,
    });
    return this.put(
      [{ ...l, shift: 0 }, leg(l.a, l.shift), leg(l.b, l.door)].map((q) => loopRect(q, this.pad)),
    );
  }

  private put(rects: readonly Rect[]): boolean {
    const boxes = rects.map((r) => {
      const e = r.hu + r.hn;
      return { minX: r.cx - e, minZ: r.cz - e, maxX: r.cx + e, maxZ: r.cz + e };
    });
    const hit = rects.some((r, i) => {
      for (const id of this.grid.query(boxes[i] as (typeof boxes)[number]))
        if (rectsOverlap(r, this.rects[id] as Rect)) return true;
      return false;
    });
    if (hit) return false;
    rects.forEach((r, i) => {
      this.grid.insert(this.rects.length, boxes[i] as (typeof boxes)[number]);
      this.rects.push(r);
    });
    return true;
  }
}

const UNPAVED: ReadonlySet<string> = new Set(['hillside', 'riverside', 'palace']); // buildSidewalks가 보도 판을 깔지 않는 구역

// roadGeo.ts buildSidewalks가 까는 것과 같은 바닥: 판(pavedBlocks)과 필지가 빠진 길가의 띠(planVerges)
export class Pavement {
  private rects: { b: Block; r: PaveRect }[] = [];
  private grid = new GridHash(64);
  private verges: { x: number; z: number; nx: number; nz: number }[][] = []; // 변마다 안쪽을 보는 법선
  private vergeGrid = new GridHash(32);

  constructor(L: Layout) {
    for (const { block: b, rect: r } of pavedBlocks(L)) {
      const e = Math.hypot(Math.max(-r.x0, r.x1), Math.max(-r.z0, r.z1));
      this.grid.insert(this.rects.length, {
        minX: b.x - e,
        minZ: b.z - e,
        maxX: b.x + e,
        maxZ: b.z + e,
      });
      this.rects.push({ b, r });
    }
    for (const v of planVerges(L)) {
      const q = vergeCorners(v);
      const cx = q.reduce((n, p) => n + p.x, 0) / q.length;
      const cz = q.reduce((n, p) => n + p.z, 0) / q.length;
      const xs = q.map((p) => p.x);
      const zs = q.map((p) => p.z);
      this.vergeGrid.insert(this.verges.length, {
        minX: Math.min(...xs),
        minZ: Math.min(...zs),
        maxX: Math.max(...xs),
        maxZ: Math.max(...zs),
      });
      this.verges.push(
        q.flatMap((a, i) => {
          const b = q[(i + 1) % q.length] as { x: number; z: number };
          const len = Math.hypot(b.x - a.x, b.z - a.z);
          if (len < 1e-3) return [];
          const [nx, nz] = [-(b.z - a.z) / len, (b.x - a.x) / len];
          const k = (cx - a.x) * nx + (cz - a.z) * nz < 0 ? -1 : 1;
          return [{ x: a.x, z: a.z, nx: nx * k, nz: nz * k }];
        }),
      );
    }
  }

  private onSlab(x: number, z: number, pad: number): boolean {
    for (const id of this.grid.query({ minX: x, minZ: z, maxX: x, maxZ: z })) {
      const { b, r } = this.rects[id] as (typeof this.rects)[number];
      const p = toLocal(x - b.x, z - b.z, b.rotY);
      if (p.x >= r.x0 + pad && p.x <= r.x1 - pad && p.z >= r.z0 + pad && p.z <= r.z1 - pad)
        return true;
    }
    for (const id of this.vergeGrid.query({ minX: x, minZ: z, maxX: x, maxZ: z }))
      if (this.verges[id]?.every((e) => (x - e.x) * e.nx + (z - e.z) * e.nz >= pad)) return true;
    return false;
  }

  // 판 위이거나 판을 깔지 않는 구역이면 true. pad만큼 바닥 가장자리에서 안쪽이어야 한다
  on(x: number, z: number, pad = 0.2): boolean {
    if (UNPAVED.has(districtAt(x, z)) || this.onSlab(x, z, pad)) return true;
    if (pad <= 0 || !this.onSlab(x, z, 0)) return false;
    // 판과 띠가 맞닿은 이음매 위: 둘레가 모두 바닥이면 된다
    return [-pad, pad].every((o) => this.onSlab(x + o, z, 0) && this.onSlab(x, z + o, 0));
  }
}
