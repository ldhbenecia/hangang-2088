import { createRng } from '../core/random';
import { NEON } from '../core/palette';
import { districtAt, isUnbuilt } from '../city/layout';
import type { Layout } from '../city/types';
import { UNIT_DOME, type GeoBuilder, type V3 } from './builder';
import type { ChunkLods } from './chunkLod';
import { PROP_STREET as C } from './colors';
import { glow, plain } from './shapes';
import { alleyRetaining, stair } from './street';
import { SIDEWALK_H } from './roads';
import { Kit, METAL, TACTILE } from './streetKit';
import { lampDetails } from './streetLamps';
import { riverDetails } from './riverNear';
import type { NearItem } from './streetNear';
import { bandDetails, planPlanters, planterBody } from './streetBand';
import { planUtility, poleBody, utilityDetails } from './streetWires';
import { SIGN, SUB_D, SUB_W, planStreetProps, type StreetProp } from './streetProps';
import { stallDetails } from './streetStalls';

// 거리 소품과 계단의 형태. 자리(streetProps.ts)는 부팅에 필요하지만 형태는 첫 프레임 뒤에 근경 청크에 붙인다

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

const DARK = plain(C.kiosk, 0.35);
const VEND_W = 0.82;
const VEND_BODY = [C.vendRed, C.vendBlue, C.vendWhite];
const DRINKS = [
  NEON.neonRed.hex,
  NEON.neonAmber.hex,
  NEON.neonTeal.hex,
  NEON.neonOrange.hex,
  NEON.neonWhite.hex,
  NEON.neonCyan.hex,
];

// 몸통과 디테일이 같은 난수에서 대수와 색을 뽑아야 서로 맞는다
function vendingUnits(seed: number): { x: number; hex: number }[] {
  const rng = createRng(seed);
  const n = rng.int(2, 3);
  return Array.from({ length: n }, (_, k) => ({
    x: (k - (n - 1) / 2) * VEND_W,
    hex: VEND_BODY[rng.int(0, VEND_BODY.length - 1)] ?? C.vendWhite,
  }));
}

function vending(K: Kit, seed: number): void {
  for (const { x, hex } of vendingUnits(seed)) {
    K.box(x, -0.2, 0.05, 0.72, 0.3, 0.68, DARK); // 받침은 땅 밑까지 내려 떠 보이지 않게 한다
    K.box(x, 0.1, 0.05, 0.79, 1.78, 0.76, plain(hex, 0.45));
    K.panel(x + 0.07, 0.72, -0.334, 0.54, 0.96, glow(NEON.neonWhite.hex, 0.4));
  }
}

function vendingNear(K: Kit, seed: number): void {
  const rng = createRng(seed ^ 0x51ed27);
  const chrome = plain(C.robot, 0.25);
  for (const { x } of vendingUnits(seed)) {
    const wx = x + 0.07;
    for (const sx of [-1, 1]) K.box(wx + sx * 0.285, 0.7, -0.345, 0.03, 1, 0.05, DARK);
    for (const y of [0.7, 1.68]) K.box(wx, y, -0.345, 0.6, 0.03, 0.05, DARK);
    for (let r = 0; r < 4; r++) {
      const y = 0.75 + r * 0.235;
      K.panel(wx, y - 0.016, -0.342, 0.54, 0.035, DARK); // 가격표 줄
      const hex = rng.int(0, DRINKS.length - 1);
      for (let k = 0; k < 7; k++) {
        const bx = wx - 0.231 + k * 0.077;
        const drink = DRINKS[(hex + (k >> 1)) % DRINKS.length] ?? NEON.neonWhite.hex;
        K.panel(bx, y + 0.025, -0.34, 0.052, 0.13, glow(drink, 0.55));
        K.panel(bx, y + 0.155, -0.34, 0.024, 0.03, chrome);
        K.panel(bx, y - 0.008, -0.344, 0.03, 0.016, glow(NEON.neonTeal.hex, 0.8));
      }
    }
    const px = x - 0.3;
    K.panel(px, 0.95, -0.338, 0.13, 0.62, DARK);
    K.panel(px, 1.36, -0.342, 0.1, 0.15, glow(NEON.neonCyan.hex, 0.9)); // 결제 화면
    K.panel(px, 1.24, -0.342, 0.07, 0.012, chrome);
    K.panel(px, 1.06, -0.342, 0.08, 0.08, glow(NEON.neonAmber.hex, 0.5));
    K.box(x, 0.32, -0.34, 0.6, 0.24, 0.04, DARK); // 상품 나오는 곳
    K.panel(x, 0.36, -0.364, 0.52, 0.15, plain(0x0a0c0e, 0.2));
    K.box(x, 0.54, -0.35, 0.62, 0.025, 0.07, chrome);
    K.panel(x, 1.74, -0.336, 0.72, 0.07, glow(NEON.neonWhite.hex, 0.55));
  }
}

const EAVE = { front: 3.0, back: 2.6 }; // m, 지붕은 차도 쪽으로 들린다
const roofY = (z: number): number =>
  EAVE.back + ((EAVE.front - EAVE.back) * (SUB_D / 2 - z)) / SUB_D;

// 땅에 구멍을 낼 수 없어 옆과 뒤를 막고, 바닥을 안쪽으로 갈수록 검게 칠해 내려가는 계단으로 읽히게 한다
function subway(K: Kit, seed: number): void {
  const stone = plain(C.subwayWall, 0.7);
  const pane = plain(C.glass, 0.12);
  const hw = SUB_W / 2;
  const hd = SUB_D / 2;
  for (const sx of [-1, 1]) {
    K.box(sx * (hw - 0.1), -0.2, 0, 0.2, 1.1, SUB_D, stone);
    for (const f of [1, -1]) {
      const x = sx * (hw - 0.1) + f * sx * 0.03;
      const a: V3 = [x, 0.9, -hd + 0.1];
      const b: V3 = [x, 0.9, hd - 0.1];
      const c: V3 = [x, roofY(hd), hd - 0.1];
      const d: V3 = [x, roofY(-hd), -hd + 0.1];
      const n: V3 = [f * sx, 0, 0];
      if (f * sx > 0) K.quad(b, a, d, c, n, pane);
      else K.quad(a, b, c, d, n, pane);
    }
  }
  K.box(0, -0.2, hd - 0.1, SUB_W, EAVE.back + 0.2, 0.16, pane);
  const o = 0.12;
  const [x0, x1, z0, z1] = [-hw - o, hw + o, -hd - 0.5, hd + o];
  const [yf, yb] = [roofY(z0), roofY(z1)];
  const top = plain(C.pod, 0.35);
  const t = 0.12;
  K.quad([x0, yb + t, z1], [x1, yb + t, z1], [x1, yf + t, z0], [x0, yf + t, z0], [0, 1, 0], top);
  K.quad([x0, yf, z0], [x1, yf, z0], [x1, yb, z1], [x0, yb, z1], [0, -1, 0], DARK);
  K.quad([x1, yf, z0], [x0, yf, z0], [x0, yf + t, z0], [x1, yf + t, z0], [0, 0, -1], top);
  K.quad([x0, yb, z1], [x1, yb, z1], [x1, yb + t, z1], [x0, yb + t, z1], [0, 0, 1], top);
  K.quad([x1, yb, z1], [x1, yf, z0], [x1, yf + t, z0], [x1, yb + t, z1], [1, 0, 0], top);
  K.quad([x0, yf, z0], [x0, yb, z1], [x0, yb + t, z1], [x0, yf + t, z0], [-1, 0, 0], top);
  K.mat(0, 0.012, -hd + 0.65, SUB_W - 0.4, 1.3, stone);
  const steps = 7;
  const run = (SUB_D - 1.4) / steps;
  for (let k = 0; k < steps; k++) {
    const st = plain(C.subwayStep, 0.95);
    st.color.multiplyScalar(0.55 * 0.5 ** k);
    K.mat(0, 0.012, -hd + 1.3 + run * (k + 0.5), SUB_W - 0.4, run, st);
  }
  const line = lineHex(seed);
  const head = SIGN.y + SIGN.h / 2;
  K.box(SIGN.lx, -0.2, SIGN.lz, 0.1, head + 0.28, 0.1, METAL);
  K.box(SIGN.lx, SIGN.y - SIGN.h / 2 - 0.04, SIGN.lz, SIGN.t, SIGN.h + 0.08, SIGN.w + 0.08, METAL);
  K.box(SIGN.lx, head + 0.04, SIGN.lz, SIGN.t + 0.02, 0.06, SIGN.w + 0.08, glow(line, 1.1));
  K.panel(0, EAVE.front - 0.16, -hd - 0.02, SUB_W - 0.1, 0.1, glow(line, 0.9));
}

const lineHex = (seed: number): number =>
  createRng(seed).pick([
    NEON.neonTeal.hex,
    NEON.neonOrange.hex,
    NEON.neonAmber.hex,
    NEON.neonCyan.hex,
  ]);

function subwayNear(K: Kit): void {
  const hw = SUB_W / 2;
  const hd = SUB_D / 2;
  const rail = plain(C.robot, 0.3);
  for (const sx of [-1, 1]) {
    for (let k = 0; k <= 4; k++) {
      const z = -hd + 0.1 + ((SUB_D - 0.2) * k) / 4;
      K.box(sx * (hw - 0.1), 0.9, z, 0.12, roofY(z) - 0.9, 0.06, METAL); // 유리 창살
    }
    K.box(sx * (hw - 0.1), 0.9, 0, 0.24, 0.05, SUB_D, METAL);
  }
  for (const x of [-hw + 0.3, hw - 0.3]) {
    const a = K.at(x, 0.95, -hd + 0.5);
    const b = K.at(x, 0.02, -hd + 2.6);
    K.g.beam(a, b, 0.05, 0.05, [0, 1, 0], rail); // 난간이 바닥 쪽으로 내려가 계단의 기울기를 보인다
    K.box(x, 0, -hd + 0.5, 0.05, 0.95, 0.05, rail);
  }
  K.mat(0, 0.018, -hd + 1.12, SUB_W - 0.4, 0.3, TACTILE);
  for (let k = 0; k < 4; k++) K.mat(0, 0.016, -hd + 1.33 + k * 0.657, SUB_W - 0.4, 0.05, TACTILE); // 계단코
  for (const x of [-0.8, 0.8])
    K.box(x, EAVE.back - 0.02, 0.2, 0.08, 0.03, 3.6, glow(NEON.neonWhite.hex, 0.9));
}

function busStopNear(K: Kit, seed: number): void {
  const rng = createRng(seed ^ 0x3c6ef3);
  for (let k = 0; k <= 4; k++) K.box(-1.9 + k * 0.95, 0, 0.85, 0.05, 2.5, 0.05, METAL);
  for (const y of [0.3, 1.0, 2.4]) K.box(0, y, 0.85, 3.85, 0.05, 0.06, METAL);
  K.panel(0, 0.36, 0.84, 3.8, 0.62, plain(C.pod, 0.5)); // 아래 칸만 불투명한 판, 위는 비워 유리로 읽힌다
  const wood = plain(C.benchWood, 0.7);
  for (let k = 0; k < 4; k++) K.box(0, 0.54, 0.36 + k * 0.12, 2.6, 0.04, 0.09, wood);
  for (const x of [-1.1, 1.1]) K.box(x, 0, 0.55, 0.08, 0.5, 0.36, METAL);
  K.box(-0.9, 1.5, 0.78, 1.5, 0.74, 0.08, DARK);
  K.panel(-0.9, 1.54, 0.735, 1.42, 0.66, plain(0x07090b, 0.25));
  for (let r = 0; r < 3; r++) {
    const y = 2.0 - r * 0.215;
    const bus = String(rng.int(1, 7) * 100 + rng.int(0, 99));
    K.text(-0.26, y, 0.73, 0.018, bus, glow(NEON.neonCyan.hex, 1.3));
    K.text(-1.12, y, 0.73, 0.018, `${rng.int(1, 9)}분`, glow(NEON.neonAmber.hex, 1.3));
  }
  K.mat(0, 0.014, -1.05, 4, 0.3, TACTILE);
  K.panel(0, 2.5, -0.76, 4.1, 0.09, glow(NEON.neonTeal.hex, 0.8));
  for (const x of [-1.3, 0, 1.3]) K.mat(x, 2.625, 0.1, 1.2, 1.4, plain(0x101a2c, 0.2)); // 태양광 판
}

export function streetProp(g: GeoBuilder, p: StreetProp): void {
  const L = new Local(g, p);
  const K = new Kit(g, p);
  if (p.kind === 'bench') bench(L);
  else if (p.kind === 'vending') vending(K, p.seed);
  else if (p.kind === 'kiosk') kiosk(L);
  else if (p.kind === 'robotPod') robotPod(L);
  else if (p.kind === 'mobility') mobility(L, p.seed);
  else subway(K, p.seed);
}

// 90 m 안에서만 그리는 디테일
export function nearDetails(L: Layout): NearItem[] {
  const out: NearItem[] = [
    ...lampDetails(L),
    ...utilityDetails(planUtility(L)),
    ...bandDetails(planPlanters(L)),
    ...stallDetails(L),
    ...riverDetails(L),
  ];
  for (const p of planStreetProps(L)) {
    if (p.kind === 'vending') out.push({ ...p, emit: (g) => vendingNear(new Kit(g, p), p.seed) });
    else if (p.kind === 'subway') out.push({ ...p, emit: (g) => subwayNear(new Kit(g, p)) });
  }
  for (const s of L.slots) {
    if (s.kind !== 'busStop' || isUnbuilt(districtAt(s.x, s.z))) continue; // neon/streetPlan.ts와 같은 조건
    const spot = { x: s.x, y: s.y + SIDEWALK_H, z: s.z, yaw: s.rotY };
    out.push({ ...spot, emit: (g) => busStopNear(new Kit(g, spot), s.seed) });
  }
  return out;
}

export function addStreetFurniture(L: Layout, addLod0: ChunkLods['addLod0']): void {
  for (const p of planStreetProps(L)) addLod0(p.x, p.z, (b) => streetProp(b, p));
  for (const p of planPlanters(L)) addLod0(p.x, p.z, (b) => planterBody(new Kit(b, p), p));
  for (const p of planUtility(L)) addLod0(p.x, p.z, (b) => poleBody(new Kit(b, p), p));
  for (const r of L.roads) {
    const mx = (r.a.x + r.b.x) / 2;
    const mz = (r.a.z + r.b.z) / 2;
    if (r.kind === 'stair') addLod0(mx, mz, (b) => stair(b, r));
    else if (r.district === 'hillside' && r.kind === 'alley')
      addLod0(mx, mz, (b) => alleyRetaining(b, r));
  }
}
