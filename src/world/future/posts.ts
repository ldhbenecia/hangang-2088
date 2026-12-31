import { PointKind, RoadFlag, RoadKind, TILE_SIZE, UNIT, type WorldTile } from '../format';
import type { P2 } from './blocks';
import { OPEN_VIEWS } from './places';
import type { Plan, PlanStation, PlanTube } from './plan';
import { corners, rectsOverlap, ringHitsRect, segmentDistance, toWorld, type Rect } from './siting';

// 튜브와 역의 기둥이 설 자리. 차로, 교차로, 횡단보도를 피하고 큰길에서는 가운데 띠에 선다
interface Lane {
  a: P2;
  b: P2;
  half: number;
  name: string;
  oneway: boolean;
  zebra: boolean;
}

export interface Pillar extends P2 {
  r: number; // m, 비켜 갈 반지름
  kind: 'tube' | 'lift';
}

const CELL = 64; // m
const POST = 0.9; // m, 기둥 폭의 절반
const REACH = 20; // m, 튜브 축에서 기둥까지
const SHIFT = 20; // m, 길을 따라 비켜 서는 거리
const CORNER = 8; // m, 가운데 띠의 기둥이 교차로와 횡단보도에서 떨어지는 거리
const MEDIAN_HALF = 7; // m, 왕복이 한 선인 길은 이보다 넓어야 가운데에 선다
const KERB = 1.4; // m, 찻길 옆의 기둥이 되도록 떨어지는 거리
const SPAN = 2; // 튜브의 점 몇 개마다 하나

type Stand = 'median' | 'side' | 'kerb'; // kerb는 연석에 바짝 붙은 자리

export class RoadField {
  private readonly cells = new Map<string, Lane[]>();

  constructor(tiles: readonly WorldTile[]) {
    for (const t of tiles) {
      const [ox, oz] = [t.tx * TILE_SIZE, t.tz * TILE_SIZE];
      const R = t.roads;
      for (let i = 0; i < R.count; i++) {
        const flags = R.flags[i] as number;
        const zebra = (flags & RoadFlag.crossing) !== 0;
        if (flags & (RoadFlag.tunnel | RoadFlag.bridge)) continue;
        if (!zebra && (R.kind[i] as number) > RoadKind.busway) continue;
        const at = (v: number): P2 => ({
          x: ox + (t.roadVertices.x[v] as number) * UNIT,
          z: oz + (t.roadVertices.z[v] as number) * UNIT,
        });
        const lane = {
          half: Math.max(zebra ? 2 : 0, (R.width[i] as number) / 8) + (zebra ? 2 : 0), // 횡단보도는 기다리는 사람의 자리까지
          name: t.strings[R.name[i] as number] ?? '',
          oneway: (flags & RoadFlag.oneway) !== 0,
          zebra,
        };
        for (let v = R.vertices[i] as number; v + 1 < (R.vertices[i + 1] as number); v++)
          this.add({ ...lane, a: at(v), b: at(v + 1) });
      }
      for (let i = 0; i < t.points.count; i++) {
        if (t.points.kind[i] !== PointKind.crossing) continue;
        const p = {
          x: ox + (t.points.x[i] as number) * UNIT,
          z: oz + (t.points.z[i] as number) * UNIT,
        };
        this.add({ a: p, b: p, half: 5, name: '', oneway: false, zebra: true });
      }
    }
  }

  private add(l: Lane): void {
    const pad = l.half + CORNER + 4;
    const [x0, x1] = [Math.min(l.a.x, l.b.x) - pad, Math.max(l.a.x, l.b.x) + pad];
    const [z0, z1] = [Math.min(l.a.z, l.b.z) - pad, Math.max(l.a.z, l.b.z) + pad];
    for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++)
      for (let cz = Math.floor(z0 / CELL); cz <= Math.floor(z1 / CELL); cz++) {
        const key = `${cx}_${cz}`;
        const list = this.cells.get(key);
        if (list) list.push(l);
        else this.cells.set(key, [l]);
      }
  }

  // 튜브 밑을 지나는 길의 이름. 그 길의 가운데 띠를 먼저 찾는다
  nameAt(p: P2): string {
    let best = 18; // m
    let name = '';
    for (const l of this.near(p)) {
      const d = segmentDistance(p, l.a, l.b);
      if (l.zebra || !l.name || d >= best) continue;
      [best, name] = [d, l.name];
    }
    return name;
  }

  onStreet(p: P2, wide: number): boolean {
    return this.near(p).some(
      (l) => !l.zebra && l.half >= wide && segmentDistance(p, l.a, l.b) < l.half + 4,
    );
  }

  private near(p: P2): readonly Lane[] {
    return this.cells.get(`${Math.floor(p.x / CELL)}_${Math.floor(p.z / CELL)}`) ?? [];
  }

  // 'median'은 같은 길의 두 찻길 사이나 넓은 왕복 길의 중심선, 'side'는 찻길 밖, null은 설 수 없는 곳
  standAt(p: P2, name: string, r: number): Stand | null {
    const own: { x: number; z: number; free: number }[] = [];
    let centre = false;
    let corner = Infinity; // 다른 길과 횡단보도까지
    for (const l of this.near(p)) {
      const d = segmentDistance(p, l.a, l.b);
      if (l.zebra || l.name !== name || !name) {
        corner = Math.min(corner, d - l.half - r);
        continue;
      }
      if (!l.oneway && l.half >= MEDIAN_HALF && d < 0.6) {
        centre = true;
        continue;
      }
      const len = Math.hypot(l.b.x - l.a.x, l.b.z - l.a.z) || 1;
      const s = ((p.x - l.a.x) * (l.b.z - l.a.z) - (p.z - l.a.z) * (l.b.x - l.a.x)) / len;
      const n = [(l.b.z - l.a.z) / len, -(l.b.x - l.a.x) / len] as const;
      own.push({ x: n[0] * Math.sign(s), z: n[1] * Math.sign(s), free: d - l.half - r });
    }
    if (corner < 0.2) return null;
    const tight = Math.min(Infinity, ...own.map((o) => o.free));
    if (centre) return corner > CORNER && tight > -0.6 ? 'median' : null;
    const between = own.some((o) => own.some((q) => o.x * q.x + o.z * q.z < -0.8));
    // 두 찻길이 맞붙은 길은 중앙선을 조금 물고 선다
    if (between && tight > -1.5 && corner > CORNER) return 'median';
    if (tight <= 0.2) return null;
    return Math.min(tight, corner) < KERB ? 'kerb' : 'side';
  }
}

const isSide = (s: Stand | null): boolean => s === 'side' || s === 'kerb';

export interface Obstacles {
  rects: readonly Rect[];
  rings: readonly { ring: P2[]; x: number; z: number }[]; // 서 있는 건물
}

const blocked = (r: Rect, o: Obstacles): boolean =>
  o.rects.some((q) => Math.abs(q.x - r.x) < 700 && rectsOverlap(q, r)) ||
  o.rings.some(
    (h) => Math.abs(h.x - r.x) < 90 && Math.abs(h.z - r.z) < 90 && ringHitsRect(h.ring, r),
  );

const round = (v: number): number => Math.round(v * 10) / 10;

// [튜브의 점 번호(소수), x, z, …]
export function planPosts(tube: PlanTube, roads: RoadField, o: Obstacles): number[] {
  const { pts } = tube;
  const end = pts.length / 3 - 1;
  const out: number[] = [];
  let last = 0;
  for (let i = 0; i <= end; i += SPAN) {
    let best: { cost: number; e: number; at: number[] } | null = null;
    for (let shift = -SHIFT; shift <= SHIFT; shift += 4) {
      const t = Math.max(0, Math.min(end, i + shift / 24));
      const k = Math.min(end - 1, Math.floor(t));
      const [x = 0, , z = 0, nx = 0, , nz = 0] = pts.slice(k * 3, k * 3 + 6);
      const len = Math.hypot(nx - x, nz - z) || 1;
      const [cx, cz] = [x + (nx - x) * (t - k), z + (nz - z) * (t - k)];
      const name = roads.nameAt({ x: cx, z: cz });
      for (let e = -REACH; e <= REACH; e += 0.5) {
        const p = { x: cx - ((nz - z) / len) * e, z: cz + ((nx - x) / len) * e };
        const cost =
          Math.abs(e) * 0.3 + Math.abs(shift) * 0.15 + (out.length ? Math.abs(e - last) * 0.15 : 0);
        if (best && cost - 6 >= best.cost) continue;
        if (OPEN_VIEWS.some((v) => Math.hypot(v.x - p.x, v.z - p.z) < v.r)) continue;
        const stand = roads.standAt(p, name, POST);
        if (!stand) continue;
        const total = cost + { median: -6, side: 0, kerb: 5 }[stand];
        if (best && total >= best.cost) continue;
        if (blocked({ ...p, w: 2.4, d: 2.4, rot: 0 }, o)) continue;
        best = { cost: total, e, at: [Math.round(t * 100) / 100, round(p.x), round(p.z)] };
      }
    }
    if (!best) continue;
    out.push(...best.at);
    last = best.e;
  }
  return out;
}

export const SPINE_STEP = 44; // m, 척추 한 마디의 길이
export const spineModules = (w: number): number => Math.max(6, Math.round(w / SPINE_STEP));

// 척추를 받치는 다리와 그 사이의 낮은 상가. 가운데는 비워 길과 사람이 지나간다
export function planSpineFeet(a: Rect, roads: RoadField): Rect[] {
  const n = spineModules(a.w);
  const step = a.w / n;
  const out: Rect[] = [];
  const clear = (r: Rect): boolean => {
    const parts = Math.max(1, Math.round(r.w / 4));
    return Array.from({ length: parts + 1 }, (_, i) => (i / parts - 0.5) * r.w).every((u) =>
      [-0.5, 0, 0.5].every((v) => isSide(roads.standAt(toWorld(r, u, v * r.d), '', 0.3))),
    );
  };
  for (const side of [-1, 1]) {
    for (let i = 0; i <= n; i++) {
      for (const shift of [0, 3, -3, 6, -6]) {
        const u = Math.max(-a.w / 2 + 3, Math.min(a.w / 2 - 3, i * step - a.w / 2 + shift));
        const leg = { ...toWorld(a, u, side * (a.d / 2 - 5)), w: 4, d: 6, rot: a.rot };
        if (!clear(leg)) continue;
        out.push(leg);
        break;
      }
      if (i === n) continue;
      const u = (i + 0.5) * step - a.w / 2;
      const shop = { ...toWorld(a, u, side * (a.d / 2 - 7)), w: step * 0.58, d: 10, rot: a.rot };
      if (clear(shop)) out.push(shop);
    }
  }
  return out;
}

export const LIFT_SIZE = 5; // m

// 역에서 땅으로 내려가는 승강기. 양쪽에 하나씩, 자리가 없는 쪽은 비운다
export function planLifts(s: PlanStation, roads: RoadField, o: Obstacles): [number, number][] {
  const out: [number, number][] = [];
  for (const side of [-1, 1]) {
    let best: { cost: number; at: [number, number] } | null = null;
    for (let u = -48; u <= 48; u += 4)
      for (let v = 17; v <= 32; v += 1) {
        const cost = v + Math.abs(Math.abs(u) - 40) * 0.1;
        if (best && cost >= best.cost) continue;
        const r = { ...toWorld(s, u, v * side), w: LIFT_SIZE, d: LIFT_SIZE, rot: s.rot };
        const clear = [r, ...corners(r)].every((p) => isSide(roads.standAt(p, '', 0.3)));
        if (clear && !blocked(r, o)) best = { cost, at: [u, v * side] };
      }
    if (best) out.push(best.at);
  }
  return out;
}

// 사람과 로봇이 비켜 갈 기둥
export function pillarsOf(plan: Pick<Plan, 'tubes' | 'stations'>): Pillar[] {
  const out: Pillar[] = [];
  for (const { posts } of plan.tubes)
    for (let i = 0; i + 2 < posts.length; i += 3)
      out.push({ x: posts[i + 1] as number, z: posts[i + 2] as number, r: 1.4, kind: 'tube' });
  for (const s of plan.stations)
    for (const [u, v] of s.lifts)
      out.push({ ...toWorld(s, u, v), r: LIFT_SIZE * 0.75, kind: 'lift' });
  return out;
}
