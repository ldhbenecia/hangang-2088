// 좌표는 모두 기준점에서 잰 UNIT 단위의 정수다. 정수에서 자르므로 양쪽 타일의 끝점이 똑같다.
import { TILE_SIZE, UNIT } from '../../src/world/format/projection';

export const TILE_UNITS = TILE_SIZE / UNIT;

export type Point2 = readonly [x: number, z: number];
export type Point3 = readonly [x: number, z: number, y: number];
export interface TilePiece<T> {
  tx: number;
  tz: number;
  shape: T;
}

const lerp = (a: number, b: number, t: number): number => Math.round(a + (b - a) * t);
const samePlace = (a: Point2 | Point3, b: Point2 | Point3): boolean =>
  a[0] === b[0] && a[1] === b[1];

function crossings(a: number, b: number): number[] {
  const out: number[] = [];
  const [low, high] = a < b ? [a, b] : [b, a];
  for (let line = Math.floor(low / TILE_UNITS) + 1; line * TILE_UNITS < high; line++) {
    out.push(line * TILE_UNITS);
  }
  return out;
}

export function splitLine(line: readonly Point3[]): TilePiece<Point3[]>[] {
  const pieces: TilePiece<Point3[]>[] = [];
  let current: TilePiece<Point3[]> | undefined;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    if (!a || !b || samePlace(a, b)) continue;
    const cuts = [
      ...crossings(a[0], b[0]).map((x) => {
        const t = (x - a[0]) / (b[0] - a[0]);
        return { t, p: [x, lerp(a[1], b[1], t), lerp(a[2], b[2], t)] as Point3 };
      }),
      ...crossings(a[1], b[1]).map((z) => {
        const t = (z - a[1]) / (b[1] - a[1]);
        return { t, p: [lerp(a[0], b[0], t), z, lerp(a[2], b[2], t)] as Point3 };
      }),
    ].sort((p, q) => p.t - q.t);
    let from = a;
    for (const to of [...cuts.map((c) => c.p), b]) {
      if (samePlace(from, to)) continue;
      const tx = Math.floor((from[0] + to[0]) / 2 / TILE_UNITS);
      const tz = Math.floor((from[1] + to[1]) / 2 / TILE_UNITS);
      if (current?.tx === tx && current.tz === tz) current.shape.push(to);
      else pieces.push((current = { tx, tz, shape: [from, to] }));
      from = to;
    }
  }
  return pieces;
}

export function ringArea(ring: readonly Point2[]): number {
  let sum = 0;
  ring.forEach(([x, z], i) => {
    const [px, pz] = ring.at(i - 1) ?? [0, 0];
    sum += px * z - x * pz;
  });
  return sum / 2;
}

// 위에서 볼 때 바깥 고리는 반시계, 구멍은 시계 방향. z가 남쪽이라 반시계의 넓이가 음수다.
export function orient(rings: readonly Point2[][]): Point2[][] {
  return rings.map((ring, i) => (ringArea(ring) < 0 === (i === 0) ? ring : [...ring].reverse()));
}

function clipHalf(ring: readonly Point2[], axis: 0 | 1, line: number, keepAbove: boolean) {
  const inside = (p: Point2) => (keepAbove ? p[axis] >= line : p[axis] <= line);
  const out: Point2[] = [];
  const push = (p: Point2) => {
    const last = out.at(-1);
    if (!last || !samePlace(last, p)) out.push(p);
  };
  ring.forEach((b, i) => {
    const a = ring.at(i - 1) ?? b;
    if (inside(a) !== inside(b) && a[axis] !== line && b[axis] !== line) {
      const [p, q] = a[axis] < b[axis] ? [a, b] : [b, a]; // 어느 쪽 타일에서 잘라도 같은 점이 나온다
      const other = lerp(
        p[1 - axis] ?? 0,
        q[1 - axis] ?? 0,
        (line - p[axis]) / (q[axis] - p[axis]),
      );
      push(axis === 0 ? [line, other] : [other, line]);
    }
    if (inside(b)) push(b);
  });
  const [first] = out;
  const last = out.at(-1);
  if (first && last && out.length > 1 && samePlace(first, last)) out.pop();
  return out.length >= 3 && ringArea(out) !== 0 ? out : [];
}

function splitAxis(rings: readonly Point2[][], axis: 0 | 1): { tile: number; rings: Point2[][] }[] {
  const outer = rings[0] ?? [];
  let low = Infinity;
  let high = -Infinity;
  for (const p of outer) {
    low = Math.min(low, p[axis]);
    high = Math.max(high, p[axis]);
  }
  const out: { tile: number; rings: Point2[][] }[] = [];
  let rest = rings;
  for (let tile = Math.floor(low / TILE_UNITS); tile * TILE_UNITS < high; tile++) {
    const end = (tile + 1) * TILE_UNITS;
    const part = rest.map((ring) => clipHalf(ring, axis, end, false));
    if (part[0]?.length) out.push({ tile, rings: part.filter((ring) => ring.length > 0) });
    rest = rest.map((ring) => clipHalf(ring, axis, end, true));
    if (!rest[0]?.length) break;
  }
  return out;
}

export function splitArea(rings: readonly Point2[][]): TilePiece<Point2[][]>[] {
  return splitAxis(rings, 0).flatMap((column) =>
    splitAxis(column.rings, 1).map((row) => ({ tx: column.tile, tz: row.tile, shape: row.rings })),
  );
}

// 건물은 자르지 않고 윤곽의 무게중심이 든 타일 하나에 넣는다.
export function homeTile(outer: readonly Point2[]): { tx: number; tz: number } {
  const [ox, oz] = outer[0] ?? [0, 0];
  let area = 0;
  let cx = 0;
  let cz = 0;
  outer.forEach(([x, z], i) => {
    const [px, pz] = outer.at(i - 1) ?? [0, 0];
    const cross = (px - ox) * (z - oz) - (x - ox) * (pz - oz);
    area += cross;
    cx += (px + x - 2 * ox) * cross;
    cz += (pz + z - 2 * oz) * cross;
  });
  const x = area === 0 ? ox : ox + cx / (3 * area);
  const z = area === 0 ? oz : oz + cz / (3 * area);
  return { tx: Math.floor(x / TILE_UNITS), tz: Math.floor(z / TILE_UNITS) };
}
