import { WIDE_CELL } from '../../src/world/format/wide';
import type { WideWorld } from '../../src/world/format/wide';
import { cleanRing, scanPolygon, simplifyLine } from './polygon';
import { ringArea } from './clip';
import type { Point2 } from './clip';

export interface WideInput {
  bounds: { x0: number; z0: number; x1: number; z1: number }; // m
  groundAt: (x: number, z: number) => number;
  buildings: Iterable<{ x: number; z: number; area: number; height: number }>;
  areas: Iterable<{ kind: number; rings: Point2[][] }>; // m, kind가 작은 것부터
  roads: Iterable<{ kind: number; line: Point2[] }>;
  water: Iterable<Point2[][]>;
}

const ROAD_TOLERANCE = 6; // m
const WATER_TOLERANCE = 8;
const SMALLEST_WATER = 8000; // m²

const clamp = (value: number, max: number) => Math.min(Math.max(Math.round(value), 0), max);
const areaOf = (ring: readonly Point2[]) => Math.abs(ringArea(ring));

export function bakeWide(input: WideInput): WideWorld {
  const { bounds } = input;
  if (Object.values(bounds).some((v) => Math.abs(v) > 32767)) {
    throw new RangeError('wide world: 범위가 16비트 좌표를 넘는다');
  }
  const cols = Math.ceil((bounds.x1 - bounds.x0) / WIDE_CELL);
  const rows = Math.ceil((bounds.z1 - bounds.z0) / WIDE_CELL);
  const count = cols * rows;
  const ground = new Int16Array(count);
  const land = new Uint8Array(count);
  const area = new Float64Array(count);
  const volume = new Float64Array(count);
  const top = new Float64Array(count);
  const cell = (x: number, z: number) => {
    const c = Math.floor((x - bounds.x0) / WIDE_CELL);
    const r = Math.floor((z - bounds.z0) / WIDE_CELL);
    return c < 0 || r < 0 || c >= cols || r >= rows ? -1 : r * cols + c;
  };
  const middle = (c: number, r: number): Point2 => [
    bounds.x0 + (c + 0.5) * WIDE_CELL,
    bounds.z0 + (r + 0.5) * WIDE_CELL,
  ];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++)
      ground[r * cols + c] = Math.round(input.groundAt(...middle(c, r)) * 10);
  }
  for (const b of input.buildings) {
    const at = cell(b.x, b.z);
    if (at < 0) continue;
    area[at] = (area[at] ?? 0) + b.area;
    volume[at] = (volume[at] ?? 0) + b.area * b.height;
    top[at] = Math.max(top[at] ?? 0, b.height);
  }
  for (const { kind, rings } of input.areas) {
    scanPolygon(rings, WIDE_CELL, middle(0, 0), (c, r) => {
      if (c >= 0 && r >= 0 && c < cols && r < rows) land[r * cols + c] = kind;
    });
  }

  const roadKind: number[] = [];
  const roadStart = [0];
  const roadX: number[] = [];
  const roadZ: number[] = [];
  const inside = ([x, z]: Point2) => cell(x, z) >= 0;
  for (const { kind, line } of input.roads) {
    let run: Point2[] = [];
    const flush = () => {
      const kept = simplifyLine(run, ROAD_TOLERANCE);
      run = [];
      if (kept.length < 2) return;
      roadKind.push(kind);
      for (const [x, z] of kept) {
        roadX.push(Math.round(x));
        roadZ.push(Math.round(z));
      }
      roadStart.push(roadX.length);
    };
    for (const p of line) {
      if (inside(p)) run.push(p);
      else flush();
    }
    flush();
  }

  const waterRing = [0];
  const waterStart = [0];
  const waterX: number[] = [];
  const waterZ: number[] = [];
  for (const rings of input.water) {
    const [outer] = rings;
    if (!outer || areaOf(outer) < SMALLEST_WATER) continue;
    let kept = 0;
    rings.forEach((ring, i) => {
      if (i > 0 && areaOf(ring) < SMALLEST_WATER) return;
      const small = cleanRing(ring, WATER_TOLERANCE);
      if (small.length < 3) return;
      for (const [x, z] of small) {
        waterX.push(Math.round(Math.min(Math.max(x, bounds.x0), bounds.x1))); // 사각형 밖으로 흐르는 강은 변에 붙인다
        waterZ.push(Math.round(Math.min(Math.max(z, bounds.z0), bounds.z1)));
      }
      waterStart.push(waterX.length);
      kept++;
    });
    if (kept) waterRing.push(waterStart.length - 1);
  }

  return {
    x0: bounds.x0,
    z0: bounds.z0,
    cols,
    rows,
    ground,
    built: Uint8Array.from(area, (a) => clamp((a / WIDE_CELL ** 2) * 255, 255)),
    height: Uint8Array.from(volume, (v, i) => clamp(v / (area[i] || 1), 255)),
    peak: Uint8Array.from(top, (h) => clamp(h / 2, 255)),
    land,
    roadKind: Uint8Array.from(roadKind),
    roadStart: Uint32Array.from(roadStart),
    roadX: Int16Array.from(roadX),
    roadZ: Int16Array.from(roadZ),
    waterRing: Uint32Array.from(waterRing),
    waterStart: Uint32Array.from(waterStart),
    waterX: Int16Array.from(waterX),
    waterZ: Int16Array.from(waterZ),
  };
}
