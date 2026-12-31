import { RoadFlag, RoadKind, TILE_SIZE, UNIT, type WorldTile } from '../format';

export interface P2 {
  x: number;
  z: number;
}

export interface Street {
  pts: P2[]; // 기준점에서 잰 m
  half: number; // m, 차도 폭의 절반
  kind: number; // RoadKind
  name: string;
}

export interface RawBlock {
  ring: P2[]; // 길 중심선을 따라 도는 고리. 위에서 볼 때 반시계
  half: number[]; // 변 i(점 i → i + 1)를 지나는 길의 폭 절반
  kinds: number[]; // 변마다 RoadKind
  area: number;
}

const SIDEWALK = 3; // m
const MIN_AREA = 900; // m²
const MIN_WIDTH = 14; // m, 이보다 얇은 면은 중앙분리대나 갈라진 차로 사이다

export function ringArea(r: readonly P2[]): number {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i] as P2;
    const b = r[(i + 1) % r.length] as P2;
    s += a.x * b.z - b.x * a.z;
  }
  return s / 2;
}

export function inRing(r: readonly P2[], x: number, z: number): boolean {
  let hit = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i] as P2;
    const b = r[j] as P2;
    if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) hit = !hit;
  }
  return hit;
}

// 차가 다니는 땅 위의 길만 블록을 가른다. 진입 골목(service)과 보행로로 가르면 블록이 건물 한 채까지 잘게 쪼개진다
export function streetsOf(
  tiles: readonly WorldTile[],
  bridges: ReadonlySet<string> = new Set(), // 다리 위의 구간도 넣을 길 이름
): Street[] {
  const out: Street[] = [];
  for (const t of tiles) {
    const R = t.roads;
    for (let i = 0; i < R.count; i++) {
      const kind = R.kind[i] as number;
      const flags = R.flags[i] as number;
      const name = t.strings[R.name[i] as number] ?? '';
      if (kind > RoadKind.livingStreet || flags & RoadFlag.tunnel) continue;
      if (flags & RoadFlag.bridge && !bridges.has(name)) continue;
      const pts: P2[] = [];
      for (let v = R.vertices[i] as number; v < (R.vertices[i + 1] as number); v++) {
        pts.push({
          x: t.tx * TILE_SIZE + (t.roadVertices.x[v] as number) * UNIT,
          z: t.tz * TILE_SIZE + (t.roadVertices.z[v] as number) * UNIT,
        });
      }
      if (pts.length > 1) {
        out.push({ pts, half: (R.width[i] as number) / 8, kind, name });
      }
    }
  }
  return out;
}

interface Edge {
  to: number;
  angle: number;
  street: Street;
  twin: number;
  next: number;
  used: boolean;
}

// 길 그래프의 면을 돌아 블록을 뽑는다. 막다른 길은 먼저 잘라 낸다
export function extractBlocks(streets: readonly Street[]): RawBlock[] {
  const ids = new Map<string, number>();
  const points: P2[] = [];
  const idOf = (p: P2): number => {
    const key = `${Math.round(p.x / UNIT)},${Math.round(p.z / UNIT)}`;
    let id = ids.get(key);
    if (id === undefined) {
      id = points.length;
      ids.set(key, id);
      points.push(p);
    }
    return id;
  };
  const links = new Map<string, { a: number; b: number; street: Street }>();
  for (const s of streets) {
    for (let i = 1; i < s.pts.length; i++) {
      const a = idOf(s.pts[i - 1] as P2);
      const b = idOf(s.pts[i] as P2);
      if (a === b) continue;
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      const old = links.get(key);
      if (!old || old.street.half < s.half) links.set(key, { a, b, street: s });
    }
  }
  const around: Set<string>[] = points.map(() => new Set<string>());
  for (const [key, l] of links) {
    around[l.a]?.add(key);
    around[l.b]?.add(key);
  }
  const ends = around.flatMap((s, i) => (s.size === 1 ? [i] : []));
  for (let n = ends.pop(); n !== undefined; n = ends.pop()) {
    const key = [...(around[n] as Set<string>)][0];
    const l = key === undefined ? undefined : links.get(key);
    if (!l || key === undefined) continue;
    const other = l.a === n ? l.b : l.a;
    links.delete(key);
    around[n]?.delete(key);
    around[other]?.delete(key);
    if (around[other]?.size === 1) ends.push(other);
  }

  const edges: Edge[] = [];
  const out: number[][] = points.map(() => []);
  for (const l of links.values()) {
    const a = points[l.a] as P2;
    const b = points[l.b] as P2;
    const i = edges.length;
    const angle = Math.atan2(b.z - a.z, b.x - a.x);
    const back = Math.atan2(a.z - b.z, a.x - b.x);
    edges.push({ to: l.b, angle, street: l.street, twin: i + 1, next: -1, used: false });
    edges.push({ to: l.a, angle: back, street: l.street, twin: i, next: -1, used: false });
    out[l.a]?.push(i);
    out[l.b]?.push(i + 1);
  }
  for (const list of out) {
    list.sort((p, q) => (edges[p] as Edge).angle - (edges[q] as Edge).angle);
    list.forEach((e, k) => {
      // 들어온 길에서 각이 커지는 쪽의 다음 길로 꺾으면 안쪽 면이 음수 넓이로 돈다
      (edges[(edges[e] as Edge).twin] as Edge).next = list[(k + 1) % list.length] as number;
    });
  }

  const blocks: RawBlock[] = [];
  for (let start = 0; start < edges.length; start++) {
    if ((edges[start] as Edge).used) continue;
    const ring: P2[] = [];
    const half: number[] = [];
    const kinds: number[] = [];
    let length = 0;
    for (let i = start; !(edges[i] as Edge).used; i = (edges[i] as Edge).next) {
      const e = edges[i] as Edge;
      e.used = true;
      const from = points[(edges[e.twin] as Edge).to] as P2;
      const to = points[e.to] as P2;
      ring.push(from);
      half.push(e.street.half);
      kinds.push(e.street.kind);
      length += Math.hypot(to.x - from.x, to.z - from.z);
    }
    const area = -ringArea(ring);
    if (area < MIN_AREA || (2 * area) / length < MIN_WIDTH) continue;
    blocks.push({ ring, half, kinds, area });
  }
  return blocks;
}

// 곧은 구간의 점을 줄인다(Douglas-Peucker). 길의 종류가 바뀌는 자리는 넓은 쪽 폭을 따른다
export function simplifyBlock(b: RawBlock, tolerance: number): RawBlock {
  const n = b.ring.length;
  if (n < 5) return b;
  let far = 0;
  let best = -1;
  const first = b.ring[0] as P2;
  b.ring.forEach((p, i) => {
    const d = Math.hypot(p.x - first.x, p.z - first.z);
    if (d > best) [best, far] = [d, i];
  });
  const keep = new Set([0, far]);
  const at = (i: number): P2 => b.ring[i % n] as P2;
  const spans: [number, number][] = [
    [0, far],
    [far, n],
  ];
  for (let s = spans.pop(); s; s = spans.pop()) {
    const [i0, i1] = s;
    const a = at(i0);
    const c = at(i1);
    const len = Math.hypot(c.x - a.x, c.z - a.z);
    let worst = tolerance;
    let mid = -1;
    for (let i = i0 + 1; i < i1; i++) {
      const p = at(i);
      const d =
        len < 1e-6
          ? Math.hypot(p.x - a.x, p.z - a.z)
          : Math.abs((c.x - a.x) * (p.z - a.z) - (c.z - a.z) * (p.x - a.x)) / len;
      if (d > worst) [worst, mid] = [d, i];
    }
    if (mid < 0) continue;
    keep.add(mid);
    spans.push([i0, mid], [mid, i1]);
  }
  const idx = [...keep].sort((p, q) => p - q);
  if (idx.length < 3) return b;
  const half: number[] = [];
  const kinds: number[] = [];
  idx.forEach((i, k) => {
    const end = k + 1 < idx.length ? (idx[k + 1] as number) : n;
    half.push(Math.max(...b.half.slice(i, end)));
    kinds.push(Math.min(...b.kinds.slice(i, end)));
  });
  return { ring: idx.map(at), half, kinds, area: b.area };
}

// 길 폭과 보도만큼 안으로 들인 땅. 뒤집힌 모서리는 버리고, 남는 땅이 없으면 null
export function lotOf(b: RawBlock): P2[] | null {
  const n = b.ring.length;
  const out: P2[] = [];
  for (let i = 0; i < n; i++) {
    const h = (i - 1 + n) % n;
    const p = b.ring[i] as P2;
    const n1 = inward(b.ring[h] as P2, p);
    const n2 = inward(p, b.ring[(i + 1) % n] as P2);
    const d1 = (b.half[h] as number) + SIDEWALK;
    const d2 = (b.half[i] as number) + SIDEWALK;
    const det = n1.x * n2.z - n1.z * n2.x;
    const reach = 2.5 * Math.max(d1, d2);
    let q: P2;
    if (Math.abs(det) < 0.05) {
      const d = Math.max(d1, d2);
      q = { x: n1.x * d, z: n1.z * d };
    } else q = { x: (d1 * n2.z - d2 * n1.z) / det, z: (d2 * n1.x - d1 * n2.x) / det };
    const len = Math.hypot(q.x, q.z);
    const k = len > reach ? reach / len : 1;
    const at = { x: p.x + q.x * k, z: p.z + q.z * k };
    if (inRing(b.ring, at.x, at.z)) out.push(at);
  }
  return out.length >= 3 && -ringArea(out) > 300 ? out : null;
}

function inward(a: P2, b: P2): P2 {
  const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  return { x: (b.z - a.z) / len, z: -(b.x - a.x) / len };
}
