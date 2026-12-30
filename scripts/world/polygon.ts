import type { Point2 } from './clip';

// 끝점이 같은 길 조각을 이어 닫힌 고리로 만든다. 닫히지 않은 것은 버리고 수를 센다.
export function assembleRings(ways: readonly (readonly number[])[]): {
  rings: number[][];
  open: number;
} {
  const rings: number[][] = [];
  const byEnd = new Map<number, Set<number[]>>();
  const link = (way: number[]) => {
    for (const end of [way[0], way.at(-1)]) {
      if (end === undefined) continue;
      const set = byEnd.get(end);
      if (set) set.add(way);
      else byEnd.set(end, new Set([way]));
    }
  };
  const unlink = (way: number[]) => {
    for (const end of [way[0], way.at(-1)]) if (end !== undefined) byEnd.get(end)?.delete(way);
  };
  const pending = new Set<number[]>();
  for (const way of ways) {
    const copy = [...way];
    if (copy.length > 3 && copy[0] === copy.at(-1)) rings.push(copy.slice(0, -1));
    else if (copy.length > 1) {
      link(copy);
      pending.add(copy);
    }
  }
  let open = 0;
  for (const start of pending) {
    if (!pending.delete(start)) continue;
    unlink(start);
    const ring = [...start];
    while (ring[0] !== ring.at(-1)) {
      const tail = ring.at(-1);
      const next = tail === undefined ? undefined : byEnd.get(tail)?.values().next().value;
      if (!next) break;
      unlink(next);
      pending.delete(next);
      ring.push(...(next[0] === tail ? next : [...next].reverse()).slice(1));
    }
    if (ring.length > 3 && ring[0] === ring.at(-1)) rings.push(ring.slice(0, -1));
    else open++;
  }
  return { rings, open };
}

export function contains(ring: readonly Point2[], x: number, z: number): boolean {
  let inside = false;
  let b = ring.at(-1);
  for (const a of ring) {
    if (b && a[1] > z !== b[1] > z && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) {
      inside = !inside;
    }
    b = a;
  }
  return inside;
}

// 격자점 (i * step + ox, j * step + oz) 가운데 다각형 안의 것을 줄마다 훑는다. 구멍은 짝홀로 빠진다.
export function scanPolygon(
  rings: readonly Point2[][],
  step: number,
  origin: Point2,
  visit: (i: number, j: number) => void,
): void {
  const rows = new Map<number, number[]>();
  for (const ring of rings) {
    let b = ring.at(-1);
    for (const a of ring) {
      if (b && a[1] !== b[1]) {
        const [low, high] = a[1] < b[1] ? [a, b] : [b, a];
        const slope = (high[0] - low[0]) / (high[1] - low[1]);
        const end = Math.ceil((high[1] - origin[1]) / step);
        for (let j = Math.ceil((low[1] - origin[1]) / step); j < end; j++) {
          const x = low[0] + (j * step + origin[1] - low[1]) * slope;
          const row = rows.get(j);
          if (row) row.push(x);
          else rows.set(j, [x]);
        }
      }
      b = a;
    }
  }
  for (const [j, xs] of rows) {
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const end = Math.ceil(((xs[k + 1] ?? 0) - origin[0]) / step);
      for (let i = Math.ceil(((xs[k] ?? 0) - origin[0]) / step); i < end; i++) visit(i, j);
    }
  }
}

export const inPolygon = (rings: readonly Point2[][], x: number, z: number): boolean =>
  rings.every((ring, i) => contains(ring, x, z) === (i === 0));

export function segmentDistance(x: number, z: number, a: Point2, b: Point2): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const len = dx * dx + dz * dz;
  const t = len === 0 ? 0 : Math.min(Math.max(((x - a[0]) * dx + (z - a[1]) * dz) / len, 0), 1);
  return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
}

export const ringDistance = (ring: readonly Point2[], x: number, z: number): number =>
  ring.reduce(
    (best, b, i) => Math.min(best, segmentDistance(x, z, ring.at(i - 1) ?? b, b)),
    Infinity,
  );

// 겹친 점과 거의 일직선인 점을 뺀다.
export function cleanRing(ring: readonly Point2[], tolerance: number): Point2[] {
  let out = ring.filter((p, i) => {
    const prev = ring.at(i - 1);
    return ring.length === 1 || p[0] !== prev?.[0] || p[1] !== prev[1];
  });
  for (let i = 0; i < out.length && out.length > 3;) {
    const p = out[i];
    const a = out.at(i - 1);
    const b = out[(i + 1) % out.length];
    if (p && a && b && segmentDistance(p[0], p[1], a, b) < tolerance) {
      out = out.filter((_, k) => k !== i);
    } else i++;
  }
  return out;
}

// Douglas-Peucker. 양 끝점은 남긴다.
export function simplifyLine(line: readonly Point2[], tolerance: number): Point2[] {
  const [a] = line;
  const b = line.at(-1);
  if (!a || !b || line.length < 3) return [...line];
  let far = 0;
  let at = 0;
  line.forEach((p, i) => {
    const d = segmentDistance(p[0], p[1], a, b);
    if (d > far) [far, at] = [d, i];
  });
  if (far <= tolerance) return [a, b];
  return [
    ...simplifyLine(line.slice(0, at + 1), tolerance).slice(0, -1),
    ...simplifyLine(line.slice(at), tolerance),
  ];
}

export class SpatialGrid<T> {
  private readonly columns = new Map<number, Map<number, T[]>>();

  constructor(private readonly size: number) {}

  add(item: T, minX: number, minZ: number, maxX: number, maxZ: number): void {
    const s = this.size;
    for (let i = Math.floor(minX / s); i <= Math.floor(maxX / s); i++) {
      let column = this.columns.get(i);
      if (!column) this.columns.set(i, (column = new Map<number, T[]>()));
      for (let j = Math.floor(minZ / s); j <= Math.floor(maxZ / s); j++) {
        const cell = column.get(j);
        if (cell) cell.push(item);
        else column.set(j, [item]);
      }
    }
  }

  near(x: number, z: number, radius: number): Set<T> {
    const found = new Set<T>();
    const s = this.size;
    for (let i = Math.floor((x - radius) / s); i <= Math.floor((x + radius) / s); i++) {
      const column = this.columns.get(i);
      if (!column) continue;
      for (let j = Math.floor((z - radius) / s); j <= Math.floor((z + radius) / s); j++) {
        for (const item of column.get(j) ?? []) found.add(item);
      }
    }
    return found;
  }
  some(x0: number, z0: number, x1: number, z1: number, test: (item: T) => boolean): boolean {
    const s = this.size;
    for (let i = Math.floor(x0 / s); i <= Math.floor(x1 / s); i++) {
      const column = this.columns.get(i);
      if (!column) continue;
      for (let j = Math.floor(z0 / s); j <= Math.floor(z1 / s); j++) {
        const cell = column.get(j);
        if (cell) for (const item of cell) if (test(item)) return true;
      }
    }
    return false;
  }
}
