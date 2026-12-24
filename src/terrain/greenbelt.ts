import { smoothstep } from '../city/math';
import { createRng } from '../core/random';
import { LAYOUT } from '../city/layout';
import { MOUNTAIN_RANGES, isForest, terrainHeight } from '../city/mountains';
import type { BuildingSpec, Lake, Layout, Vec2 } from '../city/types';
import { builtDistance } from './beltClear';
import { mastAt } from './forest';
import {
  CLUMP,
  CLUMP_BOXES,
  FIELD,
  PYLON_STRIDE,
  TREE_STRIDE,
  type FieldCells,
  type Plants,
} from './greenbeltFormat';
import {
  MAP_HALF_X,
  MAP_HALF_Z,
  beltHill,
  groundAxes,
  groundRadius,
  groundVertex,
  groundWaterDistance,
  noise2,
  outsideMap,
} from './shape';
import { planFarm } from './farmPlan';
import { bankTrees, fieldAt, planFields } from './fieldPlan';
import { lakeDistance, lakeParks, type LakePark } from './lake';
import { planTrails, trailDistance } from './trailPlan';

export const BELT = {
  size: 256, // 텍셀, 지면 반경 전체를 덮는다
  near: 30, // m, 건물에서 이만큼까지는 도시 지면
  far: 150, // m, 여기서부터 온전한 그린벨트
  edgeNear: 14, // m, 지도 밖에서는 건물 바로 뒤부터 풀밭이다
  edgeFar: 60,
  treeStep: 25, // m, 나무 무리 지터 격자
  pylonStep: 210, // m, 송전탑 간격
  pylonLines: 3,
} as const;

export interface BeltField {
  size: number;
  extent: number; // m, 텍스처가 덮는 반폭(-extent..extent)
  data: Uint8Array; // RGBA: 그린벨트, 공원, 숲, 0
  cells: FieldCells;
}

// 숲 비중: 큰 잡음 덩이에 구릉 위와 지도 가장자리(완충 숲)는 숲으로 덮는다
export function forestShare(x: number, z: number, hill: number): number {
  const n = noise2(x / 340 + 71, z / 340 + 13) * 0.75 + noise2(x / 90 + 5, z / 90 + 41) * 0.25;
  const buffer = 1 - smoothstep(60, 320, outsideMap(x, z));
  return Math.max(smoothstep(0.36, 0.52, n), smoothstep(8, 22, hill), buffer);
}

function inPolygon(poly: readonly Vec2[], x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i] as Vec2;
    const b = poly[j] as Vec2;
    if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

function inMap(x: number, z: number): boolean {
  return Math.abs(x) < MAP_HALF_X && Math.abs(z) < MAP_HALF_Z;
}

// 지도 가장자리까지의 거리(m). 안쪽은 음수
function outsideEdge(x: number, z: number): number {
  return Math.max(Math.abs(x) - MAP_HALF_X, Math.abs(z) - MAP_HALF_Z);
}

// 건물까지 거리(챔퍼 변환)로 그린벨트를 정한다. 열린 블록은 건물 사이라 near 안에 들어 칠하지 않는다
export function buildBeltField(
  buildings: readonly Pick<BuildingSpec, 'x' | 'z' | 'w' | 'd'>[],
  parks: readonly (readonly Vec2[])[],
  extent: number,
  size: number = BELT.size,
): BeltField {
  const cell = (extent * 2) / size;
  const dist = new Float32Array(size * size).fill(Infinity);
  for (const b of buildings) {
    const r = Math.hypot(b.w, b.d) / 2;
    const i0 = Math.max(0, Math.floor((b.x - r + extent) / cell));
    const i1 = Math.min(size - 1, Math.floor((b.x + r + extent) / cell));
    const j0 = Math.max(0, Math.floor((b.z - r + extent) / cell));
    const j1 = Math.min(size - 1, Math.floor((b.z + r + extent) / cell));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) dist[j * size + i] = 0;
  }
  const diag = cell * Math.SQRT2;
  const relax = (k: number, n: number, w: number): void => {
    const v = (dist[n] as number) + w;
    if (v < (dist[k] as number)) dist[k] = v;
  };
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const k = j * size + i;
      if (i > 0) relax(k, k - 1, cell);
      if (j > 0) {
        relax(k, k - size, cell);
        if (i > 0) relax(k, k - size - 1, diag);
        if (i < size - 1) relax(k, k - size + 1, diag);
      }
    }
  }
  for (let j = size - 1; j >= 0; j--) {
    for (let i = size - 1; i >= 0; i--) {
      const k = j * size + i;
      if (i < size - 1) relax(k, k + 1, cell);
      if (j < size - 1) {
        relax(k, k + size, cell);
        if (i < size - 1) relax(k, k + size + 1, diag);
        if (i > 0) relax(k, k + size - 1, diag);
      }
    }
  }
  const data = new Uint8Array(size * size * 4);
  for (let j = 0; j < size; j++) {
    const z = -extent + (j + 0.5) * cell;
    for (let i = 0; i < size; i++) {
      const x = -extent + (i + 0.5) * cell;
      const k = j * size + i;
      if (Math.hypot(x, z) > extent + cell) continue; // 지면 원판 밖
      const park = inMap(x, z) && parks.some((p) => inPolygon(p, x, z)) ? 1 : 0;
      const water = groundWaterDistance(x, z);
      const wet = smoothstep(10, 50, water); // 강 띠 밖은 60으로 온다
      const out = smoothstep(-60, 40, outsideEdge(x, z));
      const near = BELT.near + (BELT.edgeNear - BELT.near) * out;
      const far = BELT.far + (BELT.edgeFar - BELT.far) * out;
      const belt = park ? 0 : smoothstep(near, far, dist[k] as number) * wet;
      const forest = forestShare(x, z, beltHill(x, z, water));
      data[k * 4] = Math.round(belt * 255);
      data[k * 4 + 1] = Math.round(park * 255);
      data[k * 4 + 2] = Math.round(forest * 255);
    }
  }
  const f = { size, extent, data };
  const cells = planFields(extent, (x, z) => {
    const cleared = smoothstep(0.46, 0.58, noise2(x / 380 + 140, z / 380 + 60)); // 숲을 걷어 낸 들
    const low = 1 - smoothstep(6, 14, beltHill(x, z));
    return Math.min(sampleBelt(f, x, z, 0), Math.max(1 - sampleBelt(f, x, z, 2), cleared * low));
  });
  return { ...f, cells };
}

export function sampleBelt(
  f: Omit<BeltField, 'cells'>,
  x: number,
  z: number,
  channel: 0 | 1 | 2,
): number {
  const u = ((x + f.extent) / (f.extent * 2)) * f.size - 0.5;
  const v = ((z + f.extent) / (f.extent * 2)) * f.size - 0.5;
  const i = Math.max(0, Math.min(f.size - 2, Math.floor(u)));
  const j = Math.max(0, Math.min(f.size - 2, Math.floor(v)));
  const fu = Math.max(0, Math.min(1, u - i));
  const fv = Math.max(0, Math.min(1, v - j));
  const at = (a: number, b: number): number =>
    (f.data[((j + b) * f.size + i + a) * 4 + channel] ?? 0) / 255;
  const top = at(0, 0) + (at(1, 0) - at(0, 0)) * fu;
  const bottom = at(0, 1) + (at(1, 1) - at(0, 1)) * fu;
  return top + (bottom - top) * fv;
}

const SLOPE_STEP = 11.5; // m
const MAST_CLEAR = 55; // m, 남산 송신탑 광장
const FOREST_LOW = 6; // m, 이보다 낮은 비탈 끝자락은 비운다

const TREE_GAP = 6; // m, 수관 끝에서 도로·건물까지. builtDistance가 16 m 격자라 여유를 둔다
const FAR_BELT = 550; // m, 지도 밖 이 거리부터 나무를 솎는다
const FAR_THIN = 0.45;

interface TreeSpot {
  x: number;
  z: number;
  kind: number; // CLUMP
  s: number; // 크기 배율
  shade: number; // 0..1 색 변화
}

export function clumpRadius(kind: number, s: number): number {
  return (CLUMP_BOXES[kind]?.r ?? 0) * s;
}

// 같은 나무가 고르게 뿌려지지 않게 수종은 넓은 얼룩을 따른다
function pickKind(x: number, z: number, roll: number, edge: boolean): number {
  if (edge) return roll < 0.38 ? CLUMP.shrub : roll < 0.68 ? CLUMP.edge : CLUMP.single;
  const pine = noise2(x / 130 + 19, z / 130 + 87) + (roll - 0.5) * 0.3;
  return pine > 0.62 ? CLUMP.conifer : pine > 0.5 ? CLUMP.mixed : CLUMP.broad;
}

// 숲 안의 빈터. 0에 가까울수록 비어 있다
const cover = (x: number, z: number): number =>
  noise2(x / 62 + 7, z / 62 + 29) * 0.7 + noise2(x / 24 + 3, z / 24 + 51) * 0.3;

// 숲 비중이 높은 그린벨트에만 나무 무리를 둔다. 지면 반경 끝은 능선 발치라 비운다
export function treeSpots(
  f: BeltField,
  radius: number,
  seed = 8801,
  lakes: readonly Lake[] = [],
  parks: readonly LakePark[] = [],
): TreeSpot[] {
  const rng = createRng(seed);
  const out: TreeSpot[] = [];
  const step = BELT.treeStep;
  const blocked = (x: number, z: number, r: number): boolean =>
    builtDistance(x, z) < r + TREE_GAP || // 지도 끝 진입로 위로 수관이 나오지 않게
    lakes.some((l) => lakeDistance([l], x, z) < l.shoreW + r) || // 수관이 물과 산책로에 걸리지 않게
    parks.some((p) => x > p.x0 - r && x < p.x1 + r && z > p.z0 - r && z < p.z1 + r); // 호수 공원에는 lakeside가 작은 나무를 심는다
  for (let z = -radius; z <= radius; z += step) {
    for (let x = -radius; x <= radius; x += step) {
      const px = x + rng.range(-0.45, 0.45) * step;
      const pz = z + rng.range(-0.45, 0.45) * step;
      const roll = rng.next();
      const shade = rng.next();
      const s = rng.range(0.82, 1.2);
      const thin = rng.next();
      if (Math.hypot(px, pz) > radius - 120) continue;
      const belt = sampleBelt(f, px, pz, 0);
      const wood = sampleBelt(f, px, pz, 2);
      if (belt < 0.35 || wood < 0.5) continue;
      if (outsideMap(px, pz) > FAR_BELT && thin < FAR_THIN) continue;
      const c = cover(px, pz) + (wood - 0.7) * 0.5;
      if (c < 0.4 || fieldAt(f.cells, px, pz).kind !== FIELD.none) continue;
      if (terrainHeight(px, pz) > 0) continue; // 산은 slopeTreeSpots가 심는다
      const kind = pickKind(px, pz, roll, c < 0.47 || belt < 0.6 || wood < 0.66);
      if (blocked(px, pz, clumpRadius(kind, s))) continue;
      out.push({ x: px, z: pz, kind, s, shade });
    }
  }
  for (const t of bankTrees(f.cells)) {
    const kind = t.roll < 0.4 ? CLUMP.shrub : t.roll < 0.8 ? CLUMP.single : CLUMP.edge;
    if (!blocked(t.x, t.z, clumpRadius(kind, t.s))) out.push({ ...t, kind });
  }
  return out;
}

// 도시 안 산의 숲. isForest는 배치 생성기가 건물을 막는 선과 같다
export function slopeTreeSpots(seed = 8803): TreeSpot[] {
  const rng = createRng(seed);
  const mast = mastAt();
  const trail = trailDistance(planTrails(LAYOUT));
  const out: TreeSpot[] = [];
  for (const m of MOUNTAIN_RANGES) {
    for (let z = m.z0; z <= m.z1; z += SLOPE_STEP) {
      for (let x = m.x0; x <= m.x1; x += SLOPE_STEP) {
        const px = x + rng.range(-0.45, 0.45) * SLOPE_STEP;
        const pz = z + rng.range(-0.45, 0.45) * SLOPE_STEP;
        const roll = rng.next();
        const s = rng.range(0.78, 1.12);
        const shade = rng.next();
        const c = cover(px, pz);
        if (c < 0.27) continue;
        if (terrainHeight(px, pz) < FOREST_LOW) continue;
        const clear = trail(px, pz);
        let kind = pickKind(px, pz, roll, c < 0.32);
        if (clear < clumpRadius(kind, s)) kind = roll < 0.5 ? CLUMP.shrub : CLUMP.single; // 길가는 작은 것으로
        const r = clumpRadius(kind, s);
        if (clear < r) continue;
        if (builtDistance(px, pz) < r + TREE_GAP || !isForest(px, pz)) continue; // isForest가 비싸 뒤에 둔다
        if (mast && Math.hypot(px - mast.x, pz - mast.z) < MAST_CLEAR) continue;
        out.push({ x: px, z: pz, kind, s, shade });
      }
    }
  }
  return out;
}

// 송전탑 줄: 지도 가장자리에서 바깥으로 곧게 뻗는다. 방향만 시드로 고른다
export function pylonLines(radius: number, seed = 8802): Vec2[][] {
  const rng = createRng(seed);
  const lines: Vec2[][] = [];
  for (let n = 0; n < BELT.pylonLines; n++) {
    const a = ((n + rng.range(0.15, 0.85)) / BELT.pylonLines) * Math.PI * 2;
    const dx = Math.cos(a);
    const dz = Math.sin(a);
    const skew = rng.range(-0.25, 0.25);
    const ex = Math.cos(a + skew);
    const ez = Math.sin(a + skew);
    let t = 0;
    while (outsideMap(dx * t, dz * t) < 120) t += 20;
    const sx = dx * t;
    const sz = dz * t;
    const line: Vec2[] = [];
    for (let s = 0; ; s += BELT.pylonStep) {
      const x = sx + ex * s;
      const z = sz + ez * s;
      if (Math.hypot(x, z) > radius - 220) break;
      if (groundWaterDistance(x, z) < 55 || inMap(x, z)) continue;
      line.push({ x, z });
    }
    if (line.length >= 2) lines.push(line);
  }
  return lines;
}

function lowerIndex(axis: readonly number[], v: number): number {
  let lo = 0;
  let hi = axis.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((axis[mid] ?? 0) <= v) lo = mid;
    else hi = mid - 1;
  }
  return Math.max(0, lo);
}

// 지면 격자 네 꼭짓점을 이중선형으로 잇는다. 먼 셀은 수백 m라 groundVertex를 바로 쓰면 뜬다
export function groundHeightAt(): (x: number, z: number) => number {
  const { xs, zs } = groundAxes();
  const cache = new Map<number, number>();
  const at = (i: number, j: number): number => {
    const key = j * xs.length + i;
    let y = cache.get(key);
    if (y === undefined) {
      y = groundVertex(xs[i] ?? 0, zs[j] ?? 0).y;
      cache.set(key, y);
    }
    return y;
  };
  return (x, z) => {
    const i = lowerIndex(xs, x);
    const j = lowerIndex(zs, z);
    const x0 = xs[i] ?? 0;
    const z0 = zs[j] ?? 0;
    const fu = Math.min(1, Math.max(0, (x - x0) / ((xs[i + 1] ?? x0 + 1) - x0)));
    const fv = Math.min(1, Math.max(0, (z - z0) / ((zs[j + 1] ?? z0 + 1) - z0)));
    const top = at(i, j) + (at(i + 1, j) - at(i, j)) * fu;
    const bottom = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * fu;
    return top + (bottom - top) * fv;
  };
}

export interface GreenbeltData {
  field: BeltField;
  pylons: Float32Array;
}

// 레이아웃 워커에서 구워 넘긴다(메인 스레드 부팅 약 0.2 s 절약). 없으면 terrain이 직접 부른다
type BeltLayout = Pick<Layout, 'buildings' | 'districts'> &
  Partial<Pick<Layout, 'lakes' | 'roads' | 'blocks'>>;

export function buildGreenbeltData(layout: BeltLayout): GreenbeltData {
  const radius = groundRadius();
  const parks = layout.districts.filter((d) => d.kind === 'park').map((d) => d.polygon);
  const field = buildBeltField(layout.buildings, parks, radius);
  const height = groundHeightAt();
  const lines = pylonLines(radius);
  const pylons = new Float32Array(lines.reduce((n, l) => n + l.length, 0) * PYLON_STRIDE);
  let k = 0;
  lines.forEach((line, li) => {
    for (const p of line) pylons.set([li, p.x, height(p.x, p.z), p.z], k++ * PYLON_STRIDE);
  });
  return { field, pylons };
}

export function buildPlants(layout: BeltLayout, field: BeltField): Plants {
  return { trees: buildTrees(layout, field), farm: planFarm(field.cells, groundHeightAt()) };
}

// 첫 프레임에 필요 없고 오래 걸려서 워커가 맨 뒤에 만든다. TREE_STRIDE 배열
export function buildTrees(layout: BeltLayout, field: BeltField): Float32Array {
  const radius = groundRadius();
  const height = groundHeightAt();
  const lakes = layout.lakes ?? [];
  const lakeParkRects = lakeParks(lakes, layout.roads ?? [], layout.blocks ?? []);
  const belt = treeSpots(field, radius, undefined, lakes, lakeParkRects);
  const spots = [...belt, ...slopeTreeSpots()];
  const trees = new Float32Array(spots.length * TREE_STRIDE);
  const E = 6; // m, 기울기를 재는 폭
  spots.forEach((t, i) => {
    const slope = i >= belt.length;
    const y = slope ? groundVertex(t.x, t.z).y : height(t.x, t.z);
    const at = slope ? terrainHeight : height;
    const y0 = slope ? at(t.x, t.z) : y;
    const gx = (at(t.x + E, t.z) - y0) / E;
    const gz = (at(t.x, t.z + E) - y0) / E;
    trees.set([t.x, y, t.z, t.kind, t.s, t.shade, gx, gz], i * TREE_STRIDE);
  });
  return trees;
}
