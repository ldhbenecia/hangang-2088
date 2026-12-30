import type { Rng } from '../../core/random';
import { inRing, type P2, type Street } from './blocks';

export interface Rect {
  x: number;
  z: number;
  w: number; // m, 로컬 u
  d: number; // 로컬 v
  rot: number; // three의 rotation.y
}

export function toWorld(r: Pick<Rect, 'x' | 'z' | 'rot'>, u: number, v: number): P2 {
  const c = Math.cos(r.rot);
  const s = Math.sin(r.rot);
  return { x: r.x + c * u + s * v, z: r.z - s * u + c * v };
}

export function toLocal(r: Pick<Rect, 'x' | 'z' | 'rot'>, x: number, z: number): [number, number] {
  const c = Math.cos(r.rot);
  const s = Math.sin(r.rot);
  return [c * (x - r.x) - s * (z - r.z), s * (x - r.x) + c * (z - r.z)];
}

export const corners = (r: Rect, pad = 0): P2[] => {
  const u = r.w / 2 + pad;
  const v = r.d / 2 + pad;
  return [toWorld(r, -u, v), toWorld(r, u, v), toWorld(r, u, -v), toWorld(r, -u, -v)];
};

export function rectsOverlap(a: Rect, b: Rect, gap = 0): boolean {
  const separated = (p: Rect, q: Rect): boolean => {
    const local = corners(q, gap).map((c) => toLocal(p, c.x, c.z));
    const us = local.map((c) => c[0]);
    const vs = local.map((c) => c[1]);
    return (
      Math.min(...us) > p.w / 2 ||
      Math.max(...us) < -p.w / 2 ||
      Math.min(...vs) > p.d / 2 ||
      Math.max(...vs) < -p.d / 2
    );
  };
  return !separated(a, b) && !separated(b, a);
}

export function ringHitsRect(ring: readonly P2[], r: Rect): boolean {
  const inside = (p: P2): boolean => {
    const [u, v] = toLocal(r, p.x, p.z);
    return Math.abs(u) < r.w / 2 && Math.abs(v) < r.d / 2;
  };
  if (inRing(ring, r.x, r.z) || corners(r).some((c) => inRing(ring, c.x, c.z))) return true;
  return ring.some((a, i) => {
    const b = ring[(i + 1) % ring.length] as P2;
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 4));
    for (let k = 0; k < n; k++)
      if (inside({ x: a.x + ((b.x - a.x) * k) / n, z: a.z + ((b.z - a.z) * k) / n })) return true;
    return false;
  });
}

function rectInRing(r: Rect, ring: readonly P2[]): boolean {
  const c = corners(r);
  return c.every((a, i) => {
    const b = c[(i + 1) % 4] as P2;
    return [0, 0.25, 0.5, 0.75].every((t) =>
      inRing(ring, a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t),
    );
  });
}

export interface Obstacle {
  ring: P2[];
  firm: boolean; // 헐 수 없는 건물
  area: number;
}

// 블록 안에서 타워가 설 자리를 고른다. 넓은 길에 붙이고, 헐 수 없는 건물을 피한다
export function siteTowers(
  ring: readonly P2[],
  widths: readonly number[], // 변마다 길의 폭
  count: number,
  taken: readonly Rect[],
  obstacles: readonly Obstacle[],
  rng: Rng,
): Rect[] {
  const edges = ring
    .map((a, i) => {
      const b = ring[(i + 1) % ring.length] as P2;
      return { a, b, len: Math.hypot(b.x - a.x, b.z - a.z), width: widths[i] ?? 0 };
    })
    .filter((e) => e.len > 18)
    .sort((p, q) => q.width * Math.min(q.len, 80) - p.width * Math.min(p.len, 80))
    .slice(0, 6);
  const firm = obstacles.filter((o) => o.firm);
  const out: Rect[] = [];
  for (let n = 0; n < count; n++) {
    const want = n === 0 ? 1 : 0.74;
    const w0 = rng.range(58, 104) * want;
    const d0 = rng.range(46, 72) * want;
    const found: { r: Rect; score: number }[] = [];
    for (const shrink of [1, 0.82, 0.66, 0.52, 0.4]) {
      for (const [k, e] of edges.entries()) {
        const w = Math.max(24, w0 * shrink);
        const d = Math.max(21, d0 * shrink);
        const [ux, uz] = [(e.b.x - e.a.x) / e.len, (e.b.z - e.a.z) / e.len];
        const rot = Math.atan2(-uz, ux);
        for (let s = w / 2; s <= e.len - w / 2 + 0.1; s += 8) {
          for (const back of [1, 9, 20]) {
            const v = back + d / 2;
            const r = {
              x: e.a.x + ux * s + uz * v,
              z: e.a.z + uz * s - ux * v,
              w,
              d,
              rot,
            };
            if (!rectInRing(r, ring)) continue;
            if ([...taken, ...out].some((t) => rectsOverlap(t, r, 9))) continue;
            if (firm.some((o) => ringHitsRect(o.ring, r))) continue;
            const got = -k * 1.5 - back * 0.08 + rng.next() * 3;
            found.push({ r, score: got });
          }
        }
      }
      if (found.length > 0) break;
    }
    const [first, ...rest] = found;
    if (!first) break;
    out.push(rest.reduce((p, q) => (q.score > p.score ? q : p), first).r);
  }
  return out;
}

export function streetsNear(streets: readonly Street[], x: number, z: number, reach: number) {
  const out: { a: P2; b: P2; half: number; kind: number; name: string; d: number }[] = [];
  for (const s of streets) {
    for (let i = 1; i < s.pts.length; i++) {
      const a = s.pts[i - 1] as P2;
      const b = s.pts[i] as P2;
      const d = segmentDistance({ x, z }, a, b);
      if (d <= reach) out.push({ a, b, half: s.half, kind: s.kind, name: s.name, d });
    }
  }
  return out;
}

export function segmentDistance(p: P2, a: P2, b: P2): number {
  const [dx, dz] = [b.x - a.x, b.z - a.z];
  const t = ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz || 1);
  const k = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - a.x - dx * k, p.z - a.z - dz * k);
}

// 아크의 발을 길과 헐 수 없는 건물에서 비켜 놓는다. 자리가 없으면 null
export function nudgeFoot(
  r: Rect,
  streets: readonly Street[],
  obstacles: readonly Obstacle[],
  reach: number,
): Rect | null {
  const size = Math.hypot(r.w, r.d) / 2;
  const near = streetsNear(streets, r.x, r.z, reach + size + 20);
  const firm = obstacles.filter((o) => o.firm);
  const clear = (q: Rect): boolean =>
    near.every((s) => {
      const len = Math.hypot(s.b.x - s.a.x, s.b.z - s.a.z);
      const n = Math.max(1, Math.ceil(len / 4));
      for (let k = 0; k <= n; k++) {
        const [u, v] = toLocal(
          q,
          s.a.x + ((s.b.x - s.a.x) * k) / n,
          s.a.z + ((s.b.z - s.a.z) * k) / n,
        );
        if (Math.abs(u) < q.w / 2 + s.half + 1 && Math.abs(v) < q.d / 2 + s.half + 1) return false;
      }
      return true;
    }) && !firm.some((o) => ringHitsRect(o.ring, q));
  for (let dist = 0; dist <= reach; dist += 6) {
    const turns = dist === 0 ? 1 : 16;
    for (let k = 0; k < turns; k++) {
      const a = (k / turns) * Math.PI * 2;
      const q = { ...r, x: r.x + Math.cos(a) * dist, z: r.z + Math.sin(a) * dist };
      if (clear(q)) return q;
    }
  }
  return null;
}
