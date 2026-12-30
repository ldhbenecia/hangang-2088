import { AreaKind, TILE_SIZE, UNIT, type WorldTile } from '../format';
import { inRing, type P2 } from './blocks';
import type { PlanPier } from './plan';
import { PIER_SITES } from './places';
import { project } from '../format/projection';
import type { Rect } from './siting';

const RIVER = '한강';
const STEP = 30; // m
export const FRONT = 480; // m, 물가에서. 강변의 큰길과 둔치를 건넌 첫 줄까지 닿는다
const DEEP = 330; // m, 타워가 물에서 물러설 수 있는 거리
const GAP = 185; // m, 강변 타워 사이. 뒤의 남산과 도심이 보여야 한다
export const RIVER_TOWER = { low: 150, high: 340 }; // m

export interface Shore {
  points: P2[];
  dirs: number[]; // points마다 물가가 뻗은 rot
  rings: P2[][];
}

export function shoreOf(tiles: readonly WorldTile[]): Shore {
  const out: Shore = { points: [], dirs: [], rings: [] };
  for (const t of tiles) {
    const [ox, oz] = [t.tx * TILE_SIZE, t.tz * TILE_SIZE];
    for (let i = 0; i < t.areas.count; i++) {
      if (t.areas.kind[i] !== AreaKind.river) continue;
      if (t.strings[t.areas.name[i] as number] !== RIVER) continue;
      const first = t.areas.rings[i] as number;
      for (let r = first; r < (t.areas.rings[i + 1] as number); r++) {
        const ring: P2[] = [];
        const V = t.areaRings.vertices;
        for (let v = V[r] as number; v < (V[r + 1] as number); v++)
          ring.push({
            x: (t.areaVertices.x[v] as number) * UNIT,
            z: (t.areaVertices.z[v] as number) * UNIT,
          });
        ring.forEach((a, k) => {
          const b = ring[(k + 1) % ring.length] as P2;
          // 타일 테두리에서 잘린 변은 물가가 아니다
          const cut = (['x', 'z'] as const).some(
            (q) => a[q] === b[q] && (a[q] <= 0 || a[q] >= TILE_SIZE),
          );
          if (cut) return;
          const len = Math.hypot(b.x - a.x, b.z - a.z);
          const n = Math.max(1, Math.ceil(len / STEP));
          for (let j = 0; j < n; j++) {
            out.points.push({
              x: ox + a.x + ((b.x - a.x) * j) / n,
              z: oz + a.z + ((b.z - a.z) * j) / n,
            });
            out.dirs.push(Math.atan2(-(b.z - a.z), b.x - a.x));
          }
        });
        if (r === first) out.rings.push(ring.map((p) => ({ x: ox + p.x, z: oz + p.z })));
      }
    }
  }
  return out;
}

export function shoreAt(shore: Shore, p: P2): { d: number; at: P2; rot: number } {
  let best = { d: Infinity, at: p, rot: 0 };
  shore.points.forEach((q, i) => {
    const d = Math.hypot(q.x - p.x, q.z - p.z);
    if (d < best.d) best = { d, at: q, rot: shore.dirs[i] as number };
  });
  return best;
}

// 물가와의 사이에 다른 땅이 없는 첫 줄의 블록인지. at은 그 자리에 선 블록의 번호들이다
export function isFront(
  shore: Shore,
  ring: readonly P2[],
  id: number,
  at: (x: number, z: number) => readonly number[],
): boolean {
  // 모서리에서 재면 옆길 틈으로 물이 보이는 둘째 줄도 첫 줄이 된다
  const mids = ring.map((a, i) => {
    const b = ring[(i + 1) % ring.length] as P2;
    return { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
  });
  const views = mids.map((p) => ({ p, s: shoreAt(shore, p) }));
  if (Math.min(...views.map((v) => v.s.d)) > FRONT) return false;
  const open = views.filter(({ p, s }) => {
    const n = Math.ceil(s.d / 10);
    for (let k = 1; k < n; k++) {
      const x = p.x + ((s.at.x - p.x) * k) / n;
      const z = p.z + ((s.at.z - p.z) * k) / n;
      if (at(x, z).some((j) => j !== id)) return false;
    }
    return true;
  });
  return open.length > views.length / 2;
}

// 강에 가까운 자리부터 고르고 이미 선 강변 타워에서 GAP만큼 띄운다
export function thin(sites: readonly Rect[], shore: Shore, placed: readonly P2[]): Rect[] {
  const out: Rect[] = [];
  const order = sites.map((r) => ({ r, d: shoreAt(shore, r).d })).filter((q) => q.d < FRONT + DEEP);
  order.sort((p, q) => p.d - q.d);
  for (const { r, d } of order) {
    if (out.length > 0 && d > DEEP) break;
    const far = [...placed, ...out].every((q) => Math.hypot(q.x - r.x, q.z - r.z) > GAP);
    if (far) out.push(r);
  }
  return out;
}

export function planPiers(shore: Shore, ground: (x: number, z: number) => number): PlanPier[] {
  return PIER_SITES.flatMap(({ name, at, w, d }) => {
    const p = project(...at);
    if (!shore.rings.some((r) => inRing(r, p.x, p.z))) return [];
    const near = shoreAt(shore, p);
    if (near.d < Math.hypot(w, d) / 2) return [];
    return [{ name, ...p, w, d, rot: near.rot, y: ground(p.x, p.z) }];
  });
}
