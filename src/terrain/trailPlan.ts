import { buildingContaining, terrainHeight } from '../city/layout';
import type { Layout, Vec2 } from '../city/types';
import { createRng } from '../core/random';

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
const TURN = Math.PI / 4;
const CONE = 1.1; // rad, 첫 방향에서 벗어나는 한도. 양쪽 길이 서로 넘지 않는다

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
    const r = createRng(points.length * 131 + Math.round(m.height)).next();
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

const TRAIL_NEAR = 20; // m, 가장 큰 나무 무리 반경보다 넓다

// 산길, 정자, 송전탑까지의 거리(m), TRAIL_NEAR 밖은 Infinity. 숲이 이 둘레를 비운다
export function trailDistance(w: TrailWorks): (x: number, z: number) => number {
  const spots = [
    ...w.trails.flatMap((t) => t.points.map((p) => ({ ...p, r: 1.2 }))),
    ...w.trails.flatMap((t) =>
      t.points.slice(1).map((p, i) => {
        const q = t.points[i] ?? p;
        return { x: (p.x + q.x) / 2, z: (p.z + q.z) / 2, r: 1.2 };
      }),
    ),
    ...w.pavilions.map((p) => ({ x: p.x, z: p.z, r: 5 })),
    ...w.pylons.map((p) => ({ x: p.x, z: p.z, r: 4 })),
  ];
  const n = spots.length;
  const at = new Float64Array(n * 3);
  spots.forEach((p, i) => at.set([p.x, p.z, p.r], i * 3));
  return (x, z) => {
    let best = Infinity;
    for (let k = 0; k < n * 3; k += 3) {
      const dx = (at[k] ?? 0) - x;
      if (dx > TRAIL_NEAR || dx < -TRAIL_NEAR) continue;
      const dz = (at[k + 1] ?? 0) - z;
      if (dz > TRAIL_NEAR || dz < -TRAIL_NEAR) continue;
      best = Math.min(best, Math.sqrt(dx * dx + dz * dz) - (at[k + 2] ?? 0));
    }
    return best;
  };
}
