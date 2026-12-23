import { buildingContaining, terrainHeight } from '../city/layout';
import type { Layout, Vec2 } from '../city/types';
import { groundMeshHeight } from '../terrain/groundMesh';
import type { GeoBuilder, V3 } from './builder';
import { PROP } from './colors';
import { seeded01 } from './params';
import { face, frame } from './seoul';
import { glow, plain } from './shapes';
import { NEON } from '../core/palette';

// 산 능선의 흙길, 정자, 송전탑. 능선은 봉우리에서 지형 높이를 따라 내려가며 찾는다
export interface Trail {
  id: string;
  points: Vec2[];
}

export interface TrailWorks {
  trails: Trail[];
  pavilions: (Vec2 & { rotY: number; sides: 4 | 6 })[];
  pylons: (Vec2 & { rotY: number; mountain: string })[];
}

const STEP = 12; // m
const MAX_STEPS = 44;
const FOOT = 0.2; // 봉우리 높이에 대한 비율, 여기까지 내려오면 끝난다
const WIDTH = 2.4; // m, 실제보다 넓어야 원경에서 선으로 읽힌다
const TURN = Math.PI / 4;
const CONE = 1.1; // rad, 첫 방향에서 벗어나는 한도. 양쪽 길이 서로 넘지 않는다
const PYLON_H = 30;

export const TRAIL_LIFT = 2.9; // m, 숲 지면은 수관만큼(최대 2.5 m) 올라와 있다

const deckY = (x: number, z: number): number => groundMeshHeight(x, z) + TRAIL_LIFT;

function follow(
  L: Layout,
  from: Vec2,
  heading: number,
  stop: number,
  taken: readonly Vec2[],
): Vec2[] {
  const out: Vec2[] = [];
  let p = from;
  let h = heading;
  for (let i = 0; i < MAX_STEPS; i++) {
    let best = -Infinity;
    let turn = h;
    for (let k = -6; k <= 6; k++) {
      const a = h + (TURN * k) / 6;
      if (Math.abs(Math.atan2(Math.sin(a - heading), Math.cos(a - heading))) > CONE) continue;
      const away = Math.hypot(p.x + Math.cos(a) * STEP - from.x, p.z + Math.sin(a) * STEP - from.z);
      if (away < Math.hypot(p.x - from.x, p.z - from.z) + STEP * 0.75) continue; // 없으면 꼭대기를 맴돈다
      const y =
        terrainHeight(p.x + Math.cos(a) * STEP * 2, p.z + Math.sin(a) * STEP * 2) -
        Math.abs(k) * 0.05;
      if (y > best) {
        best = y;
        turn = a;
      }
    }
    if (best === -Infinity) break;
    h = turn;
    const q = { x: p.x + Math.cos(h) * STEP, z: p.z + Math.sin(h) * STEP };
    const y = terrainHeight(q.x, q.z);
    if (y < stop || buildingContaining(L, q.x, y + 2, q.z) !== null) break;
    out.push(q);
    if (taken.some((t) => Math.hypot(t.x - q.x, t.z - q.z) < STEP)) break; // 옆 산의 길과 만났다
    p = q;
  }
  return out;
}

// 봉우리 둘레에서 가장 높이 이어지는 방향과, 그 반대쪽에서 가장 높은 방향
function headings(c: Vec2): [number, number] {
  const ys = Array.from({ length: 24 }, (_, i) => {
    const a = (i / 24) * Math.PI * 2;
    return terrainHeight(c.x + Math.cos(a) * 60, c.z + Math.sin(a) * 60);
  });
  const top = ys.indexOf(Math.max(...ys));
  let back = (top + 12) % 24;
  for (let d = -3; d <= 3; d++) {
    const i = (top + 12 + d + 24) % 24;
    if ((ys[i] ?? 0) > (ys[back] ?? 0)) back = i;
  }
  return [(top / 24) * Math.PI * 2, (back / 24) * Math.PI * 2];
}

export function planTrails(L: Layout): TrailWorks {
  const out: TrailWorks = { trails: [], pavilions: [], pylons: [] };
  const mast = L.landmarks.find((m) => m.id === 'namsan-mast');
  for (const m of L.mountains) {
    if (m.height < 60) continue;
    const [a, b] = headings(m.peak);
    const stop = Math.max(8, m.height * FOOT);
    const taken = out.trails.flatMap((t) => t.points);
    const up = follow(L, m.peak, a, stop, taken).reverse();
    const down = follow(L, m.peak, b, stop, taken);
    let points = [...up, m.peak, ...down];
    if (mast && m.id === 'namsan') {
      const keep = up.filter((p) => Math.hypot(p.x - mast.x, p.z - mast.z) > 45); // 송신탑 광장
      points =
        keep.length > down.length
          ? keep
          : down.filter((p) => Math.hypot(p.x - mast.x, p.z - mast.z) > 45);
    }
    if (points.length < 4) continue;
    out.trails.push({ id: m.id, points });
    const r = seeded01(points.length * 131 + m.height);
    const at = (f: number, off: number): (Vec2 & { rotY: number }) | null => {
      const i = Math.min(points.length - 2, Math.max(1, Math.round(f * (points.length - 1))));
      const p = points[i - 1] as Vec2;
      const q = points[i + 1] as Vec2;
      const len = Math.hypot(q.x - p.x, q.z - p.z) || 1;
      const x = (points[i] as Vec2).x - ((q.z - p.z) / len) * off;
      const z = (points[i] as Vec2).z + ((q.x - p.x) / len) * off;
      return buildingContaining(L, x, terrainHeight(x, z) + 3, z) === null
        ? { x, z, rotY: Math.atan2(-(q.z - p.z), q.x - p.x) }
        : null;
    };
    const rest = at(0.25 + 0.15 * r, 7);
    if (rest) out.pavilions.push({ ...rest, sides: r < 0.5 ? 6 : 4 });
    if (m.id === 'namsan') continue;
    for (const f of [0.12, 0.5, 0.88]) {
      const t = at(f, 34);
      if (t) out.pylons.push({ ...t, mountain: m.id });
    }
  }
  return out;
}

export function emitTrail(g: GeoBuilder, t: Trail): void {
  const dirt = plain(PROP.trailDirt, 0.95);
  const edge = t.points.map((p, i) => {
    const a = t.points[Math.max(0, i - 1)] as Vec2;
    const b = t.points[Math.min(t.points.length - 1, i + 1)] as Vec2;
    const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const nx = (-(b.z - a.z) / len) * (WIDTH / 2);
    const nz = ((b.x - a.x) / len) * (WIDTH / 2);
    const y = Math.max(deckY(p.x, p.z), deckY(p.x + nx, p.z + nz), deckY(p.x - nx, p.z - nz));
    return { l: { x: p.x - nx, y, z: p.z - nz }, r: { x: p.x + nx, y, z: p.z + nz } };
  });
  for (let i = 0; i + 1 < edge.length; i++) {
    const a = edge[i];
    const b = edge[i + 1];
    if (a && b) g.fan([a.l, a.r, b.r, b.l], dirt);
  }
}

export function emitPavilion(g: GeoBuilder, p: TrailWorks['pavilions'][number]): void {
  const y = deckY(p.x, p.z);
  const P = frame(p.x, p.z, p.rotY);
  const wood = plain(PROP.pavilionWood, 0.8);
  const tile = plain(PROP.pavilionTile, 0.7);
  const ring = (r: number, h: number): V3[] =>
    Array.from({ length: p.sides }, (_, i) => {
      const a = ((i + 0.5) / p.sides) * Math.PI * 2;
      return P(Math.cos(a) * r, y + h, Math.sin(a) * r);
    });
  g.box(p.x, y - 3, p.z, 5.6, 3.4, 5.6, p.rotY, plain(PROP.pavilionStone, 0.9));
  for (const c of ring(2.6, 0.4)) g.box(c[0], y + 0.4, c[2], 0.3, 2.9, 0.3, p.rotY, wood);
  const eave = ring(4.2, 3.2);
  const neck = ring(1.2, 4.6);
  const top = P(0, y + 5.6, 0);
  const inside = P(0, y + 1, 0);
  for (let i = 0; i < p.sides; i++) {
    const j = (i + 1) % p.sides;
    const [a, b, c, d] = [eave[i], eave[j], neck[j], neck[i]] as [V3, V3, V3, V3];
    face(g, [a, b, c, d], tile, inside); // 처마 쪽은 눕고 위는 서서 휜 지붕처럼 보인다
    face(g, [d, c, top], tile, inside);
  }
}

export function emitPylon(g: GeoBuilder, p: TrailWorks['pylons'][number]): void {
  const y = groundMeshHeight(p.x, p.z);
  const P = frame(p.x, p.z, p.rotY);
  const steel = plain(PROP.pylonSteel, 0.5);
  const side = P(1, 0, 0);
  const s: V3 = [side[0] - p.x, 0, side[2] - p.z];
  for (const [u, v] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ] as const)
    g.beam(P(u * 3, y - 1, v * 3), P(u * 0.5, y + PYLON_H, v * 0.5), 0.35, 0.35, s, steel);
  const arm = PYLON_H * 0.68;
  g.beam(P(0, y + arm, -7), P(0, y + arm, 7), 0.5, 0.4, [0, 1, 0], steel);
  g.box(p.x, y + PYLON_H, p.z, 0.6, 0.6, 0.6, 0, glow(NEON.neonRed.hex, 2));
}

// 멀리서는 안 보이는 위쪽 가로대와 몸통 띠. 가까이서만 붙인다
export function emitPylonNear(g: GeoBuilder, p: TrailWorks['pylons'][number]): void {
  const y = groundMeshHeight(p.x, p.z);
  const P = frame(p.x, p.z, p.rotY);
  const steel = plain(PROP.pylonSteel, 0.5);
  for (const [h, w] of [
    [PYLON_H * 0.82, 5.6],
    [PYLON_H * 0.95, 4.2],
  ] as const)
    g.beam(P(0, y + h, -w), P(0, y + h, w), 0.5, 0.4, [0, 1, 0], steel);
  for (const k of [0.2, 0.42, 0.62]) {
    const r = 3 - 2.5 * k;
    const h = y + PYLON_H * k;
    const c = [P(-r, h, -r), P(r, h, -r), P(r, h, r), P(-r, h, r)] as const;
    c.forEach((a, i) => {
      g.beam(a, c[(i + 1) % 4] as V3, 0.16, 0.16, [0, 1, 0], steel);
    });
  }
}

// 이웃한 두 탑의 가로대 끝을 잇는다. 처짐은 가운데 한 번 꺾어 낸다
export function emitWires(
  g: GeoBuilder,
  a: TrailWorks['pylons'][number],
  b: TrailWorks['pylons'][number],
): void {
  const wire = plain(PROP.pole, 0.5);
  for (const v of [-6.6, 6.6]) {
    const p = frame(a.x, a.z, a.rotY)(0, groundMeshHeight(a.x, a.z) + PYLON_H * 0.68, v);
    const q = frame(b.x, b.z, b.rotY)(0, groundMeshHeight(b.x, b.z) + PYLON_H * 0.68, v);
    const mx = (p[0] + q[0]) / 2;
    const mz = (p[2] + q[2]) / 2;
    const mid: V3 = [mx, Math.max((p[1] + q[1]) / 2 - 5, groundMeshHeight(mx, mz) + 8), mz];
    g.beam(p, mid, 0.18, 0.18, [0, 1, 0], wire);
    g.beam(mid, q, 0.18, 0.18, [0, 1, 0], wire);
  }
}
