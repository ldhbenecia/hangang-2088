// 중심선은 x에 대해 단조 증가한다: riverZ(x)가 함수이고, 여러 스캔이 x 정렬에 기댄다
import { CALLS } from './calls';
import { clamp, closestSegmentT, pointInPolygon, pointSegmentDistance } from './math';
import { spline } from './spline';
import type { Island, River, SideChannel, Vec2 } from './types';
import { HALF_X, HALF_Z } from './constants';
import { terrainHeight } from './mountains';

export { HALF_X, HALF_Z };
export {
  MOUNTAINS,
  TERRAIN,
  MOUNTAIN_RANGES,
  PALACE_RECT,
  PLAZA_FLAT,
  CHEONGWA_FLAT,
  terrainHeight,
  terrainSlope,
  FOREST_SLOPE,
  FOREST_LINE,
  TALL_GROUND,
  TALL_H,
  isForest,
} from './mountains';

// [x, z, 강폭, 한쪽 둔치 폭] m. 다리 행은 OSM 다리 중심 투영, 첫 행과 끝 행은 지도 밖
const CONTROL: readonly (readonly [number, number, number, number])[] = [
  [-2150, -880, 480, 50], // R0, west of the map
  [-1901, -720, 480, 50], // 가양대교
  [-1546, -466, 470, 50], // 월드컵대교
  [-1453, -408, 460, 50], // 성산대교
  [-1279, -231, 450, 45], // 양화대교
  [-1194, -222, 450, 45], // 당산철교
  [-925, -187, 460, 45], // 서강대교 (밤섬)
  [-788, -66, 440, 45], // 마포대교
  [-628, 39, 420, 45], // 원효대교
  [-551, 177, 420, 45], // 한강철교
  [-480, 271, 420, 45], // 한강대교 (노들섬)
  [-300, 340, 410, 45], // 이촌 굽이
  [-118, 359, 410, 50], // 동작대교
  [96, 286, 400, 50], // 반포대교·잠수교
  [344, 61, 390, 45], // 한남대교
  [468, -97, 380, 45], // 동호대교
  [662, -129, 380, 50], // 성수대교
  [996, -20, 370, 45], // 영동대교
  [1087, 81, 360, 45], // 청담대교
  [1501, 115, 360, 45], // 잠실대교
  [1606, 37, 365, 45], // 잠실철교
  [1670, -80, 370, 45], // 올림픽대교
  [1790, -240, 380, 45], // 천호대교
  [2150, -430, 380, 45], // east of the map
];

const SAMPLE_STEP = 10;

function sampleCenterline(): Vec2[] {
  const curve = spline(
    CONTROL.map(([x, z]) => ({ x, y: 0, z })),
    false,
  );
  return curve.spaced(Math.ceil(curve.length / SAMPLE_STEP)).map((v) => ({ x: v.x, z: v.z }));
}

const WEST_END: Vec2 = { x: -2480, z: -1100 }; // 가양대교 너머 방화대교 쪽
const EAST_END: Vec2 = { x: 2480, z: -600 }; // 천호대교 너머 광진교·강동대교 쪽
const EXT_MULTIPLE = 20; // skyLanes가 샘플 번호 20마다 하나를 쓴다: 앞에 붙이는 개수를 맞춰 기존 번호를 지킨다

// 기존 곡선 샘플은 그대로 두고, 끝 접선을 잇는 2차 베지어를 양쪽에 덧붙인다
function extension(from: Vec2, toward: Vec2, end: Vec2): Vec2[] {
  const len = Math.hypot(toward.x - from.x, toward.z - from.z);
  const tx = (from.x - toward.x) / len;
  const tz = (from.z - toward.z) / len;
  const reach = Math.hypot(end.x - from.x, end.z - from.z) / 2;
  const c = { x: from.x + tx * reach, z: from.z + tz * reach };
  const n = EXT_MULTIPLE * Math.ceil(reach / ((SAMPLE_STEP * EXT_MULTIPLE) / 2));
  return Array.from({ length: n }, (_, i) => {
    const t = (i + 1) / n;
    const u = 1 - t;
    return {
      x: u * u * from.x + 2 * u * t * c.x + t * t * end.x,
      z: u * u * from.z + 2 * u * t * c.z + t * t * end.z,
    };
  });
}

function extendedCenterline(): Vec2[] {
  const core = sampleCenterline();
  const first = core[0] as Vec2;
  const last = core[core.length - 1] as Vec2;
  const west = extension(first, core[1] as Vec2, WEST_END).reverse();
  const east = extension(last, core[core.length - 2] as Vec2, EAST_END);
  return [...west, ...core, ...east];
}

const SAMPLES = extendedCenterline();
const CONTROL_X = CONTROL.map((c) => c[0]);

function controlAt(x: number, col: 2 | 3): number {
  const n = CONTROL.length;
  if (x <= (CONTROL_X[0] as number)) return (CONTROL[0] as readonly number[])[col] as number;
  for (let i = 0; i < n - 1; i++) {
    const x1 = CONTROL_X[i + 1] as number;
    if (x <= x1) {
      const x0 = CONTROL_X[i] as number;
      const a = (CONTROL[i] as readonly number[])[col] as number;
      const b = (CONTROL[i + 1] as readonly number[])[col] as number;
      return a + ((b - a) * (x - x0)) / (x1 - x0);
    }
  }
  return (CONTROL[n - 1] as readonly number[])[col] as number;
}

export function riverWidthAt(x: number): number {
  return controlAt(x, 2);
}

export function parkWidthAt(x: number): number {
  return controlAt(x, 3);
}

function sampleIndex(x: number): number {
  let lo = 0;
  let hi = SAMPLES.length - 2;
  if (x <= (SAMPLES[0] as Vec2).x) return 0;
  if (x >= (SAMPLES[hi + 1] as Vec2).x) return hi;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((SAMPLES[mid] as Vec2).x <= x) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export function riverZ(x: number): number {
  const i = sampleIndex(x);
  const a = SAMPLES[i] as Vec2;
  const b = SAMPLES[i + 1] as Vec2;
  return a.z + ((b.z - a.z) * (x - a.x)) / (b.x - a.x);
}

function riverSlope(x: number): number {
  const h = 30;
  return (riverZ(x + h) - riverZ(x - h)) / (2 * h);
}

export function riverFrame(x: number): { p: Vec2; south: Vec2; along: Vec2 } {
  const s = riverSlope(x);
  const len = Math.hypot(1, s);
  const along = { x: 1 / len, z: s / len };
  return { p: { x, z: riverZ(x) }, south: { x: -along.z, z: along.x }, along };
}

export function riverOffset(x: number, k: number): Vec2 {
  const { p, south } = riverFrame(x);
  return { x: p.x + south.x * k, z: p.z + south.z * k };
}

export function riverNearest(x: number, z: number): { d: number; cx: number } {
  return nearestScan(x, z, riverDistanceUpperBound(x, z));
}

// 표본 10개 묶음의 둘레 원: 이 원까지도 지금 최솟값보다 멀면 묶음을 통째로 건너뛴다(결과는 같다)
const RUN = 10;
const RUNS = Array.from({ length: Math.floor((SAMPLES.length - 1) / RUN) }, (_, k) => {
  const list = SAMPLES.slice(k * RUN, (k + 1) * RUN + 1);
  const [a, b] = [list[0] as Vec2, list[RUN] as Vec2];
  const c = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
  return { ...c, r: Math.max(...list.map((p) => Math.hypot(p.x - c.x, p.z - c.z))) + 1e-3 };
});

const runBeyond = (i: number, x: number, z: number, best: number): boolean => {
  const c = RUNS[Math.floor(i / RUN)];
  if (!c || best < -c.r) return false;
  const reach = best + c.r;
  return (x - c.x) ** 2 + (z - c.z) ** 2 > reach * reach;
};

function nearestScan(x: number, z: number, cutoff: number): { d: number; cx: number } {
  const p = { x, z };
  const n = SAMPLES.length - 1;
  const i0 = sampleIndex(x);
  let best = cutoff;
  let cx = x;
  const visit = (i: number): void => {
    const a = SAMPLES[i] as Vec2;
    const b = SAMPLES[i + 1] as Vec2;
    const t = closestSegmentT(p, a, b);
    const qx = a.x + (b.x - a.x) * t;
    const d = Math.hypot(x - qx, z - (a.z + (b.z - a.z) * t));
    if (d <= best) {
      best = d;
      cx = qx;
    }
  };
  for (let i = i0; i < n; i++) {
    if ((SAMPLES[i] as Vec2).x - x > best) break;
    if (i % RUN === 0 && runBeyond(i, x, z, best)) i += RUN - 1;
    else visit(i);
  }
  for (let i = i0 - 1; i >= 0; i--) {
    if (x - (SAMPLES[i + 1] as Vec2).x > best) break;
    if (i % RUN === RUN - 1 && runBeyond(i, x, z, best)) i -= RUN - 1;
    else visit(i);
  }
  return { d: best, cx };
}

// 중심선 거리는 1-립시츠라 d(p) ≥ d(모서리) - |p - 모서리|: 20 m 격자의 하한으로 정확한 스캔을 건너뛴다
const LB_CELL = 20;
const LB_X0 = -HALF_X - 400;
const LB_Z0 = -HALF_Z - 400;
const LB_NX = Math.ceil((2 * HALF_X + 800) / LB_CELL) + 1;
const LB_NZ = Math.ceil((2 * HALF_Z + 800) / LB_CELL) + 1;
const LB = new Float32Array(LB_NX * LB_NZ).fill(-1);

const COARSE = 10;
const COARSE_PTS: Vec2[] = SAMPLES.filter((_, i) => i % COARSE === 0 || i === SAMPLES.length - 1);

function coarseDistance(x: number, z: number): number {
  const p = { x, z };
  let best = Infinity;
  for (let i = 0; i < COARSE_PTS.length - 1; i++) {
    best = Math.min(
      best,
      pointSegmentDistance(p, COARSE_PTS[i] as Vec2, COARSE_PTS[i + 1] as Vec2),
    );
  }
  return best;
}

const COARSE_EPS = (() => {
  let eps = 0;
  for (let c = 0; c < COARSE_PTS.length - 1; c++) {
    const a = COARSE_PTS[c] as Vec2;
    const b = COARSE_PTS[c + 1] as Vec2;
    const i0 = c * COARSE;
    const i1 = Math.min(i0 + COARSE, SAMPLES.length - 1);
    for (let i = i0; i <= i1; i++)
      eps = Math.max(eps, pointSegmentDistance(SAMPLES[i] as Vec2, a, b));
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    for (let t = 0; t <= len; t += 1) {
      const q = { x: a.x + ((b.x - a.x) * t) / len, z: a.z + ((b.z - a.z) * t) / len };
      let d = Infinity;
      for (let i = i0; i < i1; i++) {
        d = Math.min(d, pointSegmentDistance(q, SAMPLES[i] as Vec2, SAMPLES[i + 1] as Vec2));
      }
      eps = Math.max(eps, d);
    }
  }
  return eps + 0.01;
})();

function cornerDistance(x: number, z: number): { d: number; off: number } | null {
  const i = Math.round((x - LB_X0) / LB_CELL);
  const k = Math.round((z - LB_Z0) / LB_CELL);
  if (i < 0 || k < 0 || i >= LB_NX || k >= LB_NZ) return null;
  const idx = k * LB_NX + i;
  const cxw = LB_X0 + i * LB_CELL;
  const czw = LB_Z0 + k * LB_CELL;
  let d = LB[idx] as number;
  if (d < 0) {
    d = coarseDistance(cxw, czw);
    LB[idx] = d;
  }
  return { d, off: Math.hypot(x - cxw, z - czw) + COARSE_EPS + 0.01 }; // 0.01: Float32 캐시 반올림
}

export function riverDistanceLowerBound(x: number, z: number): number {
  const c = cornerDistance(x, z);
  return c ? c.d - c.off : 0;
}

function widthRange(x0: number, x1: number): { lo: number; hi: number } {
  let lo = Math.min(riverWidthAt(x0), riverWidthAt(x1));
  let hi = Math.max(riverWidthAt(x0), riverWidthAt(x1));
  for (const c of CONTROL) {
    if (c[0] > x0 && c[0] < x1) {
      lo = Math.min(lo, c[2]);
      hi = Math.max(hi, c[2]);
    }
  }
  return { lo, hi };
}

export function riverBeyondBounds(x: number, z: number): { lo: number; hi: number } {
  const c = cornerDistance(x, z);
  if (!c) return { lo: -Infinity, hi: Infinity };
  const dLo = Math.max(0, c.d - c.off);
  const dHi = c.d + c.off;
  const w = widthRange(x - dHi - 120, x + dHi + 120); // 이보다 먼 구간은 결과를 바꾸지 못한다(강폭 ≥ 360 m)
  return { lo: dLo - w.hi / 2, hi: dHi - w.lo / 2 };
}

function riverDistanceUpperBound(x: number, z: number): number {
  const c = cornerDistance(x, z);
  return c ? c.d + c.off : Infinity;
}

export function riverCenterDistance(x: number, z: number): number {
  return riverNearest(x, z).d;
}

// < 0: 수로 안(둔치 + 물)
export function riverSignedDistance(x: number, z: number): number {
  return bankScan(x, z).f;
}

const SAMPLE_HALF = SAMPLES.map((p) => riverWidthAt(p.x) / 2);
const MAX_HALF = Math.max(...SAMPLE_HALF);
const MIN_HALF = Math.min(...SAMPLE_HALF);

function bankScan(x: number, z: number): { f: number; cx: number } {
  const p = { x, z };
  const n = SAMPLES.length - 1;
  const i0 = sampleIndex(x);
  let best = riverDistanceUpperBound(x, z) - MIN_HALF;
  let cx = x;
  const visit = (i: number): void => {
    const a = SAMPLES[i] as Vec2;
    const b = SAMPLES[i + 1] as Vec2;
    const t = closestSegmentT(p, a, b);
    const qx = a.x + (b.x - a.x) * t;
    const d = Math.hypot(x - qx, z - (a.z + (b.z - a.z) * t));
    const ha = SAMPLE_HALF[i] as number;
    const f = d - (ha + ((SAMPLE_HALF[i + 1] as number) - ha) * t);
    if (f <= best) {
      best = f;
      cx = qx;
    }
  };
  for (let i = i0; i < n; i++) {
    if ((SAMPLES[i] as Vec2).x - x - MAX_HALF > best) break;
    if (i % RUN === 0 && runBeyond(i, x, z, best + MAX_HALF)) i += RUN - 1;
    else visit(i);
  }
  for (let i = i0 - 1; i >= 0; i--) {
    if (x - (SAMPLES[i + 1] as Vec2).x - MAX_HALF > best) break;
    if (i % RUN === RUN - 1 && runBeyond(i, x, z, best + MAX_HALF)) i -= RUN - 1;
    else visit(i);
  }
  return { f: best, cx };
}

export function isNorthOfRiver(x: number, z: number): boolean {
  return z < riverZ(x);
}

function bankOffset(x: number, side: -1 | 1, outside: number): number {
  let k = riverWidthAt(x) / 2 + outside;
  for (let i = 0; i < 4; i++) {
    const p = riverOffset(x, side * k);
    const err = outside - riverSignedDistance(p.x, p.z);
    if (err < 0.5) break;
    k += err;
  }
  return k;
}

export function bankPoint(x: number, side: -1 | 1, outside: number): Vec2 {
  return riverOffset(x, side * bankOffset(x, side, outside));
}

const SAETGANG_X0 = -1262;
const SAETGANG_X1 = -598;
function saetgangOffset(x: number): number {
  const t = clamp((x - SAETGANG_X0) / (SAETGANG_X1 - SAETGANG_X0), 0, 1);
  return 440 * Math.pow(Math.sin(Math.PI * t), 0.4);
}

const SAETGANG_WIDTH = 50;
const SAETGANG_MOUTH = 75;

function southBankZ(x: number): number {
  let lo = riverZ(x);
  let hi = lo;
  while (riverSignedDistance(x, hi) < 0 && hi - lo < 2000) hi += 10;
  lo = hi - 10;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (riverSignedDistance(x, mid) < 0) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

function saetgangLine(): Vec2[] {
  const pts: Vec2[] = [];
  for (let x = SAETGANG_X0; x <= SAETGANG_X1 + 1e-6; x += 12) {
    const off = Math.max(saetgangOffset(x), SAETGANG_MOUTH); // 하구는 올림픽대로 둑 아래 암거라 물을 그리지 않는다
    pts.push({ x, z: southBankZ(x) + off + SAETGANG_WIDTH / 2 - 20 });
  }
  return pts;
}

export const SAETGANG: Readonly<SideChannel> = {
  id: 'saetgang',
  name: '샛강',
  centerline: saetgangLine(),
  width: SAETGANG_WIDTH,
};

function sideChannelDistance(ch: SideChannel, x: number, z: number): number {
  const p = { x, z };
  const c = ch.centerline;
  const first = c[0] as Vec2;
  const last = c[c.length - 1] as Vec2;
  if (x < first.x - 200 || x > last.x + 200 || z < first.z - 600 || z > first.z + 900) {
    return Infinity;
  }
  let lo = 0;
  let hi = c.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((c[mid] as Vec2).x <= x) lo = mid;
    else hi = mid;
  }
  let best = pointSegmentDistance(p, c[lo] as Vec2, c[hi] as Vec2);
  for (let i = lo - 1; i >= 0 && x - (c[i + 1] as Vec2).x < best; i--) {
    best = Math.min(best, pointSegmentDistance(p, c[i] as Vec2, c[i + 1] as Vec2));
  }
  for (let i = hi; i < c.length - 1 && (c[i] as Vec2).x - x < best; i++) {
    best = Math.min(best, pointSegmentDistance(p, c[i] as Vec2, c[i + 1] as Vec2));
  }
  return best - ch.width / 2;
}

export function waterSignedDistance(x: number, z: number): number {
  return Math.min(riverSignedDistance(x, z), sideChannelDistance(SAETGANG, x, z));
}

export function waterClear(x: number, z: number, margin: number): boolean {
  if (sideChannelDistance(SAETGANG, x, z) < margin) return false;
  if (riverDistanceLowerBound(x, z) - MAX_HALF >= margin) return true;
  return riverSignedDistance(x, z) >= margin;
}

export const RIVER: Readonly<River> = {
  centerline: CONTROL.map(([x, z]) => ({ x, z })),
  waterY: -4,
  bankY: 0,
  parkY: -2,
  bandWidth: 60,
  widths: CONTROL.map((c) => c[2]),
  parkWidths: CONTROL.map((c) => c[3]),
  samples: SAMPLES.map((p) => ({ ...p })),
  channels: [SAETGANG],
};

function ellipse(cx: number, k: number, rx: number, rz: number, n = 24): Vec2[] {
  const { p, south, along } = riverFrame(cx);
  const c = { x: p.x + south.x * k, z: p.z + south.z * k };
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    const u = Math.cos(a) * rx;
    const v = Math.sin(a) * rz;
    return { x: c.x + along.x * u + south.x * v, z: c.z + along.z * u + south.z * v };
  });
}

function yeouidoPolygon(): Vec2[] {
  const north: Vec2[] = [];
  const south: Vec2[] = [];
  for (let x = SAETGANG_X0 + 12; x <= SAETGANG_X1 - 12 + 1e-6; x += 12) {
    const bank = southBankZ(x);
    north.push({ x, z: bank });
    south.push({ x, z: bank + Math.max(0, saetgangOffset(x) - 20) });
  }
  return [...north, ...south.reverse()];
}

export const ISLANDS: readonly Island[] = [
  { id: 'yeouido', name: '여의도', kind: 'land', polygon: yeouidoPolygon(), y: 0 },
  { id: 'bamseom', name: '밤섬', kind: 'marsh', polygon: ellipse(-905, 20, 120, 36), y: -3 },
  { id: 'nodeul', name: '노들섬', kind: 'culture', polygon: ellipse(-470, -10, 130, 40), y: 0 },
  {
    id: 'seorae',
    name: '서래섬',
    kind: 'park',
    polygon: ellipse(-20, riverWidthAt(-20) / 2 - 32, 150, 15),
    y: -2,
  },
  { id: 'seonyu', name: '선유도', kind: 'park', polygon: ellipse(-1262, 90, 60, 30), y: 0 },
];

// ellipse()로 만든 섬의 둘레 사각형: 로컬 x가 강을 따른다(polygon[0]이 +x 끝, [n/4]가 +z 끝)
export function islandObb(id: Island['id']): {
  x: number;
  z: number;
  hw: number;
  hd: number;
  rotY: number;
} {
  const poly = (ISLANDS.find((i) => i.id === id) as Island).polygon;
  const n = poly.length;
  const e = poly[0] as Vec2;
  const w = poly[n / 2] as Vec2;
  const s = poly[n / 4] as Vec2;
  const x = (e.x + w.x) / 2;
  const z = (e.z + w.z) / 2;
  return {
    x,
    z,
    hw: Math.hypot(e.x - x, e.z - z),
    hd: Math.hypot(s.x - x, s.z - z),
    rotY: Math.atan2(-(e.z - w.z), e.x - w.x),
  };
}

export function islandAt(x: number, z: number): Island | null {
  const p = { x, z };
  for (const isl of ISLANDS) if (pointInPolygon(p, isl.polygon)) return isl;
  return null;
}

export const EMBANK_SLOPE = 4; // m, 제방과 둔치 가장자리 경사 폭

// 둔치(y -2), 섬, 수면(y -4)까지 포함한 딛는 높이. 소품과 카메라는 이것을 쓴다
export function surfaceHeight(x: number, z: number): number {
  CALLS.surfaceHeight++;
  const isl = islandAt(x, z);
  if (isl && isl.kind !== 'land') return isl.y;
  const ds = sideChannelDistance(SAETGANG, x, z);
  if (ds >= 0 && riverBeyondBounds(x, z).lo >= 0) return terrainHeight(x, z);
  const { f: d, cx } = bankScan(x, z);
  if (ds < 0) {
    const t = clamp(-ds / EMBANK_SLOPE, 0, 1);
    return RIVER.waterY * t;
  }
  if (d >= 0) return terrainHeight(x, z);
  if (d > -EMBANK_SLOPE) return (RIVER.parkY * -d) / EMBANK_SLOPE;
  const park = parkWidthAt(cx);
  if (d >= -park) return RIVER.parkY;
  const t = clamp((-park - d) / EMBANK_SLOPE, 0, 1);
  return RIVER.parkY + (RIVER.waterY - RIVER.parkY) * t;
}
