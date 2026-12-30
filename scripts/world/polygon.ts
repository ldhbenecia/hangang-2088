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
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, az] = ring[i] ?? [0, 0];
    const [bx, bz] = ring[j] ?? [0, 0];
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside;
  }
  return inside;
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
  private readonly cells = new Map<string, T[]>();

  constructor(private readonly size: number) {}

  add(item: T, minX: number, minZ: number, maxX: number, maxZ: number): void {
    this.each(minX, minZ, maxX, maxZ, (key) => {
      const cell = this.cells.get(key);
      if (cell) cell.push(item);
      else this.cells.set(key, [item]);
    });
  }

  near(x: number, z: number, radius: number): Set<T> {
    const found = new Set<T>();
    this.each(x - radius, z - radius, x + radius, z + radius, (key) => {
      for (const item of this.cells.get(key) ?? []) found.add(item);
    });
    return found;
  }

  private each(x0: number, z0: number, x1: number, z1: number, visit: (key: string) => void) {
    const s = this.size;
    for (let i = Math.floor(x0 / s); i <= Math.floor(x1 / s); i++) {
      for (let j = Math.floor(z0 / s); j <= Math.floor(z1 / s); j++) visit(`${i},${j}`);
    }
  }
}
