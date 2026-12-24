import { NEON, TERRAIN_COLORS } from '../core/palette';
import { createRng, type Rng } from '../core/random';
import { terrainHeight } from '../city/mountains';
import type { Block, Layout } from '../city/types';
import { UNIT_CYL8, type GeoBuilder, type Style, type V3 } from './builder';
import { PLAZA, PROP, ROAD } from './colors';
import { seeded01 } from './params';
import { SIDEWALK_H } from './roads';
import { glow, plain, toWorldP } from './shapes';
import { tree } from './trees';

// 빈터(Block.open)를 구역 성격에 맞는 광장으로 채운다. 바닥 포장과 인도 테두리는 roads.ts의 보도 슬래브가 깐다
type PlazaKind = 'park' | 'linear' | 'sunken' | 'media' | 'market';

interface Plaza {
  block: number;
  kind: PlazaKind;
  seed: number;
}

const EDGE = 2.5; // m, 가장자리에 남기는 보도 띠

const LINEAR_RATIO = 2.5; // 긴 변 / 짧은 변. 이 이상인 녹지 띠는 선형 공원

function plazaKind(b: Block, seed: number): PlazaKind {
  const short = Math.min(b.w, b.d);
  const long = Math.max(b.w, b.d) / short >= LINEAR_RATIO;
  switch (b.district) {
    case 'apartment':
    case 'hillside':
    case 'campus':
    case 'industrial': // 공장이 떠난 빈 블록은 풀이 자란 공터
      return long ? 'linear' : 'park';
    case 'sangga':
    case 'oldtown':
      return seed < 0.6 ? 'market' : 'media';
    case 'midtown':
    case 'core':
    case 'megacore':
      return short >= 40 && seed < 0.65 ? 'sunken' : 'media';
    default:
      return 'media';
  }
}

export function planPlazas(L: Layout): Plaza[] {
  return L.blocks
    .filter((b) => b.open && Math.min(b.w, b.d) >= 8)
    .map((b) => {
      const seed = seeded01(b.id * 7919 + 17);
      return { block: b.id, kind: plazaKind(b, seed), seed };
    });
}

export type Layer = 'far' | 'near'; // far: 먼 칸 메시(포장, 잔디, 물, 발광 조형물), near: 청크 LOD0(나무, 소품)

export interface Site {
  g: GeoBuilder;
  b: Block;
  rng: Rng;
  mode: Layer; // 이번에 그리는 쪽
  layer: Layer; // 지금 부르는 도형이 속한 쪽. 다르면 건너뛰되 rng는 똑같이 소비해 두 쪽 배치가 맞는다
  hw: number; // 안쪽 반폭(로컬 x)
  hd: number;
  at(lx: number, lz: number): { x: number; y: number; z: number };
  box(lx: number, lz: number, w: number, h: number, d: number, s: Style, dy?: number): void;
}

export function site(g: GeoBuilder, b: Block, seed: number, mode: Layer): Site {
  const at = (lx: number, lz: number): { x: number; y: number; z: number } => {
    const p = toWorldP(b.x, b.z, b.rotY, lx, lz);
    return { x: p.x, y: terrainHeight(p.x, p.z) + SIDEWALK_H, z: p.z };
  };
  return {
    g,
    b,
    rng: createRng(Math.floor(seed * 0x7fffffff) + b.id),
    mode,
    layer: 'far',
    hw: b.w / 2 - EDGE,
    hd: b.d / 2 - EDGE,
    at,
    box(lx, lz, w, h, d, s, dy = 0) {
      if (this.layer !== mode) return;
      const p = at(lx, lz);
      g.box(p.x, p.y + dy, p.z, w, h, d, b.rotY, s);
    },
  };
}

export function plant(S: Site, lx: number, lz: number, dy = 0, base = true): void {
  const seed = S.rng.int(0, 1e6);
  if (S.mode !== 'near') return;
  const p = S.at(lx, lz);
  tree(S.g, { kind: 'tree', x: p.x, y: p.y + dy, z: p.z, rotY: S.b.rotY, seed }, { base }); // 잔디와 화단 위 나무는 보호대 없이
}

export function lamp(S: Site, lx: number, lz: number, hex: number = NEON.windowWarm.hex): void {
  S.layer = 'near';
  S.box(lx, lz, 0.18, 4, 0.18, plain(PROP.pole, 0.5));
  S.box(lx, lz, 0.6, 0.25, 0.6, glow(hex, 2), 4);
}

export function bench(S: Site, lx: number, lz: number, alongX: boolean): void {
  const wood = plain(PLAZA.bench, 0.8);
  S.layer = 'near';
  S.box(lx, lz, alongX ? 1.8 : 0.5, 0.45, alongX ? 0.5 : 1.8, wood);
}

// 공원: 잔디, 십자 길, 나무, 놀이터, 벤치, 가로등
function park(S: Site): void {
  const { hw, hd, rng } = S;
  const flat =
    Math.abs(S.at(-hw, -hd).y - S.at(hw, hd).y) < 0.3 &&
    Math.abs(S.at(hw, -hd).y - S.at(-hw, hd).y) < 0.3;
  const path = 3;
  S.layer = 'far';
  if (flat) {
    const lawn = plain(TERRAIN_COLORS.park, 0.95);
    for (const [sx, sz] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const) {
      const cx = (sx * (hw + path / 2)) / 2;
      const cz = (sz * (hd + path / 2)) / 2;
      S.box(cx, cz, hw - path / 2, 0.12, hd - path / 2, lawn);
    }
  }
  const play = Math.min(hw, hd) >= 9 && rng.next() < 0.75;
  const pq: [number, number] = [rng.next() < 0.5 ? -1 : 1, rng.next() < 0.5 ? -1 : 1];
  const big = flat && hw * hd > 900; // 큰 공원은 나무를 늘리지 않고 산책로 고리와 연못 같은 면으로 채운다
  if (big) {
    const walk = plain(PLAZA.walk, 0.85);
    const rx = hw * 0.62;
    const rz = hd * 0.62;
    for (const s2 of [-1, 1]) {
      S.box(0, s2 * rz, 2 * rx + 2.4, 0.16, 2.4, walk);
      S.box(s2 * rx, 0, 2.4, 0.16, 2 * rz - 2.4, walk);
    }
    const px = -pq[0] * hw * 0.5;
    const pz = -pq[1] * hd * 0.5;
    const pw = Math.min(hw * 0.55, 26);
    const pd = Math.min(hd * 0.4, 18);
    S.box(px, pz, pw + 1.6, 0.3, pd + 1.6, plain(PLAZA.stone, 0.8));
    S.box(px, pz, pw, 0.06, pd, plain(PLAZA.water, 0.05), 0.28); // 연못
  }
  const spacing = 11 + rng.next() * 3;
  const cells = Math.ceil((2 * hw - 3) / spacing) * Math.ceil((2 * hd - 3) / spacing);
  const keep = Math.min(0.8, 28 / Math.max(1, cells)); // 큰 블록도 나무 28그루 안팎으로 고르게
  for (let x = -hw + 2; x <= hw - 2; x += spacing) {
    for (let z = -hd + 2; z <= hd - 2; z += spacing) {
      const jx = x + rng.range(-1.5, 1.5);
      const jz = z + rng.range(-1.5, 1.5);
      if (Math.abs(jx) < path + 1 || Math.abs(jz) < path + 1) continue;
      if (
        play &&
        Math.sign(jx) === pq[0] &&
        Math.sign(jz) === pq[1] &&
        Math.abs(jx) < 14 &&
        Math.abs(jz) < 14
      )
        continue;
      const inPond = big && Math.sign(jx) === -pq[0] && Math.sign(jz) === -pq[1];
      if (rng.next() < keep && !inPond) plant(S, jx, jz, 0, !flat);
    }
  }
  if (play) playground(S, pq[0] * Math.min(hw / 2, 7), pq[1] * Math.min(hd / 2, 7));
  for (const s of [-1, 1]) {
    bench(S, s * Math.min(hw - 2, 6), path / 2 + 0.6, true);
    bench(S, path / 2 + 0.6, s * Math.min(hd - 2, 6), false);
    lamp(S, s * (hw - 1), 0);
    lamp(S, 0, s * (hd - 1));
  }
}

export function playground(S: Site, cx: number, cz: number): void {
  S.layer = 'near';
  const pad = plain(PLAZA.rubber[S.rng.int(0, 1)] ?? PLAZA.rubber[0], 0.9); // 고무 바닥
  const bright = PLAZA.play;
  const col = (i: number): Style =>
    plain(bright[(i + S.rng.int(0, 3)) % bright.length] ?? PLAZA.play[0], 0.6);
  S.box(cx, cz, 9, 0.1, 9, pad, 0.05);
  S.box(cx - 2.5, cz - 2, 2, 2.4, 2, col(0));
  S.box(cx - 2.5, cz - 2, 2.4, 0.3, 2.4, col(1), 2.4);
  S.box(cx - 2.5, cz + 0.4, 0.9, 0.2, 3.2, col(2), 1); // 미끄럼틀(경사 대신 낮은 판)
  for (const dx of [1.2, 3.8]) S.box(cx + dx, cz + 2, 0.15, 2.6, 0.15, col(3));
  S.box(cx + 2.5, cz + 2, 2.8, 0.15, 0.15, col(3), 2.6);
  for (const dx of [1.9, 3.1]) S.box(cx + dx, cz + 2, 0.5, 0.08, 0.3, col(1), 0.6);
  S.box(cx + 2.5, cz - 2.5, 2.4, 1.8, 0.12, col(2)); // 정글짐 판
}

// 선형 공원: 긴 축을 따라 가운데 산책로와 쉼터 마당, 양옆 잔디 띠와 가로수 줄
function linear(S: Site): void {
  const { hw, hd, rng } = S;
  const along = hw >= hd;
  const L = along ? hw : hd;
  const W = along ? hd : hw;
  const P = (u: number, v: number): [number, number] => (along ? [u, v] : [v, u]);
  const box = (u: number, v: number, lu: number, h: number, lv: number, st: Style): void => {
    const [x, z] = P(u, v);
    S.box(x, z, along ? lu : lv, h, along ? lv : lu, st);
  };
  const lawn = plain(TERRAIN_COLORS.park, 0.95);
  const walk = plain(PLAZA.walk, 0.85);
  const pathW = Math.min(4, W * 0.25);
  const sway = Math.min(W * 0.2, 5) * (rng.next() < 0.5 ? 1 : -1); // 길을 마당마다 좌우로 비켜 곧은 띠로 안 보이게
  const node = 26 + rng.next() * 10;
  const nodes: number[] = [];
  for (let u = -L + node / 2; u < L - node / 4; u += node) nodes.push(u);
  S.layer = 'far';
  box(0, -(W + pathW / 2) / 2, 2 * L, 0.12, W - pathW / 2, lawn);
  box(0, (W + pathW / 2) / 2, 2 * L, 0.12, W - pathW / 2, lawn);
  const pad = Math.min(W * 1.2, 12);
  const rests = nodes.filter((u) => u + node / 2 + pad / 2 <= L); // 끝 마디의 쉼터는 공원 밖 도로에 걸린다
  nodes.forEach((u, i) => {
    const v = i % 2 === 0 ? sway : -sway;
    const u1 = Math.min(u + node * 0.275, L);
    const u0 = u - node * 0.275;
    box((u0 + u1) / 2, v, u1 - u0, 0.16, pathW, walk);
    if (rests.includes(u)) box(u + node / 2, 0, pad, 0.15, pad, plain(PLAZA.stone, 0.8)); // 쉼터 마당
    const next = i % 2 === 0 ? -sway : sway;
    if (u + node < L) box(u + node * 0.5, (v + next) / 2, node * 0.5, 0.16, pathW, walk);
  });
  const rowV = W - 2;
  const step = 9 + rng.next() * 2;
  for (let u = -L + 3; u <= L - 3; u += step) {
    for (const sgn of [-1, 1]) {
      const [x, z] = P(u + rng.range(-1, 1), sgn * rowV);
      plant(S, x, z, 0, false);
    }
  }
  rests.forEach((u) => {
    const [bx, bz] = P(u + node / 2, Math.min(W * 0.6, 6) - 1);
    bench(S, bx, bz, along);
    if (u + node / 2 + 4 > L) return;
    const [lx, lz] = P(u + node / 2 + 4, -Math.min(W * 0.6, 6));
    lamp(S, lx, lz);
  });
}

// 선큰 광장: 테두리 단을 올리고 계단으로 내려가는 가운데 마당. 가운데는 물이나 나무 섬
function sunken(S: Site): void {
  const { hw, hd, rng } = S;
  const stone = plain(PLAZA.stone, 0.8);
  const step = plain(ROAD.curb, 0.8);
  const rim = 4;
  const H = 1.6;
  const ring = (inset: number, h: number, w: number, s: Style): void => {
    const ax = hw - inset - w / 2;
    const az = hd - inset - w / 2;
    for (const sz of [-1, 1]) S.box(0, sz * az, 2 * (hw - inset), h, w, s);
    for (const sx of [-1, 1]) S.box(sx * ax, 0, w, h, 2 * (hd - inset) - 2 * w, s);
  };
  S.layer = 'far';
  ring(0, H, rim, stone);
  ring(rim, H * 0.66, 1.4, step);
  ring(rim + 1.4, H * 0.33, 1.4, step);
  const inner = rim + 2.8;
  const edge = glow(rng.next() < 0.5 ? NEON.neonCyan.hex : NEON.neonAmber.hex, 1.6);
  for (const sz of [-1, 1]) S.box(0, sz * (hd - rim + 0.1), 2 * (hw - rim), 0.12, 0.2, edge, H);
  for (const sx of [-1, 1]) S.box(sx * (hw - rim + 0.1), 0, 0.2, 0.12, 2 * (hd - rim), edge, H);
  const iw = hw - inner;
  const id = hd - inner;
  if (iw > 3 && id > 3) {
    if (rng.next() < 0.55) {
      S.box(0, 0, iw * 1.2, 0.5, id * 1.2, stone);
      S.box(0, 0, iw * 1.2 - 0.8, 0.08, id * 1.2 - 0.8, plain(PLAZA.water, 0.05), 0.45); // 물
      S.box(0, 0, 0.8, 2.5, 0.8, glow(NEON.neonCyan.hex, 1.2), 0.5);
    } else {
      S.box(0, 0, iw, 0.6, id, plain(TERRAIN_COLORS.park, 0.95));
      plant(S, 0, 0, 0.6, false);
      if (iw > 6) for (const s of [-1, 1]) plant(S, s * iw * 0.5, 0, 0.6, false);
    }
  }
  const n = Math.max(1, Math.floor((hw + hd) / 12));
  S.layer = 'near';
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    for (const s of [-1, 1]) {
      S.box(-hw + 2 * hw * t, s * (hd - rim / 2), 2.2, 0.8, 2.2, stone, H);
      plant(S, -hw + 2 * hw * t, s * (hd - rim / 2), H + 0.8, false);
    }
  }
}

// 미디어 광장: 바닥 줄무늬, 가운데 발광 조형물, 볼라드와 벤치
function media(S: Site): void {
  const { hw, hd, rng } = S;
  const tile = plain(PLAZA.tile, 0.4);
  const g = 6;
  const across = hw >= hd;
  const span = across ? hd : hw;
  const hues = [NEON.neonMagenta.hex, NEON.neonCyan.hex, NEON.neonAmber.hex];
  const hex = hues[rng.int(0, 2)] ?? NEON.neonCyan.hex;
  const H = Math.min(16, 6 + Math.min(hw, hd) * 0.6);
  const form = rng.next();
  const alt = hues[(hues.indexOf(hex) + 2) % 3] ?? NEON.neonAmber.hex;
  const dark = plain(PLAZA.plinth, 0.4);
  const ring = form >= 0.4 && form < 0.75;
  S.layer = 'far';
  if (!ring)
    for (let v = -span + g / 2; v < span; v += g * 2)
      // 먼 메시라 바둑판 대신 줄무늬, 줄마다 윗면 하나
      flat(
        S,
        across ? 0 : v,
        across ? v : 0,
        across ? 2 * hw - 0.6 : g - 0.3,
        across ? g - 0.3 : 2 * hd - 0.6,
        tile,
        0.04,
      );
  if (form < 0.4) {
    S.box(0, 0, 3.4, 0.6, 3.4, dark);
    screen(S, 2.2, H, 0.6, hex, alt); // 테두리 있는 기둥 스크린
    S.box(0, 0, 2.6, 0.3, 2.6, dark, H + 0.6);
  } else if (ring) {
    mediaRing(S, hex, alt);
  } else {
    S.box(0, 0, 1.6, 0.4, 1.6, dark);
    S.box(0, 0, 0.5, H * 0.7, 0.5, dark);
    screen(S, 4, 3.2, H * 0.7, hex, alt); // 떠 있는 스크린 큐브
  }
  const bol = glow(hues[(hues.indexOf(hex) + 1) % 3] ?? NEON.neonAmber.hex, 1.6);
  for (const [sx, sz] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ] as const) {
    S.layer = 'far';
    S.box(sx * (hw - 1), sz * (hd - 1), 0.35, 1, 0.35, bol);
    if (Math.min(hw, hd) > 7) bench(S, sx * (hw * 0.55), sz * (hd * 0.55), hw > hd);
  }
  if (Math.min(hw, hd) > 10) for (const s of [-1, 1]) plant(S, s * hw * 0.75, -s * hd * 0.7);
  if (Math.min(hw, hd) > 6 && !ring)
    for (const s of [-1, 1]) {
      bench(S, s * 4, 0, false); // 조형물을 보는 벤치
      bench(S, 0, s * 4, true);
    }
  const step = 9;
  const long = across ? hw : hd;
  for (let u = -long + 4; u <= long - 4; u += step)
    for (const s of [-1, 1]) {
      const v = s * (span - 1.5);
      plant(S, across ? u : v, across ? v : u); // 긴 변 따라 보호대 있는 가로수
    }
}

// 로컬 사각형 윗면 하나(먼 칸 메시 정점 예산 때문에 상자 대신)
export function flat(
  S: Site,
  lx: number,
  lz: number,
  w: number,
  d: number,
  st: Style,
  dy: number,
): void {
  if (S.layer !== S.mode) return;
  const c = [
    [-w / 2, -d / 2],
    [-w / 2, d / 2],
    [w / 2, d / 2],
    [w / 2, -d / 2],
  ].map(([u = 0, v = 0]) => {
    const p = S.at(lx + u, lz + v);
    return [p.x, p.y + dy, p.z] as const;
  });
  face(S.g, c[0] as V3, c[1] as V3, c[2] as V3, c[3] as V3, [0, 1, 0], st);
}

// 법선 쪽에서 보아 앞면이 되게 감기를 맞춰 사각형을 낸다
function face(g: GeoBuilder, a: V3, b: V3, c: V3, d: V3, n: V3, st: Style): void {
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  const dot = (uy * vz - uz * vy) * n[0] + (uz * vx - ux * vz) * n[1] + (ux * vy - uy * vx) * n[2];
  if (dot >= 0) g.quad(a, b, c, d, n, [a[0], b[0], c[0], d[0]], st);
  else g.quad(a, d, c, b, n, [a[0], d[0], c[0], b[0]], st);
}

const RING_SLOTS = 24;
const RING_GAPS = [0, 8, 16]; // 빈 칸: 광장 축 쪽 출입구 셋

// 고리형 미디어 광장: 기둥 위에 뜬 원형 스크린 띠(끊김 세 곳), 띠를 따라가는 바닥 고리 포장, 가운데 분수대와 물줄기 빛
function mediaRing(S: Site, hex: number, alt: number): void {
  const { hw, hd, rng } = S;
  const R = Math.min(Math.min(hw, hd) * 0.62, 14);
  const h = 1 + R * 0.06; // m, 스크린 띠 높이
  const y0 = 3.2 + R * 0.1; // m, 띠 아랫면
  const frame = plain(PLAZA.plinth, 0.4);
  const step = (Math.PI * 2) / RING_SLOTS;
  const half = R * Math.sin(step / 2) + 0.03; // 이웃 칸과 틈 없이 맞물리는 반 길이
  const P = (a: number, r: number, dy: number): V3 => {
    const p = S.at(Math.cos(a) * r, Math.sin(a) * r);
    return [p.x, p.y + dy, p.z];
  };
  const wall = (
    a: number,
    r: number,
    t: number,
    ya: number,
    yb: number,
    st: Style,
    out: number,
  ): void => {
    const c = Math.cos(a);
    const sn = Math.sin(a);
    const L = (u: number, y: number): V3 => {
      const p = S.at(c * r - sn * u, sn * r + c * u);
      return [p.x, p.y + y, p.z];
    };
    const w = toWorldP(0, 0, S.b.rotY, c * out, sn * out);
    face(S.g, L(-t, ya), L(t, ya), L(t, yb), L(-t, yb), [w.x, 0, w.z], st);
  };
  for (let k = 0; k < RING_SLOTS; k++) {
    const a = (k + 0.5) * step;
    const on = !RING_GAPS.includes(k);
    const k1 = rng.next();
    const k2 = rng.next();
    if (!on) continue;
    if (S.mode === 'near') {
      wall(a, R - 0.2, half, y0, y0 + h, frame, -1); // 안쪽 면은 가까이서만 보인다
      wall(a, R - 0.23, half - 0.12, y0 + 0.14, y0 + h - 0.14, glow(alt, 0.3), -1);
      continue;
    }
    const st = glow(k1 < 0.5 ? hex : alt, k2 < 0.15 ? 0.2 : 0.4 + 0.35 * k2); // 꺼진 칸을 섞어 화면 내용처럼.
    wall(a, R + 0.2, half, y0, y0 + h, frame, 1);
    wall(a, R + 0.23, half - 0.12, y0 + 0.14, y0 + h - 0.14, st, 1);
    const q = [
      P(a - step / 2, R - 0.2, y0 + h),
      P(a - step / 2, R + 0.2, y0 + h),
      P(a + step / 2, R + 0.2, y0 + h),
      P(a + step / 2, R - 0.2, y0 + h),
    ];
    face(S.g, q[0] as V3, q[1] as V3, q[2] as V3, q[3] as V3, [0, 1, 0], frame);
  }
  const pave = plain(PLAZA.walk, 0.5);
  for (const [r0, r1, layer] of [
    [R - 1.1, R + 1.1, 'far'],
    [R * 0.42, R * 0.42 + 0.8, 'near'],
  ] as const)
    for (let k = 0; k < 16 && S.mode === layer; k++) {
      const a0 = (k / 16) * Math.PI * 2;
      const a1 = ((k + 1) / 16) * Math.PI * 2;
      face(
        S.g,
        P(a0, r0, 0.05),
        P(a0, r1, 0.05),
        P(a1, r1, 0.05),
        P(a1, r0, 0.05),
        [0, 1, 0],
        pave,
      ); // 띠를 따라가는 고리 포장
    }
  const basin = Math.max(1.2, R * 0.28);
  if (S.layer === S.mode) {
    const c = S.at(0, 0);
    S.g.place(UNIT_CYL8, c.x, c.y, c.z, basin, 0.45, basin, S.b.rotY, plain(PLAZA.stone, 0.6));
    S.g.place(
      UNIT_CYL8,
      c.x,
      c.y + 0.4,
      c.z,
      basin - 0.35,
      0.06,
      basin - 0.35,
      S.b.rotY,
      plain(PLAZA.water, 0.1),
    );
  }
  S.box(0, 0, 0.5, 0.4, 0.5, frame, 0.46);
  S.box(0, 0, 0.16, 1.6 + R * 0.08, 0.16, glow(NEON.neonCyan.hex, 0.6), 0.86); // 분수 물줄기 빛
  S.layer = 'near';
  for (let k = 0; k < RING_SLOTS && S.mode === 'near'; k += 4) {
    const a = (k + 2) * step;
    const p = S.at(Math.cos(a) * R, Math.sin(a) * R);
    S.g.box(p.x, p.y, p.z, 0.3, y0, 0.3, S.b.rotY - a, frame); // 띠를 받치는 기둥
  }
  S.layer = 'far';
}

// 미디어 스크린: 어두운 몸체와 테두리, 네 면에 칸으로 나뉜 발광 패널. 한 줄은 면 전체를 잇는 흰 띠(티커)
function screen(S: Site, w: number, h: number, y: number, hex: number, alt: number): void {
  S.layer = 'far';
  S.box(0, 0, w, h, w, plain(PLAZA.plinth, 0.4), y);
  const rows = Math.min(6, Math.max(3, Math.round(h / 0.9))); // 먼 칸 메시 정점 예산 때문에 6줄까지
  const cols = w >= 3 ? 2 : 1;
  const gap = 0.18;
  const rim = 0.28;
  const rh = (h - 2 * rim - gap * (rows - 1)) / rows;
  const face = w - 2 * rim;
  const cw = (face - gap * (cols - 1)) / cols;
  const tick = S.rng.int(0, rows - 1);
  const o = w / 2 + 0.03;
  for (let r = 0; r < rows; r++) {
    const py = y + rim + r * (rh + gap);
    for (let c = 0; c < cols; c++) {
      const k = S.rng.next();
      if (r === tick && c > 0) continue;
      const span = r === tick ? face : cw;
      const u = r === tick ? 0 : -face / 2 + cw / 2 + c * (cw + gap);
      const st =
        r === tick
          ? glow(NEON.windowWarm.hex, 0.6)
          : glow(c === 0 ? hex : alt, k < 0.2 ? 0.25 : 0.7 + 0.5 * k); // 꺼진 칸을 섞어 화면 내용처럼
      S.box(o, u, 0.08, rh, span, st, py);
      S.box(-o, -u, 0.08, rh, span, st, py);
      S.box(u, o, span, rh, 0.08, st, py);
      S.box(-u, -o, span, rh, 0.08, st, py);
    }
  }
}

// 장터 광장: 천막 노점 줄과 그 아래 따뜻한 불빛
function market(S: Site): void {
  const { hw, hd, rng } = S;
  const post = plain(PROP.sanggaMetal, 0.6);
  const counter = plain(PLAZA.counter, 0.8);
  const light = glow(NEON.windowWarm.hex, 1.8);
  const lantern = glow(NEON.neonAmber.hex, 2.2);
  const along = hw >= hd;
  const L = along ? hw : hd;
  const W = along ? hd : hw;
  const rows: number[] = [];
  for (let r = -W + 2; r <= W - 2 + 1e-6; r += 5.5) rows.push(r); // 노점 줄 사이로 1.5 m 남짓 통로
  if (rows.length === 0) rows.push(0);
  for (const r of rows) {
    for (let u = -L + 2; u <= L - 2; u += 3.4) {
      if (rng.next() < 0.15) continue;
      const lx = along ? u : r;
      const lz = along ? r : u;
      const roof = plain(PROP.awnings[rng.int(0, PROP.awnings.length - 1)] ?? PROP.awnings[0], 0.8);
      S.layer = 'near';
      for (const [dx, dz] of [
        [-1.4, -1.4],
        [1.4, -1.4],
        [1.4, 1.4],
        [-1.4, 1.4],
      ] as const)
        S.box(lx + dx, lz + dz, 0.1, 2.5, 0.1, post);
      S.box(lx, lz, 2.8, 0.06, 2.8, light, 2.42);
      S.box(lx, lz, 2.6, 0.9, 1, counter);
      S.layer = 'far';
      S.box(lx, lz, 3.2, 0.25, 3.2, roof, 2.5);
    }
    S.layer = 'far';
    const f = r < 0 ? 1.65 : -1.65; // 통로 쪽 처마 끝 등줄, 줄마다 하나
    S.box(
      along ? 0 : r + f,
      along ? r + f : 0,
      along ? 2 * L - 4 : 0.18,
      0.18,
      along ? 0.18 : 2 * L - 4,
      lantern,
      2.3,
    );
  }
  lamp(S, 0, 0, NEON.neonAmber.hex);
}

function emitPlaza(g: GeoBuilder, b: Block, p: Plaza, mode: Layer): void {
  const S = site(g, b, p.seed, mode);
  if (S.hw < 2 || S.hd < 2) return;
  if (p.kind === 'park') park(S);
  else if (p.kind === 'linear') linear(S);
  else if (p.kind === 'sunken') sunken(S);
  else if (p.kind === 'market') market(S);
  else media(S);
}

export const emitPlazaFar = (g: GeoBuilder, b: Block, p: Plaza): void => emitPlaza(g, b, p, 'far');
export const emitPlazaNear = (g: GeoBuilder, b: Block, p: Plaza): void =>
  emitPlaza(g, b, p, 'near');
