// OSM에 집이 찍히지 않은 골목을 작은 건물로 채운다. 좌표는 기준점에서 잰 m다.
import { createRng } from '../../src/core/random';
import { RoadKind } from '../../src/world/format/kinds';
import type { Point2 } from './clip';
import { SpatialGrid, contains } from './polygon';

export interface InfillRoad {
  id: number;
  kind: number;
  width: number;
  line: Point2[];
}
export interface HouseSample {
  area: number;
  levels: number;
}
export interface InfillInput {
  roads: readonly InfillRoad[];
  outlines: readonly (readonly Point2[])[]; // 실제 건물
  empty: (x: number, z: number) => boolean; // 채워도 되는 빈 주택가인가
  sample: (x: number, z: number, pick: number) => HouseSample; // 둘레의 실제 집 하나. pick은 0..1
}
export interface InfillLot {
  id: number;
  roadKind: number;
  ring: Point2[];
  area: number;
  levels: number;
}

const SETBACK: Record<number, number> = {
  [RoadKind.tertiary]: 2.5,
  [RoadKind.unclassified]: 1,
  [RoadKind.residential]: 0.8,
  [RoadKind.livingStreet]: 0.8,
  [RoadKind.service]: 0.8,
};
const MIN_ALLEY = 3.5; // m. 폭이 좁게 적힌 골목도 이만큼은 비운다
const GAP = 0.7; // m. 건물과 건물, 건물과 다른 길 사이

type Segment = [a: Point2, b: Point2, clear: number];

function segmentsCross(a: Point2, b: Point2, c: Point2, d: Point2): boolean {
  const side = (p: Point2, q: Point2, r: Point2) =>
    (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  return side(a, b, c) > 0 !== side(a, b, d) > 0 && side(c, d, a) > 0 !== side(c, d, b) > 0;
}

export function ringsOverlap(a: readonly Point2[], b: readonly Point2[]): boolean {
  const [pa, pb] = [a[0], b[0]];
  if (!pa || !pb) return false;
  if (contains(b, pa[0], pa[1]) || contains(a, pb[0], pb[1])) return true;
  return a.some((p, i) => {
    const q = a.at(i - 1) ?? p;
    return b.some((r, k) => segmentsCross(q, p, b.at(k - 1) ?? r, r));
  });
}

const stadium = ([a, b, clear]: Segment): Point2[] => {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const ux = ((b[0] - a[0]) / length) * clear;
  const uz = ((b[1] - a[1]) / length) * clear;
  return [
    [a[0] - ux - uz, a[1] - uz + ux],
    [b[0] + ux - uz, b[1] + uz + ux],
    [b[0] + ux + uz, b[1] + uz - ux],
    [a[0] - ux + uz, a[1] - uz - ux],
  ];
};

function box(ring: readonly Point2[]): [number, number, number, number] {
  const xs = ring.map((p) => p[0]);
  const zs = ring.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)];
}

function hashId(way: number, side: number, n: number): number {
  let h = Math.imul(way ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13) ^ (n * 2 + side), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

export function infill({ roads, outlines, empty, sample }: InfillInput): InfillLot[] {
  const taken = new SpatialGrid<readonly Point2[]>(32);
  for (const ring of outlines) taken.add(ring, ...box(ring));
  const lanes = new SpatialGrid<readonly Point2[]>(32);
  for (const road of roads) {
    const clear = Math.max(road.width, MIN_ALLEY) / 2 + 0.4;
    road.line.forEach((b, i) => {
      const a = road.line[i - 1];
      if (!a) return;
      const ring = stadium([a, b, clear]);
      lanes.add(ring, ...box(ring));
    });
  }
  const lots: InfillLot[] = [];
  for (const road of [...roads].sort((a, b) => a.id - b.id)) {
    const setback = SETBACK[road.kind];
    if (setback === undefined) continue;
    const front = Math.max(road.width, MIN_ALLEY) / 2 + setback;
    for (const side of [0, 1]) {
      let n = 0;
      road.line.forEach((b, i) => {
        const a = road.line[i - 1];
        if (!a) return;
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const [ux, uz] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
        const [nx, nz] = side ? [-uz, ux] : [uz, -ux];
        for (let t = 0.5; t < length - 5;) {
          const id = hashId(road.id, side, n++);
          const rng = createRng(id);
          const [x, z] = [a[0] + ux * t + nx * (front + 5), a[1] + uz * t + nz * (front + 5)];
          if (!empty(x, z)) {
            t += 6;
            continue;
          }
          const house = sample(x, z, rng.next());
          const area = Math.min(Math.max(house.area * rng.range(0.9, 1.1), 45), 260);
          const wide = Math.min(Math.sqrt(area * rng.range(0.75, 1.25)), 18, length - t - 0.3);
          if (wide < 5) break;
          const back = front + rng.range(0, 0.6);
          let placed = false;
          for (const depth of [area / wide, (area / wide) * 0.72]) {
            if (depth < 5 || depth > 20) continue;
            const at = (s: number, d: number, pad: number): Point2 => [
              a[0] + ux * (t + s) + nx * (back + d) + ux * (s ? pad : -pad) + nx * (d ? pad : 0),
              a[1] + uz * (t + s) + nz * (back + d) + uz * (s ? pad : -pad) + nz * (d ? pad : 0),
            ];
            const ringOf = (pad: number) => [
              at(0, 0, pad),
              at(wide, 0, pad),
              at(wide, depth, pad),
              at(0, depth, pad),
            ];
            const guard = ringOf(GAP);
            const [x0, z0, x1, z1] = box(guard);
            const [cx, cz, r] = [(x0 + x1) / 2, (z0 + z1) / 2, Math.max(x1 - x0, z1 - z0) / 2];
            const hits = (grid: SpatialGrid<readonly Point2[]>) =>
              [...grid.near(cx, cz, r)].some((ring) => ringsOverlap(guard, ring));
            if (!empty(cx, cz) || hits(taken) || hits(lanes)) continue;
            const ring = ringOf(0);
            taken.add(ring, ...box(ring));
            lots.push({ id, roadKind: road.kind, ring, area: wide * depth, levels: house.levels });
            placed = true;
            break;
          }
          t += placed ? wide + rng.range(1, 1.8) : 3;
        }
      });
    }
  }
  return lots;
}
