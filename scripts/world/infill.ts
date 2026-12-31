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

const turn = (p: Point2, q: Point2, r: Point2): number =>
  (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);

const segmentsCross = (a: Point2, b: Point2, c: Point2, d: Point2): boolean =>
  turn(a, b, c) > 0 !== turn(a, b, d) > 0 && turn(c, d, a) > 0 !== turn(c, d, b) > 0;

export function ringsOverlap(a: readonly Point2[], b: readonly Point2[]): boolean {
  const [pa, pb] = [a[0], b[0]];
  if (!pa || !pb) return false;
  if (contains(b, pa[0], pa[1]) || contains(a, pb[0], pb[1])) return true;
  let q = a.at(-1) ?? pa;
  for (const p of a) {
    let s = b.at(-1) ?? pb;
    for (const r of b) {
      if (segmentsCross(q, p, s, r)) return true;
      s = r;
    }
    q = p;
  }
  return false;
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

interface Shape {
  ring: readonly Point2[];
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

function shapeOf(ring: readonly Point2[]): Shape {
  const shape = { ring, x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity };
  for (const p of ring) {
    if (p[0] < shape.x0) shape.x0 = p[0];
    if (p[0] > shape.x1) shape.x1 = p[0];
    if (p[1] < shape.z0) shape.z0 = p[1];
    if (p[1] > shape.z1) shape.z1 = p[1];
  }
  return shape;
}

class ShapeGrid {
  private readonly grid = new SpatialGrid<Shape>(32);

  add(ring: readonly Point2[]): void {
    const shape = shapeOf(ring);
    this.grid.add(shape, shape.x0, shape.z0, shape.x1, shape.z1);
  }

  hits(s: Shape): boolean {
    return this.grid.some(
      s.x0,
      s.z0,
      s.x1,
      s.z1,
      (o) =>
        o.x0 < s.x1 && o.x1 > s.x0 && o.z0 < s.z1 && o.z1 > s.z0 && ringsOverlap(s.ring, o.ring),
    );
  }
}

function hashId(way: number, side: number, n: number): number {
  let h = Math.imul(way ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13) ^ (n * 2 + side), 0xc2b2ae35);
  return 2 ** 31 + ((h ^ (h >>> 16)) >>> 1); // OSM 번호는 아직 2^31보다 작다
}

export function infill({ roads, outlines, empty, sample }: InfillInput): InfillLot[] {
  const taken = new ShapeGrid();
  for (const ring of outlines) taken.add(ring);
  const lanes = new ShapeGrid();
  for (const road of roads) {
    const clear = Math.max(road.width, MIN_ALLEY) / 2 + 0.4;
    road.line.forEach((b, i) => {
      const a = road.line[i - 1];
      if (!a) return;
      lanes.add(stadium([a, b, clear]));
    });
  }
  const lots: InfillLot[] = [];
  const used = new Set<number>();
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
          const [x, z] = [a[0] + ux * t + nx * (front + 5), a[1] + uz * t + nz * (front + 5)];
          if (!empty(x, z)) {
            t += 6;
            continue;
          }
          const rng = createRng(id);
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
            const guard = shapeOf(ringOf(GAP));
            const [cx, cz] = [(guard.x0 + guard.x1) / 2, (guard.z0 + guard.z1) / 2];
            if (!empty(cx, cz) || taken.hits(guard) || lanes.hits(guard)) continue;
            const ring = ringOf(0);
            taken.add(ring);
            let own = id;
            while (used.has(own)) own = own === 0xffffffff ? 2 ** 31 : own + 1;
            used.add(own);
            lots.push({
              id: own,
              roadKind: road.kind,
              ring,
              area: wide * depth,
              levels: house.levels,
            });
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
