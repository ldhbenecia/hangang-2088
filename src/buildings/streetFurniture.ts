import { createRng } from '../core/random';
import { NEON } from '../core/palette';
import type { Layout } from '../city/types';
import { UNIT_DOME, type GeoBuilder, type V3 } from './builder';
import type { ChunkLods } from './chunkLod';
import { PROP_STREET as C } from './colors';
import { glow, plain } from './shapes';
import { alleyRetaining, stair } from './street';
import { SIGN, SUB_D, SUB_W, planStreetProps, type StreetProp } from './streetProps';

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

export function addStreetFurniture(L: Layout, addLod0: ChunkLods['addLod0']): void {
  for (const p of planStreetProps(L)) addLod0(p.x, p.z, (b) => streetProp(b, p));
  for (const r of L.roads) {
    const mx = (r.a.x + r.b.x) / 2;
    const mz = (r.a.z + r.b.z) / 2;
    if (r.kind === 'stair') addLod0(mx, mz, (b) => stair(b, r));
    else if (r.district === 'hillside' && r.kind === 'alley')
      addLod0(mx, mz, (b) => alleyRetaining(b, r));
  }
}
