// 청와대: 푸른 기와 팔작지붕 본관과 양옆 별채, 앞 대정원 잔디와 둘레 진입로, 낮은 담. 첫 프레임 뒤 동적 import (초기 묶음 밖)
// 밤 조명은 wash와 창 발광뿐이라 실제 PointLight를 늘리지 않는다
import * as THREE from 'three';
import { terrainHeight } from '../city/layout';
import type { Layout, Vec2 } from '../city/types';
import { GeoBuilder, UNIT_CYL8, type Style, type V3 } from './builder';
import { FACADE } from './params';
import { glow, plain, style } from './shapes';
import { tree } from './trees';

const TILE = 0x1f4566; // 청기와
const RIDGE = 0x9aa4ad;
const WALL = 0xcfc8b8; // 화강석 외벽
const PLINTH = 0x8f8a7e;
const PILLAR = 0xe2ddd0;
const LAWN = 0x355a2c;
const GARDEN = 0x22341f; // 나무 아래 정원 바닥
const DRIVE = 0x56544f;
const COURT = 0x8a8579; // 본관 앞 박석
const FENCE = 0x6e6a62;
const FENCE_CAP = 0x3a3f44;
const WARM = 0xffd6a0;
const AXIS_GATE = 6; // m, 정문 반폭
const DRIVE_W = 6;
const TREE_STEP = 9;

interface Rect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

export interface BlueHousePlan {
  y: number; // 터 윗면
  site: Rect;
  hall: { x: number; z: number; w: number; d: number; h: number };
  wings: { x: number; z: number; w: number; d: number; h: number }[];
  court: Rect;
  lawn: Rect;
  drive: Rect[];
  access: { a: Vec2; b: Vec2 } | null; // 동쪽 담 문에서 가장 가까운 길 끝까지
  trees: Vec2[];
  lamps: Vec2[];
}

type PlanInput = Pick<Layout, 'landmarks' | 'roads'>;

function accessRoad(L: PlanInput, site: Rect): BlueHousePlan['access'] {
  let best: Vec2 | null = null;
  let bestD = 45;
  for (const r of L.roads) {
    for (const p of [r.a, r.b]) {
      if (p.x < site.x1 || p.z < site.z0 + 20 || p.z > site.z1 - 4) continue;
      const d = p.x - site.x1;
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
  }
  return best ? { a: { x: site.x1, z: best.z }, b: { x: best.x, z: best.z } } : null;
}

export function planBlueHouse(L: PlanInput): BlueHousePlan | null {
  const lm = L.landmarks.find((l) => l.id === 'cheongwadae');
  if (!lm) return null;
  const site = {
    x0: lm.x - lm.w / 2,
    x1: lm.x + lm.w / 2,
    z0: lm.z - lm.d / 2,
    z1: lm.z + lm.d / 2,
  };
  const ax = lm.x;
  const y = terrainHeight(ax, lm.z);
  const hall = { x: ax, z: site.z0 + 13, w: 46, d: 14, h: 8.4 };
  const wings = [-1, 1].map((s) => ({ x: ax + s * 37, z: hall.z + 1, w: 20, d: 11, h: 5.6 }));
  const court = { x0: ax - 30, x1: ax + 30, z0: hall.z + 10, z1: hall.z + 15 };
  const ring = { x0: ax - 34, x1: ax + 34, z0: court.z1, z1: site.z1 - 4 };
  const lawn = {
    x0: ring.x0 + DRIVE_W,
    x1: ring.x1 - DRIVE_W,
    z0: ring.z0 + DRIVE_W,
    z1: ring.z1 - DRIVE_W,
  };
  const access = accessRoad(L, site);
  const drive: Rect[] = [
    { x0: ring.x0, x1: ring.x1, z0: ring.z0, z1: lawn.z0 },
    { x0: ring.x0, x1: ring.x1, z0: lawn.z1, z1: ring.z1 },
    { x0: ring.x0, x1: lawn.x0, z0: lawn.z0, z1: lawn.z1 },
    { x0: lawn.x1, x1: ring.x1, z0: lawn.z0, z1: lawn.z1 },
    { x0: ax - AXIS_GATE + 1, x1: ax + AXIS_GATE - 1, z0: ring.z1, z1: site.z1 },
  ];
  if (access) {
    const z = Math.min(Math.max(access.a.z, lawn.z0 + DRIVE_W / 2), lawn.z1 - DRIVE_W / 2);
    drive.push({ x0: ring.x1, x1: site.x1, z0: z - DRIVE_W / 2, z1: z + DRIVE_W / 2 });
    access.a = { x: site.x1, z };
  }
  const trees: Vec2[] = [];
  for (const s of [-1, 1]) {
    for (const dx of [46, 57]) {
      for (let z = site.z0 + 26 + (dx % 2) * 4; z < site.z1 - 4; z += TREE_STEP) {
        trees.push({ x: ax + s * dx, z });
      }
    }
  }
  for (let x = site.x0 + 6; x < site.x1 - 4; x += TREE_STEP + 2) {
    if (Math.abs(x - ax) > 52) trees.push({ x, z: site.z0 + 4 });
  }
  const lamps: Vec2[] = [];
  for (let x = ring.x0 + 6; x < ring.x1 - 4; x += 12) {
    lamps.push({ x, z: lawn.z0 - 0.4 }, { x, z: lawn.z1 + 0.4 });
  }
  return { y, site, hall, wings, court, lawn, drive, access, trees, lamps };
}

// 문화재 투광처럼 아래에서 위로 옅어지는 빛(gyeongbok.ts의 wash와 같은 방식)
const wash = (hex: number, y0: number, gain: number, reach: number): Style =>
  style(FACADE.emissive, hex, { param: -gain, windowY: y0, cellH: reach });

function slab(g: GeoBuilder, r: Rect, y: number, h: number, s: Style): void {
  g.box((r.x0 + r.x1) / 2, y, (r.z0 + r.z1) / 2, r.x1 - r.x0, h, r.z1 - r.z0, 0, s);
}

// 법선이 inside 반대쪽을 향하는 볼록 다각형(seoul.ts의 face와 같다. 그 모듈을 가져오면 초기 묶음이 쪼개져 커진다)
function face(g: GeoBuilder, pts: readonly V3[], s: Style, inside: V3): void {
  const [a, b, c] = pts as [V3, V3, V3];
  const u: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const v: V3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  let n: V3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const len = Math.hypot(...n);
  n = [n[0] / len, n[1] / len, n[2] / len];
  const flip =
    (inside[0] - a[0]) * n[0] + (inside[1] - a[1]) * n[1] + (inside[2] - a[2]) * n[2] > 0;
  const list = flip ? [...pts].reverse() : pts;
  if (flip) n = [-n[0], -n[1], -n[2]];
  const base = g.vertexCount;
  for (const p of list) g.vertex(p, n, p[0] + p[2], s);
  for (let i = 1; i < list.length - 1; i++) g.tri(base, base + i, base + i + 1);
}

// 팔작지붕(긴 변이 x): 우진각 위에 박공(합각) 삼각형을 세워 용마루 양끝을 맺는다
function hipGable(
  g: GeoBuilder,
  x: number,
  z: number,
  hw: number,
  hd: number,
  y: number,
  rise: number,
): void {
  const P = (lx: number, py: number, lz: number): V3 => [x + lx, py, z + lz];
  const lift = Math.min(1.2, hd * 0.12);
  const tile = plain(TILE, 0.5);
  const r = hw - hd;
  const top = y + rise;
  const inside = P(0, y + rise * 0.3, 0);
  const C = (sx: number, sz: number): V3 => P(sx * hw, y + lift, sz * hd);
  face(g, [C(-1, 1), C(1, 1), P(r, top, 0), P(-r, top, 0)], tile, inside);
  face(g, [C(1, -1), C(-1, -1), P(-r, top, 0), P(r, top, 0)], tile, inside);
  face(g, [C(1, 1), C(1, -1), P(r, top, 0)], tile, inside);
  face(g, [C(-1, -1), C(-1, 1), P(-r, top, 0)], tile, inside);
  face(g, [C(-1, -1), C(1, -1), C(1, 1), C(-1, 1)], tile, P(0, y + lift + 1, 0));
  const ridge = plain(RIDGE, 0.6);
  const t = Math.max(0.25, hd * 0.04);
  g.beam(P(-r, top, 0), P(r, top, 0), t * 1.6, t * 1.2, [0, 1, 0], ridge);
  for (const [sx, sz] of [
    [1, 1],
    [1, -1],
    [-1, -1],
    [-1, 1],
  ] as const) {
    g.beam(C(sx, sz), P(sx * r, top, 0), t, t, [0, 1, 0], ridge);
  }
  const a = hd * 0.42;
  const low = top - (a / hd) * (rise - lift);
  const gable = plain(TILE, 0.6);
  for (const s of [-1, 1]) {
    const xg = s * (r + a);
    face(g, [P(xg, top, 0), P(xg, low, a), P(xg, low, -a)], gable, P(s * r, top - 1, 0));
    for (const sz of [-1, 1]) {
      face(g, [P(s * r, top, 0), P(xg, top, 0), P(xg, low, sz * a)], tile, P(0, top - 1, 0));
    }
  }
}

function hallBlock(
  g: GeoBuilder,
  b: { x: number; z: number; w: number; d: number; h: number },
  y: number,
  stories: number,
): void {
  const plinthH = 1.4;
  g.box(b.x, y, b.z, b.w + 6, plinthH, b.d + 6, 0, plain(PLINTH, 0.8));
  g.box(b.x, y + plinthH - 0.3, b.z, b.w + 6.1, 0.25, b.d + 6.1, 0, glow(WARM, 0.5)); // 기단 윗선 조명
  const y0 = y + plinthH;
  const walls = style(FACADE.punched, WALL, {
    cellW: 3,
    cellH: b.h / stories,
    winW: 1.5,
    winH: (b.h / stories) * 0.55,
    windowY: y0,
    seed: Math.round(b.x * 7 + b.z),
    lit: 0.8,
  });
  g.box(b.x, y0, b.z, b.w, b.h, b.d, 0, walls);
  g.box(b.x, y0, b.z, b.w + 0.2, 0.6, b.d + 0.2, 0, wash(WALL, y0, 1.2, b.h * 0.6));
  const col = wash(PILLAR, y0, 0.9, b.h * 0.4);
  const n = Math.round(b.w / 3.6);
  for (let i = 0; i <= n; i++) {
    const x = b.x - b.w / 2 + (b.w * i) / n;
    g.place(UNIT_CYL8, x, y0, b.z + b.d / 2 + 1.6, 0.35, b.h, 0.35, 0, col);
  }
  const fh = b.h / stories;
  for (let k = 0; k < stories; k++) {
    g.box(
      b.x,
      y0 + fh * (k + 0.3),
      b.z + b.d / 2 + 0.05,
      b.w - 2,
      fh * 0.45,
      0.1,
      0,
      glow(WARM, 0.3),
    ); // 앞면 창 불빛
  }
  for (let k = 1; k < stories; k++) {
    g.box(b.x, y0 + (b.h * k) / stories, b.z, b.w + 0.3, 0.35, b.d + 0.3, 0, plain(PILLAR, 0.7));
  }
  g.box(b.x, y0 + b.h - 0.5, b.z + 0.8, b.w + 3.4, 0.5, b.d + 1.6, 0, plain(PILLAR, 0.7)); // 처마 받침
  hipGable(g, b.x, b.z + 0.8, b.w / 2 + 3, b.d / 2 + 3, y0 + b.h, Math.min(7, b.d * 0.5));
}

function fence(g: GeoBuilder, plan: BlueHousePlan): void {
  const { site, y } = plan;
  const s = plain(FENCE, 0.85);
  const cap = plain(FENCE_CAP, 0.6);
  const run = (a: V3, b: V3): void => {
    const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
    if (len < 0.5) return;
    const rot = Math.atan2(-(b[2] - a[2]), b[0] - a[0]);
    const mx = (a[0] + b[0]) / 2;
    const mz = (a[2] + b[2]) / 2;
    g.box(mx, y, mz, len, 1.8, 0.6, rot, s);
    g.box(mx, y + 1.8, mz, len, 0.25, 1.1, rot, cap);
  };
  const ax = (site.x0 + site.x1) / 2;
  const t = 0.3;
  run([site.x0 + t, y, site.z1 - t], [ax - AXIS_GATE, y, site.z1 - t]);
  run([ax + AXIS_GATE, y, site.z1 - t], [site.x1 - t, y, site.z1 - t]);
  run([site.x0 + t, y, site.z0 + t], [site.x1 - t, y, site.z0 + t]);
  run([site.x0 + t, y, site.z0 + t], [site.x0 + t, y, site.z1 - t]);
  const gate = plan.access?.a.z;
  if (gate === undefined) {
    run([site.x1 - t, y, site.z0 + t], [site.x1 - t, y, site.z1 - t]);
  } else {
    run([site.x1 - t, y, site.z0 + t], [site.x1 - t, y, gate - DRIVE_W / 2 - 1]);
    run([site.x1 - t, y, gate + DRIVE_W / 2 + 1], [site.x1 - t, y, site.z1 - t]);
  }
  for (const sx of [-1, 1]) {
    const x = ax + sx * AXIS_GATE;
    g.box(x, y, site.z1 - t, 1.4, 3.2, 1.4, 0, plain(PLINTH, 0.8)); // 정문 기둥
    g.box(x, y + 3.2, site.z1 - t, 1.7, 0.25, 1.7, 0, glow(WARM, 1.2));
  }
}

// 길 끝까지 땅을 따라 내려가는 진입로
function accessStrip(g: GeoBuilder, a: Vec2, b: Vec2): void {
  const s = plain(DRIVE, 0.9);
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 3));
  const hw = DRIVE_W / 2;
  const row = (t: number): [number, number] => {
    const x = a.x + (b.x - a.x) * t;
    const z = a.z + (b.z - a.z) * t;
    return [
      g.vertex([x, terrainHeight(x, z - hw) + 0.08, z - hw], [0, 1, 0], x, s),
      g.vertex([x, terrainHeight(x, z + hw) + 0.08, z + hw], [0, 1, 0], x, s),
    ];
  };
  let prev = row(0);
  for (let i = 1; i <= n; i++) {
    const cur = row(i / n);
    g.tri(prev[0], prev[1], cur[1]);
    g.tri(prev[0], cur[1], cur[0]);
    prev = cur;
  }
}

export function emitBlueHouse(g: GeoBuilder, plan: BlueHousePlan): void {
  const { y, site } = plan;
  slab(g, site, y, 0.04, plain(GARDEN, 0.95));
  slab(g, plan.lawn, y + 0.04, 0.03, plain(LAWN, 0.95));
  for (const r of plan.drive) slab(g, r, y + 0.04, 0.04, plain(DRIVE, 0.9));
  slab(g, plan.court, y + 0.04, 0.05, plain(COURT, 0.8));
  if (plan.access) accessStrip(g, plan.access.a, plan.access.b);
  hallBlock(g, plan.hall, y, 2);
  for (const w of plan.wings) hallBlock(g, w, y, 1);
  for (const s of [-1, 1]) {
    const x = plan.hall.x + s * (plan.hall.w / 2 + 2.5);
    g.box(x, y + 1.4, plan.hall.z + 1, 5, 4.6, 8, 0, plain(WALL, 0.8)); // 본관과 별채를 잇는 낮은 복도
  }
  fence(g, plan);
  plan.trees.forEach((t, i) =>
    tree(g, { kind: 'tree', x: t.x, y, z: t.z, rotY: 0, seed: 0x3c1a + i * 7919 }, { base: false }),
  );
  const pole = plain(FENCE, 0.6);
  const bulb = glow(WARM, 1.6);
  for (const l of plan.lamps) {
    g.box(l.x, y, l.z, 0.25, 1.0, 0.25, 0, pole);
    g.box(l.x, y + 1.0, l.z, 0.4, 0.25, 0.4, 0, bulb);
  }
}

export function createBlueHouse(
  L: PlanInput,
  parent: THREE.Group,
  material: THREE.Material,
): { dispose(): void } | null {
  const plan = planBlueHouse(L);
  if (!plan) return null;
  const cx = (plan.site.x0 + plan.site.x1) / 2;
  const cz = (plan.site.z0 + plan.site.z1) / 2;
  const g = new GeoBuilder(cx, cz);
  emitBlueHouse(g, plan);
  const geo = g.build();
  if (!geo) return null;
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'cheongwadae';
  mesh.position.set(cx, 0, cz);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.updateMatrix();
  mesh.matrixAutoUpdate = false;
  parent.add(mesh);
  return {
    dispose(): void {
      mesh.removeFromParent();
      geo.dispose();
    },
  };
}
