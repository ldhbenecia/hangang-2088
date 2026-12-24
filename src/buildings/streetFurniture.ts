import { createRng } from '../core/random';
import { NEON } from '../core/palette';
import { districtAt, isUnbuilt } from '../city/layout';
import type { Layout } from '../city/types';
import type { GeoBuilder, Style, V3 } from './builder';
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
import { SIGN, SUB_D, SUB_W, planStreetProps, type PropKind, type StreetProp } from './streetProps';
import { stallDetails } from './streetStalls';

// 거리 소품과 계단의 형태. 자리(streetProps.ts)는 부팅에 필요하지만 형태는 첫 프레임 뒤에 근경 청크에 붙인다

const DARK = plain(C.kiosk, 0.35);
const WOOD = plain(C.benchWood, 0.7);
const SHELL = plain(C.pod, 0.3);
const RUBBER = plain(0x121416, 0.9);
const CHROME = plain(C.robot, 0.25);
const TEAL = glow(NEON.neonTeal.hex, 0.9);

type WheelSide = -1 | 0 | 1; // 옆면을 그릴 쪽. 0은 양쪽

// 축이 로컬 x인 바퀴. (y, z)가 중심
function wheel(
  K: Kit,
  x: number,
  y: number,
  z: number,
  r: number,
  w: number,
  side: WheelSide,
): void {
  const n = 8;
  const pt = (k: number, at: number, rad = r): V3 => {
    const a = (k / n) * Math.PI * 2;
    return [x + at, y + Math.sin(a) * rad, z - Math.cos(a) * rad];
  };
  const h = w / 2;
  for (let k = 0; k < n; k++) {
    const m = ((k + 0.5) / n) * Math.PI * 2;
    if (Math.sin(m) < -0.5) continue; // 땅에 가린 쪽
    K.quad(
      pt(k, -h),
      pt(k, h),
      pt(k + 1, h),
      pt(k + 1, -h),
      [0, Math.sin(m), -Math.cos(m)],
      RUBBER,
    );
  }
  for (const f of [1, -1] as const) {
    if (side === -f) continue;
    const face = (at: number, rad: number, step: number, st: Style): void => {
      for (let k = step; k + step < n; k += 2 * step) {
        const [p, q] = f > 0 ? [k, k + 2 * step] : [k + 2 * step, k];
        K.quad(
          pt(0, f * at, rad),
          pt(p, f * at, rad),
          pt(k + step, f * at, rad),
          pt(q, f * at, rad),
          [f, 0, 0],
          st,
        );
      }
    };
    face(h, r, 1, RUBBER);
    if (side === 0) face(h + 0.004, r * 0.4, 2, METAL);
  }
}

function bench(K: Kit): void {
  for (const z of [-0.17, -0.02, 0.13]) K.box(0, 0.42, z, 1.8, 0.045, 0.125, WOOD);
  for (const y of [0.58, 0.74]) K.box(0, y, 0.23, 1.8, 0.12, 0.035, WOOD);
  for (const x of [-0.75, 0.75]) {
    K.box(x, 0, 0, 0.06, 0.42, 0.42, METAL);
    K.box(x, 0.42, 0.26, 0.06, 0.46, 0.04, METAL);
  }
}

function benchNear(K: Kit): void {
  for (const x of [-0.92, 0.92]) {
    K.box(x, 0.465, -0.17, 0.045, 0.19, 0.045, METAL);
    K.box(x, 0.65, 0, 0.055, 0.03, 0.42, METAL); // 팔걸이
  }
  for (const x of [-0.75, 0.75]) K.mat(x, 0.012, 0, 0.18, 0.52, DARK);
}

function kiosk(K: Kit): void {
  K.box(0, 0, 0.02, 0.56, 0.06, 0.44, METAL);
  K.box(0, 0.06, 0.05, 0.42, 1.86, 0.22, DARK);
  K.panel(0, 0.95, -0.075, 0.34, 0.72, glow(NEON.neonCyan.hex, 0.28));
  K.box(0, 1.92, 0.02, 0.48, 0.05, 0.34, SHELL);
  K.panel(0, 1.93, -0.152, 0.46, 0.03, TEAL);
}

// 화면 속 지도: 길 두 줄, 물길, 지금 자리. 아래는 버튼과 카드 단말
function kioskNear(K: Kit, seed: number): void {
  const rng = createRng(seed ^ 0x2f6e2b);
  const line = glow(NEON.neonWhite.hex, 0.55);
  for (const x of [-0.182, 0.182]) K.panel(x, 0.93, -0.078, 0.025, 0.76, CHROME);
  for (const y of [0.93, 1.67]) K.panel(0, y, -0.079, 0.39, 0.025, CHROME);
  const z = -0.08;
  for (let k = 0; k < 3; k++) K.panel(0, 1.2 + k * 0.13 + rng.next() * 0.04, z, 0.32, 0.01, line);
  for (const x of [-0.1, 0.03, 0.12]) K.panel(x, 1.17, z, 0.01, 0.46, line);
  K.panel(-0.02, 1.33, z - 0.002, 0.32, 0.035, glow(0x2a78c8, 0.7));
  K.panel(rng.range(-0.1, 0.1), 1.4, z - 0.004, 0.04, 0.04, glow(NEON.neonRed.hex, 1));
  for (let k = 0; k < 4; k++)
    K.panel(-0.12 + k * 0.08, 0.99, z, 0.06, 0.09, glow(DRINKS[k] ?? NEON.neonWhite.hex, 0.5));
  K.box(0, 0.76, -0.1, 0.3, 0.03, 0.1, CHROME);
  K.panel(0.08, 0.6, -0.065, 0.12, 0.1, CHROME);
  K.panel(-0.08, 0.63, -0.065, 0.1, 0.02, TEAL);
  K.box(0, 1.97, 0.02, 0.08, 0.06, 0.08, DARK); // 카메라
  for (let k = 0; k < 5; k++) K.panel(0, 0.2 + k * 0.05, -0.065, 0.26, 0.018, METAL); // 통풍구
}

const POD_X = [-0.42, 0.42] as const;

function robotPod(K: Kit): void {
  K.box(0, 0, 0, 1.8, 0.1, 1.15, METAL);
  K.box(0, 0.1, 0.38, 1.7, 1.5, 0.22, SHELL);
  K.box(0, 1.6, 0.08, 1.8, 0.07, 0.95, SHELL); // 비를 막는 처마
  K.panel(0, 1.605, -0.4, 1.7, 0.05, TEAL);
  for (const x of POD_X) {
    K.box(x, 0.24, -0.14, 0.5, 0.36, 0.62, plain(C.robot, 0.45));
    K.box(x, 0.6, -0.12, 0.42, 0.06, 0.52, SHELL);
  }
}

function robotPodNear(K: Kit, seed: number): void {
  const rng = createRng(seed ^ 0x6b43a9);
  for (const x of POD_X) {
    for (const sx of [-1, 1] as const)
      for (const z of [-0.33, 0.05]) wheel(K, x + sx * 0.24, 0.2, z, 0.1, 0.06, sx);
    K.panel(x, 0.42, -0.452, 0.34, 0.12, DARK);
    for (const sx of [-0.08, 0.08])
      K.panel(x + sx, 0.46, -0.455, 0.05, 0.04, glow(NEON.neonCyan.hex, 1));
    K.panel(x, 0.3, -0.452, 0.4, 0.025, TEAL);
    K.mat(x, 0.665, -0.12, 0.1, 0.1, CHROME); // 짐칸 손잡이
    K.panel(x, 0.75, 0.262, 0.14, 0.14, CHROME); // 충전 단자
    K.panel(x, 0.95, 0.265, 0.5, 0.36, DARK);
    const full = rng.range(0.12, 0.44);
    K.panel(x, 1.12, 0.262, 0.44, 0.06, plain(C.metal, 0.5));
    K.panel(x + (0.44 - full) / 2, 1.12, 0.26, full, 0.06, glow(NEON.neonTeal.hex, 1)); // 충전량
    K.panel(x, 1.02, 0.262, 0.3, 0.02, glow(NEON.neonWhite.hex, 0.5));
  }
  for (const x of [-0.87, 0.87]) K.box(x, 0.1, -0.36, 0.04, 1.5, 0.04, METAL);
  for (const x of POD_X) K.panel(x, 1.5, 0.262, 0.5, 0.04, glow(NEON.neonWhite.hex, 0.9));
  for (let k = 0; k < 6; k++) K.mat(-0.75 + k * 0.3, 0.104, -0.5, 0.15, 0.08, plain(0xa08018, 0.8));
}

const SCOOTERS = [C.scooterGreen, C.scooterOrange, C.scooterWhite];

// 몸통과 디테일이 같은 난수에서 대수와 색을 뽑는다
function scooters(seed: number): { x: number; st: Style }[] {
  const rng = createRng(seed);
  return Array.from({ length: rng.int(3, 6) }, (_, k) => ({
    x: -1.6 + k * 0.7,
    st: plain(SCOOTERS[rng.int(0, SCOOTERS.length - 1)] ?? C.scooterWhite, 0.45),
  }));
}

function mobility(K: Kit, seed: number): void {
  K.box(0, 0, 0.46, 4, 0.1, 0.16, METAL);
  K.box(0, 0.1, 0.46, 4, 0.025, 0.06, glow(NEON.neonTeal.hex, 0.8));
  for (const { x, st } of scooters(seed)) {
    K.box(x, 0.12, -0.1, 0.17, 0.06, 0.72, st);
    K.g.beam(K.at(x, 0.14, 0.24), K.at(x, 1.1, 0.12), 0.06, 0.06, [0, 1, 0], st);
    K.box(x, 1.08, 0.11, 0.46, 0.035, 0.035, METAL);
  }
}

function mobilityNear(K: Kit, seed: number): void {
  for (const { x } of scooters(seed)) {
    for (const z of [0.3, -0.5]) wheel(K, x, 0.11, z, 0.11, 0.045, 0);
    K.mat(x, 0.184, -0.1, 0.13, 0.6, RUBBER);
    for (const sx of [-0.19, 0.19]) K.panel(x + sx, 1.075, 0.09, 0.1, 0.045, RUBBER);
    K.mat(x, 1.12, 0.11, 0.08, 0.05, glow(NEON.neonCyan.hex, 0.8));
    K.panel(x, 0.135, -0.464, 0.07, 0.03, glow(NEON.neonRed.hex, 0.8));
    K.box(x, 0.1, 0.42, 0.09, 0.28, 0.06, DARK); // 거치대 잠금쇠
  }
  K.box(2.02, 0, 0.46, 0.12, 1.5, 0.1, DARK);
  K.panel(2.02, 1.05, 0.408, 0.09, 0.3, glow(NEON.neonTeal.hex, 0.6));
}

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
    for (const y of [0.7, 1.68]) K.panel(wx, y, -0.369, 0.54, 0.03, DARK);
    for (let r = 0; r < 4; r++) {
      const y = 0.75 + r * 0.235;
      K.panel(wx, y - 0.016, -0.342, 0.54, 0.035, DARK); // 가격표 줄
      K.panel(wx, y - 0.006, -0.344, 0.5, 0.012, glow(NEON.neonTeal.hex, 0.6)); // 단추 줄
      const hex = rng.int(0, DRINKS.length - 1);
      for (let k = 0; k < 7; k++) {
        const bx = wx - 0.231 + k * 0.077;
        const drink = DRINKS[(hex + (k >> 1)) % DRINKS.length] ?? NEON.neonWhite.hex;
        K.panel(bx, y + 0.025, -0.34, 0.052, 0.13, glow(drink, 0.55));
        K.panel(bx, y + 0.155, -0.34, 0.024, 0.03, chrome);
      }
    }
    const px = x - 0.3;
    K.panel(px, 0.95, -0.338, 0.13, 0.62, DARK);
    K.panel(px, 1.36, -0.342, 0.1, 0.15, glow(NEON.neonCyan.hex, 0.9)); // 결제 화면
    K.panel(px, 1.24, -0.342, 0.07, 0.012, chrome);
    K.panel(px, 1.06, -0.342, 0.08, 0.08, glow(NEON.neonAmber.hex, 0.5));
    K.box(x, 0.32, -0.34, 0.6, 0.24, 0.04, DARK); // 상품 나오는 곳
    K.panel(x, 0.36, -0.364, 0.52, 0.15, plain(0x0a0c0e, 0.2));
    K.panel(x, 0.54, -0.366, 0.6, 0.025, chrome);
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
    K.box(sx * (hw - 0.1), -0.5, 0, 0.2, 1.4, SUB_D, stone); // 비탈에서 한쪽이 뜨지 않게 묻는다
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
  K.box(0, -0.5, hd - 0.1, SUB_W, EAVE.back + 0.5, 0.16, pane);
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
  const K = new Kit(g, p);
  if (p.kind === 'bench') bench(K);
  else if (p.kind === 'vending') vending(K, p.seed);
  else if (p.kind === 'kiosk') kiosk(K);
  else if (p.kind === 'robotPod') robotPod(K);
  else if (p.kind === 'mobility') mobility(K, p.seed);
  else subway(K, p.seed);
}

const NEAR: Readonly<Record<PropKind, (K: Kit, seed: number) => void>> = {
  subway: subwayNear,
  vending: vendingNear,
  kiosk: kioskNear,
  bench: benchNear,
  robotPod: robotPodNear,
  mobility: mobilityNear,
};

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
    const near = NEAR[p.kind];
    out.push({ ...p, emit: (g) => near(new Kit(g, p), p.seed) });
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
