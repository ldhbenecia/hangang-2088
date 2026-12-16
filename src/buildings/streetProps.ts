import { createRng } from '../core/random';
import { NEON } from '../core/palette';
import { buildingsInAabb, districtAt, zoneAt } from '../city/layout';
import { closestSegmentT } from '../city/math';
import { GridHash, segmentBounds } from '../city/spatial';
import type { DistrictKind, Layout, Road, StreetSlot } from '../city/types';
import { UNIT_DOME, type GeoBuilder, type V3 } from './builder';
import { PROP_STREET as C } from './colors';
import { SIDEWALK_H } from './roads';
import { glow, plain } from './shapes';
import { ZONE_STATIONS, nameEntrances, stationNear } from './stations';

export type PropKind = 'subway' | 'vending' | 'kiosk' | 'bench' | 'robotPod' | 'mobility';

export interface StreetProp {
  kind: PropKind;
  x: number;
  y: number;
  z: number;
  yaw: number; // 로컬 +x가 도로 방향, 로컬 -z가 도로 쪽
  seed: number;
  station?: string; // subway만: 실제 역 이름
  sign?: StationSign; // subway만: 기둥 꼭대기 역 이름판 자리
}

// 양면 판. 중심은 판 두께 가운데, n은 한쪽 면의 법선(수평), 단위 m
export interface StationSign {
  x: number;
  y: number;
  z: number;
  nx: number;
  nz: number;
  w: number;
  h: number;
  t: number;
}

export interface BusStopStation {
  slot: number; // L.slots 인덱스
  station: string;
}

type Density = 'dense' | 'mid' | 'sparse';

const DENSE = new Set<DistrictKind>([
  'core',
  'midtown',
  'megacore',
  'sangga',
  'nightlife',
  'corridor',
]);
const SPARSE = new Set<DistrictKind>(['hillside', 'industrial', 'datacenter', 'palace']);

export function densityOf(d: DistrictKind): Density {
  if (DENSE.has(d)) return 'dense';
  return SPARSE.has(d) ? 'sparse' : 'mid';
}

const CHANCE: Record<Density, number> = { dense: 0.8, mid: 0.3, sparse: 0.08 };

export const SIZE: Record<PropKind, readonly [w: number, d: number]> = {
  subway: [3.2, 6],
  vending: [2.4, 0.9],
  kiosk: [0.8, 0.6],
  bench: [2, 0.7],
  robotPod: [1.8, 1.2],
  mobility: [4.2, 1],
};

const SUBWAY_GAP = 220; // m, 지하철 입구 사이 최소 거리

function pickKind(
  density: Density,
  anchor: StreetSlot['kind'],
  arterial: boolean,
  roll: number,
): PropKind {
  if (anchor === 'busStop') return roll < 0.5 ? 'vending' : 'mobility';
  if (density === 'dense') {
    if (arterial && roll < 0.3) return 'subway';
    if (roll < 0.34) return 'vending';
    if (roll < 0.52) return 'kiosk';
    if (roll < 0.7) return 'robotPod';
    if (roll < 0.86) return 'mobility';
    return 'bench';
  }
  if (arterial && roll < 0.15) return 'subway';
  if (roll < 0.45) return 'bench';
  if (roll < 0.7) return 'mobility';
  if (roll < 0.9) return 'vending';
  return 'robotPod';
}

const SUB_W = 3.2;
const SUB_D = 6;
const SIGN = { lx: SUB_W / 2 + 0.4, lz: -SUB_D / 2 + 0.3, y: 2.9, w: 1.6, h: 0.56, t: 0.06 };

export function stationSign(p: StreetProp): StationSign {
  const c = Math.cos(p.yaw);
  const s = Math.sin(p.yaw);
  return {
    x: p.x + c * SIGN.lx + s * SIGN.lz,
    y: p.y + SIGN.y,
    z: p.z - s * SIGN.lx + c * SIGN.lz,
    nx: c,
    nz: -s,
    w: SIGN.w,
    h: SIGN.h,
    t: SIGN.t,
  };
}

const planCache = new WeakMap<Layout, StreetProp[]>();

// buildings와 neon이 같이 부르므로 layout마다 한 번만 계산한다
export function planStreetProps(L: Layout): StreetProp[] {
  let out = planCache.get(L);
  if (!out) {
    out = computeStreetProps(L);
    planCache.set(L, out);
  }
  return out;
}

export function busStopStations(L: Layout): BusStopStation[] {
  const subways = planStreetProps(L).filter(
    (p): p is StreetProp & { station: string } => p.kind === 'subway' && !!p.station,
  );
  const out: BusStopStation[] = [];
  L.slots.forEach((s, slot) => {
    if (s.kind === 'busStop') out.push({ slot, station: stationNear(s.x, s.z, subways) });
  });
  return out;
}

function computeStreetProps(L: Layout): StreetProp[] {
  const roads = L.roads.filter((r) => r.kind !== 'stair');
  const grid = new GridHash(32);
  roads.forEach((r, id) => grid.insert(id, segmentBounds(r.a, r.b, r.width / 2 + 8)));
  const taken = new GridHash(16);
  const boxes: { x: number; z: number; r: number }[] = [];
  const claim = (x: number, z: number, r: number): boolean => {
    const b = { minX: x - r, minZ: z - r, maxX: x + r, maxZ: z + r };
    for (const id of taken.query(b)) {
      const o = boxes[id];
      if (o && Math.hypot(o.x - x, o.z - z) < o.r + r) return false;
    }
    taken.insert(boxes.length, b);
    boxes.push({ x, z, r });
    return true;
  };
  for (const s of L.slots) claim(s.x, s.z, s.kind === 'busStop' ? 2.6 : 0.7);

  const nearest = (x: number, z: number): { r: Road; t: number; d: number } | null => {
    let best: { r: Road; t: number; d: number } | null = null;
    for (const id of grid.query({ minX: x, minZ: z, maxX: x, maxZ: z })) {
      const r = roads[id];
      if (!r) continue;
      const t = closestSegmentT({ x, z }, r.a, r.b);
      const d = Math.hypot(x - (r.a.x + (r.b.x - r.a.x) * t), z - (r.a.z + (r.b.z - r.a.z) * t));
      if (!best || d < best.d) best = { r, t, d };
    }
    return best;
  };
  const offRoads = (x: number, z: number, pad: number): boolean =>
    grid.query({ minX: x, minZ: z, maxX: x, maxZ: z }).every((id) => {
      const r = roads[id];
      if (!r) return true;
      const t = closestSegmentT({ x, z }, r.a, r.b);
      const d = Math.hypot(x - (r.a.x + (r.b.x - r.a.x) * t), z - (r.a.z + (r.b.z - r.a.z) * t));
      return d > r.width / 2 + pad;
    });

  const subways: { x: number; z: number }[] = [];
  const out: StreetProp[] = [];
  type Rng = ReturnType<typeof createRng>;
  const place = (
    s: StreetSlot,
    rng: Rng,
    choose: (r: Road) => PropKind | null,
  ): StreetProp | null => {
    const near = nearest(s.x, s.z);
    if (!near) return null;
    const { r } = near;
    const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
    if (len < 1) return null;
    const ax = (r.b.x - r.a.x) / len;
    const az = (r.b.z - r.a.z) / len;
    const cx = r.a.x + (r.b.x - r.a.x) * near.t;
    const cz = r.a.z + (r.b.z - r.a.z) * near.t;
    let nx = s.x - cx;
    let nz = s.z - cz;
    const nl = Math.hypot(nx, nz);
    if (nl < 0.5) return null;
    nx /= nl;
    nz /= nl;
    const kind = choose(r);
    if (!kind) return null;
    if (kind === 'subway' && subways.some((p) => Math.hypot(p.x - s.x, p.z - s.z) < SUBWAY_GAP))
      return null;
    const [w, d] = SIZE[kind];
    const along =
      (rng.chance(0.5) ? 1 : -1) * rng.range(w / 2 + (s.kind === 'busStop' ? 3.4 : 1.6), w / 2 + 6);
    const back = kind === 'subway' ? 1.2 : 0.2;
    const off = nl + back + d / 2;
    const px = cx + ax * along + nx * off;
    const pz = cz + az * along + nz * off;
    const rad = Math.hypot(w, d) / 2;
    if (!offRoads(px, pz, rad * 0.6) || !offRoads(px + ax * w * 0.5, pz + az * w * 0.5, 0.3))
      return null;
    if (!offRoads(px - ax * w * 0.5, pz - az * w * 0.5, 0.3)) return null;
    if (buildingsInAabb(L, px - rad, pz - rad, px + rad, pz + rad).length > 0) return null;
    if (!claim(px, pz, rad)) return null;
    if (kind === 'subway') subways.push({ x: px, z: pz });
    const yaw = Math.atan2(nx, nz);
    const p = { kind, x: px, y: s.y + SIDEWALK_H, z: pz, yaw, seed: rng.int(0, 1e9) };
    out.push(p);
    return p;
  };

  for (const s of L.slots) {
    if (s.kind !== 'streetLight' && s.kind !== 'signPole' && s.kind !== 'busStop') continue;
    const rng = createRng(s.seed ^ 0x2c1b3c6d);
    const density = densityOf(districtAt(s.x, s.z));
    if (s.kind !== 'busStop' && !rng.chance(CHANCE[density])) continue;
    place(s, rng, (r) => pickKind(density, s.kind, r.kind === 'arterial', rng.next()));
  }

  // 두 번째 단계: 역 목록이 있는 구역은 역 수만큼 입구를 채운다(첫 단계 배치는 그대로)
  const perZone = new Map<string, number>();
  for (const p of out) {
    if (p.kind !== 'subway') continue;
    const id = zoneAt(p.x, p.z).id;
    perZone.set(id, (perZone.get(id) ?? 0) + 1);
  }
  for (const s of L.slots) {
    if (s.kind !== 'streetLight' && s.kind !== 'signPole') continue;
    const id = zoneAt(s.x, s.z).id;
    const want = ZONE_STATIONS[id]?.length ?? 0;
    const have = perZone.get(id) ?? 0;
    if (have >= want) continue;
    const rng = createRng(s.seed ^ 0x5b17e2a1);
    const p = place(s, rng, (r) =>
      r.kind === 'arterial' || r.kind === 'street' ? 'subway' : null,
    );
    if (p) perZone.set(id, have + 1);
  }
  const entrances = out.filter((p) => p.kind === 'subway');
  const names = nameEntrances(entrances);
  entrances.forEach((p, i) => {
    p.station = names[i];
    p.sign = stationSign(p);
  });
  return out;
}

class Local {
  private c: number;
  private s: number;
  constructor(
    readonly g: GeoBuilder,
    readonly p: StreetProp,
  ) {
    this.c = Math.cos(p.yaw);
    this.s = Math.sin(p.yaw);
  }
  at(lx: number, ly: number, lz: number): V3 {
    return [
      this.p.x + this.c * lx + this.s * lz,
      this.p.y + ly,
      this.p.z - this.s * lx + this.c * lz,
    ];
  }
  box(
    lx: number,
    ly: number,
    lz: number,
    w: number,
    h: number,
    d: number,
    st: ReturnType<typeof plain>,
  ): void {
    const q = this.at(lx, ly, lz);
    this.g.box(q[0], q[1], q[2], w, h, d, this.p.yaw, st);
  }
}

function bench(L: Local): void {
  const wood = plain(C.benchWood, 0.7);
  const metal = plain(C.metal, 0.4);
  L.box(0, 0.42, 0, 1.8, 0.06, 0.45, wood);
  L.box(0, 0.55, 0.22, 1.8, 0.35, 0.05, wood);
  for (const x of [-0.75, 0.75]) L.box(x, 0, 0, 0.08, 0.42, 0.45, metal);
}

function vending(L: Local, seed: number): void {
  const rng = createRng(seed);
  const n = rng.int(2, 3);
  const body = [C.vendRed, C.vendBlue, C.vendWhite];
  const lit = [NEON.neonWhite.hex, NEON.neonCyan.hex, NEON.neonWhite.hex];
  for (let k = 0; k < n; k++) {
    const x = (k - (n - 1) / 2) * 0.82;
    const i = rng.int(0, body.length - 1);
    L.box(x, 0, 0.05, 0.78, 1.85, 0.75, plain(body[i] ?? C.vendWhite, 0.5));
    L.box(x - 0.08, 0.75, -0.34, 0.5, 0.85, 0.02, glow(lit[i] ?? NEON.neonWhite.hex, 0.9));
    L.box(x + 0.27, 0.9, -0.34, 0.14, 0.3, 0.02, glow(NEON.neonAmber.hex, 0.6));
  }
}

function kiosk(L: Local): void {
  L.box(0, 0, 0, 0.5, 0.06, 0.4, plain(C.metal, 0.4));
  L.box(0, 0.06, 0.05, 0.42, 1.9, 0.3, plain(C.kiosk, 0.35));
  L.box(0, 1.05, -0.11, 0.34, 0.6, 0.02, glow(NEON.neonCyan.hex, 0.85));
  L.box(0, 1.96, 0.05, 0.44, 0.05, 0.32, glow(NEON.neonTeal.hex, 1.0));
}

function robotPod(L: Local): void {
  const shell = plain(C.pod, 0.3);
  L.box(0, 0, 0, 1.7, 0.12, 1.1, plain(C.metal, 0.5));
  L.box(0, 0.12, 0.25, 1.6, 0.9, 0.5, shell);
  const q = L.at(0, 1.02, 0.25);
  L.g.place(UNIT_DOME, q[0], q[1], q[2], 0.8, 0.35, 0.25, L.p.yaw, shell);
  L.box(0, 0.13, -0.05, 1.62, 0.04, 0.12, glow(NEON.neonTeal.hex, 0.9));
  for (const x of [-0.42, 0.42]) {
    L.box(x, 0.12, -0.18, 0.52, 0.45, 0.6, plain(C.robot, 0.5));
    L.box(x, 0.45, -0.49, 0.32, 0.05, 0.02, glow(NEON.neonCyan.hex, 1.0));
  }
}

function mobility(L: Local, seed: number): void {
  const rng = createRng(seed);
  const metal = plain(C.metal, 0.4);
  L.box(0, 0, 0.35, 4, 0.12, 0.2, metal);
  L.box(0, 0.12, 0.35, 4, 0.03, 0.08, glow(NEON.neonTeal.hex, 0.8));
  const n = rng.int(3, 6);
  const body = [C.scooterGreen, C.scooterOrange, C.scooterWhite];
  for (let k = 0; k < n; k++) {
    const x = -1.6 + k * 0.7;
    const st = plain(body[rng.int(0, body.length - 1)] ?? C.scooterWhite, 0.45);
    L.box(x, 0.08, -0.1, 0.24, 0.08, 0.95, st);
    L.box(x, 0.14, 0.28, 0.08, 1.0, 0.08, st);
    L.box(x, 1.12, 0.28, 0.45, 0.04, 0.05, plain(C.metal, 0.4));
  }
}

function subway(L: Local, seed: number): void {
  const rng = createRng(seed);
  const wall = plain(C.subwayWall, 0.7);
  const frame = plain(C.metal, 0.35);
  const glass = plain(C.glass, 0.1);
  const W = SUB_W;
  const D = SUB_D;
  for (const sx of [-1, 1]) L.box((sx * (W - 0.2)) / 2, 0, 0, 0.2, 1.05, D, wall);
  L.box(0, 0, D / 2 - 0.1, W, 1.05, 0.2, wall);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1])
      L.box((sx * (W - 0.2)) / 2, 1.05, (sz * (D - 0.3)) / 2, 0.1, 1.55, 0.1, frame);
  }
  L.box(0, 2.6, 0, W + 0.2, 0.08, D + 0.2, glass);
  L.box(0, 2.56, -D / 2 - 0.05, W + 0.2, 0.12, 0.06, glow(NEON.neonWhite.hex, 0.7));
  const steps = 6;
  for (let k = 0; k < steps; k++) {
    const t = k / steps;
    const st = plain(C.subwayStep, 0.8 - t * 0.3);
    st.color.multiplyScalar(1 - t * 0.85);
    L.box(0, 0.005 + 0.001 * k, -D / 2 + 0.6 + k * 0.85, W - 0.45, 0.01, 0.85, st);
  }
  const line = rng.pick([
    NEON.neonTeal.hex,
    NEON.neonOrange.hex,
    NEON.neonAmber.hex,
    NEON.neonCyan.hex,
  ]);
  const top = SIGN.y + SIGN.h / 2;
  L.box(SIGN.lx, 0, SIGN.lz, 0.1, top + 0.08, 0.1, frame);
  L.box(SIGN.lx, SIGN.y - SIGN.h / 2 - 0.04, SIGN.lz, SIGN.t, SIGN.h + 0.08, SIGN.w + 0.08, frame);
  L.box(SIGN.lx, top + 0.04, SIGN.lz, SIGN.t + 0.02, 0.06, SIGN.w + 0.08, glow(line, 1.1));
}

export function streetProp(g: GeoBuilder, p: StreetProp): void {
  const L = new Local(g, p);
  if (p.kind === 'bench') bench(L);
  else if (p.kind === 'vending') vending(L, p.seed);
  else if (p.kind === 'kiosk') kiosk(L);
  else if (p.kind === 'robotPod') robotPod(L);
  else if (p.kind === 'mobility') mobility(L, p.seed);
  else subway(L, p.seed);
}
