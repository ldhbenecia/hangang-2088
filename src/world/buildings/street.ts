import { edgeNormal, inShape, type P2, type Shape } from './outline';
import type { RoadInput } from './types';

const CELL = 32; // m
const REACH = 14; // m, 벽에서 차도 가장자리까지. 이보다 멀면 길에 면한 벽이 아니다
const MIN_FRONT = 2; // m
const TIGHT = 1.8; // m

const key = (i: number, j: number): number => (i + 4096) * 8192 + (j + 4096);

class Grid<T> {
  private readonly cells = new Map<number, T[]>();
  add(x0: number, z0: number, x1: number, z1: number, v: T): void {
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++)
      for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++) {
        const list = this.cells.get(key(i, j));
        if (list) list.push(v);
        else this.cells.set(key(i, j), [v]);
      }
  }
  at(x: number, z: number): readonly T[] {
    return this.cells.get(key(Math.floor(x / CELL), Math.floor(z / CELL))) ?? [];
  }
}

interface Segment {
  a: P2;
  b: P2;
  half: number;
  rank: number;
}

export class RoadIndex {
  private readonly grid = new Grid<Segment>();
  constructor(roads: readonly RoadInput[]) {
    for (const r of roads)
      for (let i = 0; i + 3 < r.pts.length; i += 2) {
        const a = { x: r.pts[i] as number, z: r.pts[i + 1] as number };
        const b = { x: r.pts[i + 2] as number, z: r.pts[i + 3] as number };
        const pad = r.halfWidth + REACH;
        this.grid.add(
          Math.min(a.x, b.x) - pad,
          Math.min(a.z, b.z) - pad,
          Math.max(a.x, b.x) + pad,
          Math.max(a.z, b.z) + pad,
          { a, b, half: r.halfWidth, rank: r.rank },
        );
      }
  }

  // 벽 위의 점에서 법선 쪽 60° 안에 있는 가장 가까운 길
  facing(x: number, z: number, n: P2): { gap: number; rank: number; at: P2 } | null {
    let best: { gap: number; rank: number; at: P2 } | null = null;
    for (const s of this.grid.at(x, z)) {
      const dx = s.b.x - s.a.x;
      const dz = s.b.z - s.a.z;
      const t = ((x - s.a.x) * dx + (z - s.a.z) * dz) / (dx * dx + dz * dz || 1);
      const k = Math.min(1, Math.max(0, t));
      const at = { x: s.a.x + dx * k, z: s.a.z + dz * k };
      const d = Math.hypot(at.x - x, at.z - z);
      const gap = Math.max(0, d - s.half);
      if (gap > REACH || (best && gap >= best.gap)) continue;
      if ((at.x - x) * n.x + (at.z - z) * n.z < d * 0.5) continue;
      best = { gap, rank: s.rank, at };
    }
    return best;
  }
}

export interface Neighbour {
  shape: Shape;
  top: number;
}

export class NeighbourIndex {
  private readonly grid = new Grid<Neighbour>();
  constructor(all: readonly Neighbour[]) {
    for (const n of all) {
      const xs = n.shape.outer.map((p) => p.x);
      const zs = n.shape.outer.map((p) => p.z);
      this.grid.add(Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs), n);
    }
  }
  topAt(x: number, z: number, self: Neighbour): number {
    let top = -Infinity;
    for (const n of this.grid.at(x, z))
      if (n !== self && n.top > top && inShape(n.shape, x, z)) top = n.top;
    return top;
  }
}

export interface Edge {
  a: P2;
  b: P2;
  n: P2;
  len: number;
  rank: number; // 길에 면하지 않으면 -1
  score: number;
  partyTop: number; // 맞붙은 이웃의 꼭대기. 없으면 -Infinity
  tight: boolean; // 이웃과의 틈이 좁아 벽이 보이지 않는다
}

// 옆 건물과 맞붙은 벽에는 창과 가게를 내지 않는다
export function readEdges(
  ring: readonly P2[],
  roads: RoadIndex,
  others: NeighbourIndex,
  self: Neighbour,
): Edge[] {
  return ring.map((a, i): Edge => {
    const b = ring[(i + 1) % ring.length] as P2;
    const n = edgeNormal(a, b);
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const at = (t: number, out: number): P2 => ({
      x: a.x + (b.x - a.x) * t + n.x * out,
      z: a.z + (b.z - a.z) * t + n.z * out,
    });
    const party = Math.min(
      ...[0.2, 0.5, 0.8].map((t) => {
        const p = at(t, 0.5);
        return others.topAt(p.x, p.z, self);
      }),
    );
    const out: Edge = { a, b, n, len, rank: -1, score: 0, partyTop: party, tight: false };
    if (party > -Infinity) return out;
    out.tight = [0.2, 0.5, 0.8].every((t) => {
      const p = at(t, TIGHT);
      return others.topAt(p.x, p.z, self) >= self.top - 3;
    });
    if (len < MIN_FRONT) return out;
    let hits = 0;
    let gap = 0;
    for (const t of [0.2, 0.5, 0.8]) {
      const p = at(t, 0);
      const road = roads.facing(p.x, p.z, n);
      if (!road) continue;
      const mid = at(t, Math.min(1.5, road.gap / 2 + 0.3));
      const far = { x: (p.x + road.at.x) / 2, z: (p.z + road.at.z) / 2 };
      if (others.topAt(mid.x, mid.z, self) > -Infinity) continue;
      if (road.gap > 3 && others.topAt(far.x, far.z, self) > -Infinity) continue;
      hits++;
      gap += road.gap;
      out.rank = Math.max(out.rank, road.rank);
    }
    if (hits < 2) {
      out.rank = -1;
      return out;
    }
    out.score = (1 + out.rank) * Math.min(len, 24) * (1 - gap / hits / (REACH * 1.5));
    return out;
  });
}

export function mainFront(edges: readonly Edge[]): number {
  let best = -1;
  edges.forEach((e, i) => {
    if (e.score > 0 && (best < 0 || e.score > (edges[best] as Edge).score)) best = i;
  });
  if (best >= 0) return best;
  edges.forEach((e, i) => {
    if (e.partyTop > -Infinity) return;
    if (best < 0 || e.len > (edges[best] as Edge).len) best = i;
  });
  return best;
}
