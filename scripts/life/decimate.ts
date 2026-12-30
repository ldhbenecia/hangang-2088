export interface Soup {
  pos: number[][];
  tris: [number, number, number][];
  attr: number[][]; // 정점마다 같이 섞는 값(뼈 무게 등)
}

type Quadric = Float64Array; // 대칭 4x4의 위 삼각 10칸

const dot = (a: readonly number[], b: readonly number[]): number =>
  (a[0] ?? 0) * (b[0] ?? 0) + (a[1] ?? 0) * (b[1] ?? 0) + (a[2] ?? 0) * (b[2] ?? 0);
const sub = (a: readonly number[], b: readonly number[]): number[] =>
  [0, 1, 2].map((k) => (a[k] ?? 0) - (b[k] ?? 0));
const cross = (a: readonly number[], b: readonly number[]): number[] => {
  const [ax = 0, ay = 0, az = 0] = a;
  const [bx = 0, by = 0, bz = 0] = b;
  return [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
};

function addPlane(q: Quadric, n: readonly number[], d: number, w: number): void {
  const v = [n[0] ?? 0, n[1] ?? 0, n[2] ?? 0, d];
  let k = 0;
  for (let i = 0; i < 4; i++)
    for (let j = i; j < 4; j++) q[k] = (q[k++] ?? 0) + w * (v[i] ?? 0) * (v[j] ?? 0);
}

function error(q: Quadric, p: readonly number[]): number {
  const v = [p[0] ?? 0, p[1] ?? 0, p[2] ?? 0, 1];
  let k = 0;
  let e = 0;
  for (let i = 0; i < 4; i++)
    for (let j = i; j < 4; j++) e += (i === j ? 1 : 2) * (q[k++] ?? 0) * (v[i] ?? 0) * (v[j] ?? 0);
  return e;
}

interface Edge {
  cost: number;
  a: number;
  b: number;
  to: number; // 0이면 a, 1이면 b, 0.5면 가운데로 모은다
  stamp: number;
}

class Heap {
  private readonly items: Edge[] = [];
  push(e: Edge): void {
    const h = this.items;
    let i = h.push(e) - 1;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if ((h[up] as Edge).cost <= e.cost) break;
      h[i] = h[up] as Edge;
      i = up;
    }
    h[i] = e;
  }
  pop(): Edge | undefined {
    const h = this.items;
    const top = h[0];
    const last = h.pop();
    if (!top || !last || h.length === 0) return top;
    let i = 0;
    for (;;) {
      let c = i * 2 + 1;
      if (c >= h.length) break;
      if (c + 1 < h.length && (h[c + 1] as Edge).cost < (h[c] as Edge).cost) c++;
      if ((h[c] as Edge).cost >= last.cost) break;
      h[i] = h[c] as Edge;
      i = c;
    }
    h[i] = last;
    return top;
  }
}

// 이차 오차로 모서리를 접어 삼각형을 target개까지 줄인다. weight가 큰 정점은 늦게 접힌다
export function decimate(
  mesh: Soup,
  target: number,
  weight: (p: readonly number[]) => number = () => 1,
): Soup {
  const pos = mesh.pos.map((p) => [...p]);
  const attr = mesh.attr.map((p) => [...p]);
  const tris = mesh.tris.map((t) => [...t]);
  const alive = tris.map(() => true);
  const at = pos.map(() => new Set<number>());
  const quad = pos.map(() => new Float64Array(10));
  const stamp = new Uint32Array(pos.length);
  const P = (i: number): number[] => pos[i] as number[];
  const edges = new Map<string, { a: number; b: number; n: number[]; count: number }>();
  tris.forEach((t, f) => {
    const [a, b, c] = t as [number, number, number];
    const n = cross(sub(P(b), P(a)), sub(P(c), P(a)));
    const area = Math.hypot(...n);
    const u = n.map((x) => x / (area || 1));
    for (const v of t) {
      at[v]?.add(f);
      addPlane(quad[v] as Quadric, u, -dot(u, P(a)), area * weight(P(v)));
    }
    for (const [i, j] of [
      [a, b],
      [b, c],
      [c, a],
    ] as const) {
      const k = i < j ? `${i},${j}` : `${j},${i}`;
      const e = edges.get(k);
      if (e) e.count++;
      else edges.set(k, { a: i, b: j, n: u, count: 1 });
    }
  });
  // 열린 가장자리는 옆으로 세운 면으로 지킨다
  for (const { a, b, n, count } of edges.values()) {
    if (count !== 1) continue;
    const along = sub(P(b), P(a));
    const m = cross(along, n);
    const l = Math.hypot(...m) || 1;
    const u = m.map((x) => x / l);
    for (const v of [a, b]) addPlane(quad[v] as Quadric, u, -dot(u, P(a)), l * l * 8);
  }
  const heap = new Heap();
  const blend = (a: number, b: number, t: number): number[] =>
    P(a).map((x, k) => x + ((P(b)[k] ?? 0) - x) * t);
  const offer = (a: number, b: number): void => {
    const q = (quad[a] as Quadric).map((x, k) => x + ((quad[b] as Quadric)[k] ?? 0));
    let best = { cost: Infinity, to: 0 };
    const d = sub(P(a), P(b));
    for (const to of [0.5, 0, 1]) {
      const cost = Math.max(error(q, blend(a, b, to)), 0) + dot(d, d) * 1e-9;
      if (cost < best.cost) best = { cost, to };
    }
    heap.push({ ...best, a, b, stamp: (stamp[a] ?? 0) + (stamp[b] ?? 0) });
  };
  for (const { a, b } of edges.values()) offer(a, b);
  const flips = (v: number, other: number, to: readonly number[]): boolean => {
    for (const f of at[v] ?? []) {
      const t = tris[f] as number[];
      if (t.includes(other)) continue;
      const [a, b, c] = t.map(P) as [number[], number[], number[]];
      const [d, e, g] = t.map((i) => (i === v ? [...to] : P(i))) as [number[], number[], number[]];
      const n0 = cross(sub(b, a), sub(c, a));
      const n1 = cross(sub(e, d), sub(g, d));
      if (dot(n0, n1) < 0.2 * Math.hypot(...n0) * Math.hypot(...n1)) return true;
    }
    return false;
  };
  const ring = (v: number): Set<number> => {
    const out = new Set<number>();
    for (const f of at[v] ?? []) for (const i of tris[f] as number[]) if (i !== v) out.add(i);
    return out;
  };
  let left = tris.length;
  const gone = new Uint8Array(pos.length);
  while (left > target) {
    const e = heap.pop();
    if (!e) break;
    const { a, b } = e;
    if (gone[a] || gone[b] || e.stamp !== (stamp[a] ?? 0) + (stamp[b] ?? 0)) continue;
    const to = blend(a, b, e.to);
    const rb = ring(b);
    if ([...ring(a)].filter((i) => rb.has(i)).length > 2) continue; // 접으면 면이 겹치는 자리
    if (flips(a, b, to) || flips(b, a, to)) continue;
    pos[a] = to;
    attr[a] = (attr[a] as number[]).map((x, k) => x + ((attr[b]?.[k] ?? 0) - x) * e.to);
    (quad[b] as Quadric).forEach((x, k) => {
      const q = quad[a] as Quadric;
      q[k] = (q[k] ?? 0) + x;
    });
    gone[b] = 1;
    stamp[a] = (stamp[a] ?? 0) + (stamp[b] ?? 0) + 1;
    for (const f of [...(at[b] ?? [])]) {
      const t = tris[f] as number[];
      if (t.includes(a)) {
        alive[f] = false;
        left--;
        for (const i of t) at[i]?.delete(f);
      } else {
        tris[f] = t.map((i) => (i === b ? a : i));
        at[a]?.add(f);
      }
    }
    for (const i of ring(a)) offer(a, i);
  }
  const map = new Map<number, number>();
  const out: Soup = { pos: [], tris: [], attr: [] };
  tris.forEach((t, f) => {
    if (!alive[f]) return;
    out.tris.push(
      t.map((i) => {
        let k = map.get(i);
        if (k === undefined) {
          k = out.pos.push(P(i)) - 1;
          out.attr.push(attr[i] as number[]);
          map.set(i, k);
        }
        return k;
      }) as [number, number, number],
    );
  });
  return out;
}
