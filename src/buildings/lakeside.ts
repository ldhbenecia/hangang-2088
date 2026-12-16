// 석촌호수 물가: 매직아일랜드의 성 실루엣, 섬 다리, 벚나무 줄, 산책로 가로등, 둘레 공원(잔디, 길, 나무). 첫 프레임 뒤 동적 import (초기 묶음 밖)
// 성은 원뿔 지붕 탑을 두른 일반 실루엣이고 실제 시설의 로고, 캐릭터, 간판은 넣지 않는다 (SEOUL.md 4.5)
import * as THREE from 'three';
import { createRng } from '../core/random';
import { terrainHeight } from '../city/layout';
import { TERRAIN_COLORS } from '../core/palette';
import type { Lake, Layout, Vec2 } from '../city/types';
import {
  LAKE_ISLAND_LIFT,
  LAKE_LIFT,
  lakeDistance,
  lakeParks,
  offsetPolygon,
  type LakePark,
} from '../terrain/lake';
import { GeoBuilder, UNIT_CONE8, UNIT_CYL12, UNIT_CYL8, UNIT_ICO, type Style } from './builder';
import { FACADE } from './params';
import { band, glow, plain, rectOutline, style } from './shapes';

const STONE = 0x9e968a; // 성벽. 밤에는 wash 투광으로 밝힌다
const ROOF = 0x2d4c70; // 푸른 원뿔 지붕
const BLOSSOM = 0xc98197; // 벚꽃 수관
const WOOD = 0x2a1c16;
const STEEL = 0x2c3034;
const TUNGSTEN = 0xffcf8a;
const LEAF = 0x2b5232;
const PAVING = 0x4a4944; // 공원 산책로
const POOL = 0x3a342b; // 가로등 아래 바닥. 가장자리는 물가 산책로 색으로 녹는다
const TREE_STEP = 8; // m, 벚나무 간격
const LAMP_STEP = 14; // m, 가로등 간격
const PARK_TREE_STEP = 11; // m, 공원 나무 지터 격자
const FLOOR_LIFT = 0.12; // m, 지면 위 공원 바닥. 물가 산책로(LAKE_LIFT)보다 낮다
const PATH_W = 4; // m

export interface LakesidePlan {
  castle: { x: number; z: number; y: number } | null;
  bridge: { a: Vec2; b: Vec2; y: number } | null;
  trees: { x: number; z: number; y: number; s: number }[];
  lamps: { x: number; z: number; y: number; ox: number; oz: number }[]; // o = 물 반대쪽 단위 방향
  floors: { ring: Vec2[]; park: LakePark; y: number }[];
  paths: { a: Vec2; b: Vec2; y: number }[];
  parkTrees: { x: number; z: number; y: number; s: number; bloom: boolean }[];
}

// gyeongbok.ts의 wash와 같은 문화재 투광. seoul/gyeongbok을 가져오면 번들러가 공유 청크를 새로 떼어 초기 JS가 는다
const wash = (hex: number, y0: number, gain: number, reach: number): Style =>
  style(FACADE.emissive, hex, { param: -gain, windowY: y0, cellH: reach });

const groundY = terrainHeight; // 지도 안이라 terrain의 groundVertex(구릉 없음)와 같다

function along(ring: readonly Vec2[], step: number, phase: number): Vec2[] {
  const out: Vec2[] = [];
  let carry = step * phase;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i] as Vec2;
    const b = ring[(i + 1) % ring.length] as Vec2;
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    let t = carry;
    while (t < len) {
      out.push({ x: a.x + ((b.x - a.x) * t) / len, z: a.z + ((b.z - a.z) * t) / len });
      t += step;
    }
    carry = t - len;
  }
  return out;
}

// 섬에서 북서쪽(롯데월드 쪽) 물가로 가장 짧게 건너는 다리
function bridgeFor(lake: Lake, island: readonly Vec2[]): { a: Vec2; b: Vec2 } {
  const cx = island.reduce((s, p) => s + p.x, 0) / island.length;
  const cz = island.reduce((s, p) => s + p.z, 0) / island.length;
  const nw = lake.poly.filter((p) => p.x <= cx && p.z <= cz);
  const pool = nw.length > 0 ? nw : lake.poly;
  let b = pool[0] as Vec2;
  for (const p of pool) if (Math.hypot(p.x - cx, p.z - cz) < Math.hypot(b.x - cx, b.z - cz)) b = p;
  let a = island[0] as Vec2;
  for (const p of island)
    if (Math.hypot(p.x - b.x, p.z - b.z) < Math.hypot(a.x - b.x, a.z - b.z)) a = p;
  return { a, b };
}

function segDist(p: Vec2, a: Vec2, b: Vec2): number {
  const ex = b.x - a.x;
  const ez = b.z - a.z;
  const t = Math.max(
    0,
    Math.min(1, ((p.x - a.x) * ex + (p.z - a.z) * ez) / (ex * ex + ez * ez || 1)),
  );
  return Math.hypot(p.x - a.x - ex * t, p.z - a.z - ez * t);
}

// 호수 중심에서 동서남북으로 공원 가장자리(도로, 블록 앞)까지 나가는 길
function parkPaths(lake: Lake, park: LakePark, y: number): { a: Vec2; b: Vec2; y: number }[] {
  const cx = lake.poly.reduce((s, p) => s + p.x, 0) / lake.poly.length;
  const cz = lake.poly.reduce((s, p) => s + p.z, 0) / lake.poly.length;
  const out: { a: Vec2; b: Vec2; y: number }[] = [];
  for (const [dx, dz] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ] as const) {
    let t = 0;
    while (lakeDistance([lake], cx + dx * t, cz + dz * t) < lake.shoreW - 0.5) t += 0.5;
    const a = { x: cx + dx * t, z: cz + dz * t };
    const b = {
      x: dx > 0 ? park.x1 : dx < 0 ? park.x0 : cx,
      z: dz > 0 ? park.z1 : dz < 0 ? park.z0 : cz,
    };
    if (Math.hypot(b.x - a.x, b.z - a.z) > 3) out.push({ a, b, y });
  }
  return out;
}

export function planLakeside(
  lakes: readonly Lake[],
  seed: number,
  parks: readonly LakePark[] = [],
): LakesidePlan {
  const rng = createRng(seed ^ 0x5e0c);
  const plan: LakesidePlan = {
    castle: null,
    bridge: null,
    trees: [],
    lamps: [],
    floors: [],
    paths: [],
    parkTrees: [],
  };
  lakes.forEach((lake, li) => {
    const trees = along(offsetPolygon(lake.poly, lake.shoreW - 2.5), TREE_STEP, rng.next());
    for (const t of trees)
      plan.trees.push({ ...t, y: groundY(t.x, t.z), s: rng.range(0.85, 1.15) });
    const lamps = along(offsetPolygon(lake.poly, 1.2), LAMP_STEP, 0.5);
    for (const l of lamps) {
      const e = 0.5;
      const gx = lakeDistance([lake], l.x + e, l.z) - lakeDistance([lake], l.x - e, l.z);
      const gz = lakeDistance([lake], l.x, l.z + e) - lakeDistance([lake], l.x, l.z - e);
      const gl = Math.hypot(gx, gz) || 1;
      plan.lamps.push({ ...l, y: groundY(l.x, l.z) + LAKE_LIFT, ox: gx / gl, oz: gz / gl });
    }
    const park = parks[li];
    if (park) {
      const fy = groundY(lake.poly[0]?.x ?? 0, lake.poly[0]?.z ?? 0) + FLOOR_LIFT;
      plan.floors.push({ ring: offsetPolygon(lake.poly, lake.shoreW - 0.3), park, y: fy });
      const paths = parkPaths(lake, park, fy + 0.04);
      plan.paths.push(...paths);
      const st = PARK_TREE_STEP;
      for (let z = park.z0 + st / 2; z < park.z1; z += st) {
        for (let x = park.x0 + st / 2; x < park.x1; x += st) {
          const p = { x: x + rng.range(-0.4, 0.4) * st, z: z + rng.range(-0.4, 0.4) * st };
          const s = rng.range(0.8, 1.25);
          const bloom = rng.next() < 0.25;
          if (rng.next() > 0.7) continue;
          if (p.x < park.x0 + 3 || p.x > park.x1 - 3 || p.z < park.z0 + 3 || p.z > park.z1 - 3)
            continue;
          if (lakeDistance([lake], p.x, p.z) < lake.shoreW + 3) continue;
          if (paths.some((q) => segDist(p, q.a, q.b) < PATH_W / 2 + 2.5)) continue;
          plan.parkTrees.push({ ...p, y: groundY(p.x, p.z), s, bloom });
        }
      }
    }
    const isl = lake.island;
    if (!isl || isl.length < 3) return;
    const cx = isl.reduce((s, p) => s + p.x, 0) / isl.length;
    const cz = isl.reduce((s, p) => s + p.z, 0) / isl.length;
    plan.castle = { x: cx, z: cz, y: groundY(cx, cz) + LAKE_ISLAND_LIFT };
    const { a, b } = bridgeFor(lake, isl);
    plan.bridge = { a, b, y: groundY(b.x, b.z) + LAKE_LIFT };
  });
  return plan;
}

function castle(g: GeoBuilder, c: { x: number; z: number; y: number }): void {
  const stone = wash(STONE, c.y, 0.55, 3); // 밤에는 아래만 따뜻하게 비추고 위로 빨리 어두워진다
  const roof = plain(ROOF, 0.5);
  const warm = glow(TUNGSTEN, 1.1);
  const { x, z, y } = c;
  g.box(x, y, z, 12, 6, 8, 0, stone);
  band(g, rectOutline(x, z, 12, 8, 0), y + 6, 0.8, 0.25, stone);
  g.box(x, y + 6, z, 7, 4, 5, 0, stone);
  g.place(UNIT_CYL12, x, y, z, 2.6, 20, 2.6, 0, stone);
  g.place(UNIT_CONE8, x, y + 20, z, 3.3, 9, 3.3, 0, roof);
  g.box(x, y + 28.8, z, 0.3, 1.6, 0.3, 0, plain(STEEL, 0.4));
  for (const [dx, dz, h] of [
    [-5.4, -3.4, 12],
    [5.4, -3.4, 13],
    [-5.4, 3.4, 11],
    [5.4, 3.4, 12],
  ] as const) {
    g.place(UNIT_CYL8, x + dx, y, z + dz, 1.4, h, 1.4, 0, stone);
    g.place(UNIT_CONE8, x + dx, y + h, z + dz, 1.9, 5, 1.9, 0, roof);
    g.place(UNIT_CYL8, x + dx, y + h - 2.6, z + dz, 1.45, 0.9, 1.45, 0, warm);
  }
  g.place(UNIT_CYL12, x, y + 15.5, z, 2.65, 1.2, 2.65, 0, warm);
  g.box(x, y + 1.2, z - 4.05, 2.4, 3.2, 0.1, 0, warm); // 정문
  for (const sz of [-1, 1]) {
    for (const dx of [-3, -1, 1, 3]) g.box(x + dx, y + 3, z + sz * 4.03, 0.7, 1.3, 0.08, 0, warm); // 창
  }
  band(g, rectOutline(x, z, 12, 8, 0), y + 0.1, 0.25, 0.1, glow(TUNGSTEN, 0.8));
}

function bridge(g: GeoBuilder, br: { a: Vec2; b: Vec2; y: number }): void {
  const { a, b, y } = br;
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const dist = Math.hypot(dx, dz) || 1;
  const len = dist + 1.5; // 양 끝을 섬과 산책로에 조금 묻는다
  const ux = dx / dist;
  const uz = dz / dist;
  const rot = Math.atan2(-dz, dx);
  const mx = (a.x + b.x) / 2;
  const mz = (a.z + b.z) / 2;
  const nx = -uz;
  const nz = ux;
  g.box(mx, y - 0.4, mz, len, 0.5, 3, rot, plain(0x6a625a, 0.8));
  for (const s of [-1, 1]) {
    g.box(mx + nx * s * 1.4, y + 0.1, mz + nz * s * 1.4, len, 1, 0.15, rot, plain(WOOD, 0.8));
    const n = Math.max(2, Math.floor(len / 4));
    for (let k = 0; k <= n; k++) {
      const t = k / n - 0.5;
      const px = mx + ux * dist * t + nx * s * 1.4;
      const pz = mz + uz * dist * t + nz * s * 1.4;
      g.box(px, y + 1.1, pz, 0.3, 0.3, 0.3, 0, glow(TUNGSTEN, 1.0));
    }
  }
}

// 위를 보는 평면 삼각형. 감김을 법선 +y에 맞춘다
function flatTri(g: GeoBuilder, a: Vec2, b: Vec2, c: Vec2, y: number, s: Style): void {
  const up = (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z) > 0;
  const [p, q] = up ? [b, c] : [c, b];
  const i0 = g.vertex([a.x, y, a.z], [0, 1, 0], a.x, s);
  const i1 = g.vertex([p.x, y, p.z], [0, 1, 0], p.x, s);
  const i2 = g.vertex([q.x, y, q.z], [0, 1, 0], q.x, s);
  g.tri(i0, i1, i2);
}

// 물가 산책로 바깥 고리에서 공원 사각형까지 잔디. 고리 점을 호수 중심에서 사각형 변으로 쏘아 잇고 모서리를 채운다
function floor(g: GeoBuilder, f: LakesidePlan['floors'][number], s: Style): void {
  const { ring, park, y } = f;
  const cx = ring.reduce((a, p) => a + p.x, 0) / ring.length;
  const cz = ring.reduce((a, p) => a + p.z, 0) / ring.length;
  const hit = (p: Vec2): Vec2 => {
    const dx = p.x - cx;
    const dz = p.z - cz;
    const tx = dx > 0 ? (park.x1 - cx) / dx : dx < 0 ? (park.x0 - cx) / dx : Infinity;
    const tz = dz > 0 ? (park.z1 - cz) / dz : dz < 0 ? (park.z0 - cz) / dz : Infinity;
    const t = Math.min(tx, tz);
    return { x: cx + dx * t, z: cz + dz * t };
  };
  const ang = (p: Vec2): number => Math.atan2(p.z - cz, p.x - cx);
  const corners: Vec2[] = [
    { x: park.x0, z: park.z0 },
    { x: park.x1, z: park.z0 },
    { x: park.x1, z: park.z1 },
    { x: park.x0, z: park.z1 },
  ];
  const outer = ring.map(hit);
  for (let i = 0; i < ring.length; i++) {
    const j = (i + 1) % ring.length;
    const a = ring[i] as Vec2;
    const b = ring[j] as Vec2;
    const qa = outer[i] as Vec2;
    const qb = outer[j] as Vec2;
    flatTri(g, a, b, qb, y, s);
    flatTri(g, a, qb, qa, y, s);
    const a0 = ang(qa);
    let span = ang(qb) - a0;
    if (span > Math.PI) span -= Math.PI * 2;
    if (span < -Math.PI) span += Math.PI * 2;
    for (const c of corners) {
      let d = ang(c) - a0;
      if (d > Math.PI) d -= Math.PI * 2;
      if (d < -Math.PI) d += Math.PI * 2;
      if (d * span > 0 && Math.abs(d) < Math.abs(span)) flatTri(g, qa, c, qb, y, s);
    }
  }
}

function path(g: GeoBuilder, p: LakesidePlan['paths'][number], s: Style): void {
  const dx = p.b.x - p.a.x;
  const dz = p.b.z - p.a.z;
  const len = Math.hypot(dx, dz) || 1;
  const nx = (-dz / len) * (PATH_W / 2);
  const nz = (dx / len) * (PATH_W / 2);
  const c = [
    { x: p.a.x + nx, z: p.a.z + nz },
    { x: p.b.x + nx, z: p.b.z + nz },
    { x: p.b.x - nx, z: p.b.z - nz },
    { x: p.a.x - nx, z: p.a.z - nz },
  ] as const;
  flatTri(g, c[0], c[1], c[2], p.y, s);
  flatTri(g, c[0], c[2], c[3], p.y, s);
}

// 가로등 아래 따뜻한 빛 웅덩이. 가장자리 정점은 wash 높이를 멀리 둬 빛이 0으로, 색은 물가 산책로로 녹는다
function lampPool(g: GeoBuilder, l: LakesidePlan['lamps'][number]): void {
  const r = 3.6;
  const cx = l.x + l.ox * 2.4;
  const cz = l.z + l.oz * 2.4;
  const y = l.y + 0.04;
  const center = wash(POOL, y, 9, 1);
  const rim = wash(TERRAIN_COLORS.embankment, y - 6, 9, 1);
  const n = 10;
  const i0 = g.vertex([cx, y, cz], [0, 1, 0], 2, center);
  const rimIdx: number[] = [];
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2;
    rimIdx.push(g.vertex([cx + Math.cos(a) * r, y, cz + Math.sin(a) * r], [0, 1, 0], 2, rim));
  }
  for (let k = 0; k < n; k++) g.tri(i0, rimIdx[(k + 1) % n] as number, rimIdx[k] as number);
}

export function emitLakeside(g: GeoBuilder, plan: LakesidePlan): void {
  if (plan.castle) castle(g, plan.castle);
  if (plan.bridge) bridge(g, plan.bridge);
  const lawn = plain(TERRAIN_COLORS.lakePark, 0.95);
  for (const f of plan.floors) floor(g, f, lawn);
  const paving = plain(PAVING, 0.9);
  for (const p of plan.paths) path(g, p, paving);
  const trunk = plain(WOOD, 0.9);
  const blossom = plain(BLOSSOM, 0.9);
  plan.trees.forEach((t, i) => {
    g.place(UNIT_CYL8, t.x, t.y, t.z, 0.25 * t.s, 2.4 * t.s, 0.25 * t.s, 0, trunk);
    g.place(UNIT_ICO, t.x, t.y + 3.4 * t.s, t.z, 2.6 * t.s, 1.8 * t.s, 2.6 * t.s, i * 0.7, blossom);
  });
  const leaf = plain(LEAF, 0.9);
  plan.parkTrees.forEach((t, i) => {
    const y = t.y + FLOOR_LIFT;
    g.place(UNIT_CYL8, t.x, y, t.z, 0.22 * t.s, 2.2 * t.s, 0.22 * t.s, 0, trunk);
    g.place(
      UNIT_ICO,
      t.x,
      y + 3.3 * t.s,
      t.z,
      2.3 * t.s,
      2.0 * t.s,
      2.3 * t.s,
      i * 1.3,
      t.bloom ? blossom : leaf,
    );
  });
  const pole = plain(STEEL, 0.5);
  const head = glow(TUNGSTEN, 3.2);
  for (const l of plan.lamps) {
    g.place(UNIT_CYL8, l.x, l.y, l.z, 0.08, 4, 0.08, 0, pole);
    g.place(UNIT_ICO, l.x, l.y + 4.15, l.z, 0.35, 0.35, 0.35, 0, head);
    lampPool(g, l);
  }
}

export function createLakeside(
  L: Pick<Layout, 'lakes' | 'seed' | 'roads' | 'blocks'>,
  parent: THREE.Group,
  material: THREE.Material,
): { dispose(): void } | null {
  const plan = planLakeside(L.lakes, L.seed, lakeParks(L.lakes, L.roads, L.blocks));
  const c = plan.castle ?? plan.trees[0];
  if (!c) return null;
  const g = new GeoBuilder(c.x, c.z);
  emitLakeside(g, plan);
  const geo = g.build();
  if (!geo) return null;
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'lakeside';
  mesh.position.set(c.x, 0, c.z);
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
