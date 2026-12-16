// 광화문광장 바닥과 시설: 화강석 포장, 가로수 줄, 화단, 역사물길, 바닥분수, 세종대왕 좌상, 이순신 장군 동상, 안내 기둥. 첫 프레임 뒤 동적 import (초기 묶음 밖)
// 동상은 단순한 실루엣이다. 밤 조명은 wash(아래에서 위로 어두워지는 발광)라 실제 PointLight를 늘리지 않는다
import * as THREE from 'three';
import { terrainHeight } from '../city/layout';
import { pointSegmentDistance, toWorld, type Obb } from '../city/math';
import { sungnyemunIsland } from '../city/plaza';
import type { Layout, Road } from '../city/types';
import { GeoBuilder, UNIT_CONE8, UNIT_CYL8, UNIT_ICO, type Style } from './builder';
import { FACADE } from './params';
import { SIDEWALK_H } from './roads';
import { glow, plain, style } from './shapes';
import { tree } from './trees';

const GRANITE = 0x7e7b74; // 광장 화강석
const JOINT = 0x55534e; // 줄눈
const WALK = 0x4c4c49; // 세종대로 쪽 보도
const PEDESTAL = 0x9a958a;
const BRONZE = 0x3c3326;
const SOIL = 0x2a2620;
const BLOOM = 0x355a34; // 화단 식재
const WATER = 0x0a1a20;
const STEEL = 0x24282c;
const WARM = 0xffc98a;
const CYAN = 0x7fe8f0;
const LAWN = 0x2c4a2a;
const POOL = 0x6a5a44; // 가로등 아래 바닥. 가장자리는 포장 색으로 녹는다
const CELL = 3; // m, 지면을 따라가는 잔디와 섬 포장 격자
const LAMP_STEP = 18; // m
const JOINT_STEP = 6; // m
const TREE_STEP = 9; // m

interface Rect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

export interface PlazaPlan {
  y: number; // 포장 윗면
  pave: Rect; // 세종대로 가장자리부터 동쪽 가로벽 앞까지
  core: Rect; // 화강석 광장
  trees: { x: number; z: number }[];
  planters: Rect[];
  channel: Rect; // 역사물길(동쪽)
  jets: { x: number; z: number }[]; // 바닥분수 노즐 자리
  sejong: { x: number; z: number }; // 좌상, 남쪽을 본다
  yi: { x: number; z: number }; // 입상, 남쪽을 본다
  pillars: { x: number; z: number }[];
  lamps: { x: number; z: number; y: number }[];
  lawn: { x: number; z: number; pts: { x: number; z: number }[] }[]; // 광장 남쪽 산자락과 세종대로 꺾임 사이 잔디 칸(CELL 격자). 차도에 걸친 칸은 차도 가장자리로 잘랐다
  island: { obb: Obb; stone: { x: number; z: number }[]; grass: { x: number; z: number }[] } | null; // 숭례문 둘레
}

type PlanInput = Pick<Layout, 'landmarks' | 'namedRoads' | 'roads'>;

// 칸 네 모서리가 모든 차도 가장자리에서 0.5 m 밖에 있어야 한다
const offRoads = (roads: readonly Road[], x: number, z: number): boolean =>
  roads.every((r) =>
    [-1, 1].every((sx) =>
      [-1, 1].every(
        (sz) =>
          pointSegmentDistance({ x: x + (sx * CELL) / 2, z: z + (sz * CELL) / 2 }, r.a, r.b) >
          r.width / 2 + 0.5,
      ),
    ),
  );

function islandPlan(L: PlanInput): PlazaPlan['island'] {
  const gate = L.landmarks.find((l) => l.id === 'sungnyemun');
  if (!gate) return null;
  const obb = sungnyemunIsland(gate);
  const near = L.roads.filter((r) => pointSegmentDistance(obb, r.a, r.b) < 80);
  const stone: { x: number; z: number }[] = [];
  const grass: { x: number; z: number }[] = [];
  for (let u = -obb.hw + CELL / 2; u < obb.hw; u += CELL) {
    for (let v = -obb.hd + CELL / 2; v < obb.hd; v += CELL) {
      const o = toWorld(u, v, obb.rotY);
      const p = { x: obb.x + o.x, z: obb.z + o.z };
      if (!offRoads(near, p.x, p.z)) continue;
      const paved = Math.abs(u + 12) < 19 && Math.abs(v) < 14; // 문(섬 가운데에서 로컬 -x 12 m) 둘레는 돌, 밖은 잔디. 격자와 같은 축이라 가장자리가 곧다
      (paved ? stone : grass).push(p);
    }
  }
  return { obb, stone, grass };
}

type P2 = { x: number; z: number };

// 칸 사각형을 도로 r의 가장자리 바깥(중심 쪽)만 남게 자른다
function clipCell(pts: P2[], r: Road, keep: number, sign: number): P2[] {
  const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z) || 1;
  const nx = -(r.b.z - r.a.z) / len;
  const nz = (r.b.x - r.a.x) / len;
  const f = (p: P2): number => sign * ((p.x - r.a.x) * nx + (p.z - r.a.z) * nz) - keep;
  const out: P2[] = [];
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length] as P2;
    const fp = f(p);
    const fq = f(q);
    if (fp >= 0) out.push(p);
    if (fp >= 0 !== fq >= 0) {
      const t = fp / (fp - fq);
      out.push({ x: p.x + (q.x - p.x) * t, z: p.z + (q.z - p.z) * t });
    }
  });
  return out;
}

function lawnPlan(L: PlanInput, pave: Rect, roadX0: number): PlazaPlan['lawn'] {
  const near = L.roads.filter(
    (r) => Math.min(r.a.z, r.b.z) < pave.z1 + 60 && Math.max(r.a.x, r.b.x) > roadX0 - 40,
  );
  const out: PlazaPlan['lawn'] = [];
  const h = CELL / 2 + 0.05;
  for (let x = roadX0 + CELL / 2; x < pave.x1; x += CELL) {
    for (let z = pave.z1 - 48 + CELL / 2; z < pave.z1 + 40; z += CELL) {
      if (x - h >= pave.x0 && z < pave.z1 + CELL / 2) continue; // 광장 포장 아래. 걸친 칸은 포장 판이 덮는다
      let pts: P2[] = [
        { x: x - h, z: z - h },
        { x: x + h, z: z - h },
        { x: x + h, z: z + h },
        { x: x - h, z: z + h },
      ];
      if (!offRoads(near, x, z)) {
        const r = near.reduce((m, q) =>
          pointSegmentDistance({ x, z }, q.a, q.b) < pointSegmentDistance({ x, z }, m.a, m.b)
            ? q
            : m,
        ); // 가장 가까운 토막 하나로만 자른다. 원호 이음매마다 모든 선으로 자르면 칸이 사라져 계단이 남는다
        const side = (p: P2): number =>
          (p.x - r.a.x) * -(r.b.z - r.a.z) + (p.z - r.a.z) * (r.b.x - r.a.x);
        const far = pts.reduce((m, p) => (Math.abs(side(p)) > Math.abs(side(m)) ? p : m));
        pts = clipCell(pts, r, r.width / 2 + 0.1, Math.sign(side(far)) || 1);
        if (pts.length < 3) continue;
      }
      const c = pts.reduce((m, p) => ({ x: m.x + p.x / pts.length, z: m.z + p.z / pts.length }), {
        x: 0,
        z: 0,
      });
      if (near.some((q) => pointSegmentDistance(c, q.a, q.b) <= q.width / 2 + 0.3)) continue;
      out.push({ x: c.x, z: c.z, pts });
    }
  }
  return out;
}

export function planPlaza(L: PlanInput): PlazaPlan | null {
  const lm = L.landmarks.find((l) => l.id === 'gwanghwamun-plaza');
  const sejong = L.namedRoads.find((r) => r.id === 'rd-sejong');
  const sajik = L.namedRoads.find((r) => r.id === 'rd-sajik');
  if (!lm || !sejong || !sajik) return null;
  const core = {
    x0: lm.x - lm.w / 2,
    x1: lm.x + lm.w / 2,
    z0: lm.z - lm.d / 2,
    z1: lm.z + lm.d / 2,
  };
  const roadEdge = (sejong.points[0]?.x ?? core.x0) + sejong.width / 2;
  const north = (sajik.points[0]?.z ?? core.z0) + sajik.width / 2 + 0.5;
  const pave = { x0: roadEdge + 0.3, x1: core.x1 + 3, z0: north, z1: core.z1 };
  const y = terrainHeight(lm.x, lm.z) + SIDEWALK_H;
  const trees: PlazaPlan['trees'] = [];
  const westX = (roadEdge + core.x0) / 2;
  for (let z = core.z0 + 4; z <= core.z1 - 3; z += TREE_STEP) {
    trees.push({ x: westX, z }, { x: core.x1 - 5.5, z: z + TREE_STEP / 2 });
  }
  const planters: Rect[] = [];
  for (let z = core.z0 + 8; z + 16 <= core.z1 - 6; z += 22) {
    planters.push({ x0: core.x0 + 2, x1: core.x0 + 4.5, z0: z, z1: z + 16 });
  }
  const sejongAt = { x: lm.x, z: core.z0 + lm.d * 0.42 };
  const yiAt = { x: lm.x, z: core.z1 - 18 };
  const jets: PlazaPlan['jets'] = [];
  for (let i = 0; i < 4; i++) {
    for (let j = -3; j <= 3; j++) jets.push({ x: lm.x + j * 2.4, z: sejongAt.z + 12 + i * 3 });
  }
  const pillars = [
    { x: core.x0 + 6, z: core.z0 + 3 },
    { x: core.x1 - 9, z: core.z0 + 3 },
    { x: core.x0 + 6, z: core.z1 - 3 },
    { x: core.x1 - 9, z: core.z1 - 3 },
  ];
  const lamps: PlazaPlan['lamps'] = [];
  for (let z = core.z0 + 9; z < core.z1 - 4; z += LAMP_STEP) {
    lamps.push({ x: core.x0 - 1, z, y }, { x: core.x1 + 1.6, z: z + LAMP_STEP / 2, y });
  }
  const roadX0 = (sejong.points[0]?.x ?? core.x0) - sejong.width / 2;
  return {
    y,
    pave,
    core,
    trees,
    planters,
    channel: { x0: core.x1 - 2.6, x1: core.x1 - 1.2, z0: core.z0 + 2, z1: core.z1 - 2 },
    jets,
    sejong: sejongAt,
    yi: yiAt,
    pillars,
    lamps,
    lawn: lawnPlan(L, pave, roadX0),
    island: islandPlan(L),
  };
}

const wash = (hex: number, y0: number, gain: number, reach: number): Style =>
  style(FACADE.emissive, hex, { param: -gain, windowY: y0, cellH: reach });

function slab(g: GeoBuilder, r: Rect, y: number, h: number, s: Style): void {
  g.box((r.x0 + r.x1) / 2, y, (r.z0 + r.z1) / 2, r.x1 - r.x0, h, r.z1 - r.z0, 0, s);
}

function joints(g: GeoBuilder, c: Rect, y: number): void {
  const s = plain(JOINT, 0.9);
  const t = 0.18;
  for (let z = c.z0 + JOINT_STEP; z < c.z1; z += JOINT_STEP) {
    slab(g, { x0: c.x0, x1: c.x1, z0: z - t / 2, z1: z + t / 2 }, y, 0.01, s);
  }
  for (let x = c.x0 + JOINT_STEP; x < c.x1; x += JOINT_STEP) {
    slab(g, { x0: x - t / 2, x1: x + t / 2, z0: c.z0, z1: c.z1 }, y, 0.01, s);
  }
}

// 아래에서 위로 비추는 투광 받침: 기단 모서리의 작은 등
function uplights(g: GeoBuilder, x: number, z: number, hw: number, hd: number, y: number): void {
  const lamp = glow(WARM, 3);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) g.box(x + sx * hw, y, z + sz * hd, 0.35, 0.18, 0.35, 0, lamp);
  }
}

// 세종대왕 좌상: 넓은 2단 기단 위 어좌에 앉아 책을 든 모습(남향)
function sejongStatue(g: GeoBuilder, p: { x: number; z: number }, y: number): void {
  const { x, z } = p;
  const base = plain(PEDESTAL, 0.6);
  g.box(x, y, z, 12, 1.6, 8, 0, base);
  g.box(x, y + 1.6, z, 8, 2.4, 5.6, 0, wash(PEDESTAL, y + 1.6, 1.6, 3));
  uplights(g, x, z, 6.4, 4.4, y);
  const t = y + 4;
  const b = wash(BRONZE, t, 3, 9); // 궁 전각 wash(5~14)보다 어둡게
  g.box(x, t, z - 1.5, 4.4, 3.4, 0.6, 0, b); // 등받이
  g.box(x, t, z, 4.2, 1.6, 3.2, 0, b); // 어좌
  g.box(x, t + 1.6, z + 0.4, 3.6, 0.9, 2.8, 0, b); // 무릎
  g.box(x, t, z + 1.7, 3.4, 1.7, 0.7, 0, b); // 옷자락
  g.box(x, t + 2.3, z - 0.5, 2.6, 2.3, 1.6, 0, b); // 몸통
  g.box(x, t + 4.4, z - 0.5, 3.3, 0.6, 1.8, 0, b); // 어깨
  g.place(UNIT_ICO, x, t + 5.6, z - 0.4, 0.75, 0.85, 0.75, 0.4, b); // 머리
  g.box(x, t + 6.1, z - 0.5, 1.1, 0.9, 1.0, 0, b); // 익선관
  g.box(x, t + 6.5, z - 0.9, 1.9, 0.35, 0.2, 0, b);
  g.box(x - 0.7, t + 2.4, z + 1.2, 1.0, 0.2, 0.75, 0.2, b); // 책
}

// 이순신 장군 동상: 높은 기단 위에 칼을 짚고 선 갑옷 입상(남향)
function yiStatue(g: GeoBuilder, p: { x: number; z: number }, y: number): void {
  const { x, z } = p;
  const base = plain(PEDESTAL, 0.6);
  g.box(x, y, z, 7, 1.2, 7, 0, base);
  g.box(x, y + 1.2, z, 4.6, 9, 4.6, 0, wash(PEDESTAL, y + 1.2, 2, 8));
  g.box(x, y + 10.2, z, 5.2, 0.6, 5.2, 0, base);
  uplights(g, x, z, 3.2, 3.2, y + 1.2);
  const t = y + 10.8;
  const b = wash(BRONZE, t - 2, 3, 9);
  g.box(x, t, z, 1.9, 3.2, 1.3, 0, b); // 갑옷 자락과 다리
  g.box(x, t + 3.2, z, 1.8, 1.9, 1.1, 0, b); // 몸통
  g.box(x, t + 4.9, z, 2.6, 0.5, 1.3, 0, b); // 어깨
  g.place(UNIT_ICO, x, t + 5.75, z, 0.5, 0.6, 0.5, 0.3, b); // 머리
  g.place(UNIT_CONE8, x, t + 6.1, z, 0.68, 1.1, 0.68, 0, b); // 투구
  g.box(x, t + 0.4, z + 1.0, 0.16, 3.8, 0.16, 0, b); // 칼
  g.box(x, t + 3.4, z + 0.9, 0.9, 0.4, 0.5, 0, b); // 칼자루를 쥔 손
}

function pillar(g: GeoBuilder, p: { x: number; z: number }, y: number): void {
  g.box(p.x, y, p.z, 0.5, 2.3, 0.5, 0, plain(STEEL, 0.4));
  const lit = glow(CYAN, 1.1);
  g.box(p.x, y + 0.5, p.z, 0.54, 1.5, 0.08, 0, lit);
  g.box(p.x, y + 0.5, p.z, 0.08, 1.5, 0.54, 0, lit);
  g.box(p.x, y + 2.3, p.z, 0.6, 0.06, 0.6, 0, lit);
}

// 지면을 따라가는 칸 하나(rotY로 돌린 CELL 정사각형)
function cell(g: GeoBuilder, x: number, z: number, rotY: number, lift: number, s: Style): void {
  const h = CELL / 2 + 0.05;
  const idx = [
    [-h, -h],
    [h, -h],
    [h, h],
    [-h, h],
  ].map(([u = 0, v = 0]) => {
    const o = toWorld(u, v, rotY);
    const px = x + o.x;
    const pz = z + o.z;
    return g.vertex([px, terrainHeight(px, pz) + lift, pz], [0, 1, 0], px, s);
  });
  const [a, b, c, d] = idx as [number, number, number, number];
  g.tri(a, c, b);
  g.tri(a, d, c);
}

// 가로등과 그 아래 따뜻한 빛 웅덩이(lakeside와 같은 방식). 가장자리 정점은 wash 높이를 멀리 둬 0으로 녹는다
function lamp(g: GeoBuilder, x: number, z: number, y: number, floor: number): void {
  g.place(UNIT_CYL8, x, y, z, 0.09, 5, 0.09, 0, plain(STEEL, 0.5));
  g.place(UNIT_ICO, x, y + 5.15, z, 0.35, 0.3, 0.35, 0, glow(WARM, 3.2));
  const r = 4.5;
  const py = y + 0.03;
  const i0 = g.vertex([x, py, z], [0, 1, 0], 2, wash(POOL, py, 6, 1));
  const rim = wash(floor, py - 6, 6, 1);
  const n = 10;
  const ring: number[] = [];
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2;
    ring.push(g.vertex([x + Math.cos(a) * r, py, z + Math.sin(a) * r], [0, 1, 0], 2, rim));
  }
  for (let k = 0; k < n; k++) g.tri(i0, ring[(k + 1) % n] as number, ring[k] as number);
}

// 광장 남쪽 끝: 낮은 옹벽과 갓돌, 뒤 잔디 비탈의 나무 줄
function southEdge(g: GeoBuilder, plan: PlazaPlan): void {
  const { pave } = plan;
  const g0 = plan.y - SIDEWALK_H;
  const w = pave.x1 - pave.x0;
  const cx = (pave.x0 + pave.x1) / 2;
  g.box(cx, g0, pave.z1 + 0.6, w, 1.3, 1.2, 0, plain(PEDESTAL, 0.7));
  g.box(cx, g0 + 1.3, pave.z1 + 0.6, w + 0.4, 0.15, 1.5, 0, plain(GRANITE, 0.6));
  let i = 0;
  for (let x = pave.x0 + 3; x < pave.x1 - 2; x += TREE_STEP) {
    const z = pave.z1 + 5;
    tree(
      g,
      { kind: 'tree', x, y: terrainHeight(x, z), z, rotY: 0, seed: 0x7b1 + i++ * 104729 },
      {
        base: false,
      },
    );
  }
}

function island(g: GeoBuilder, isl: NonNullable<PlazaPlan['island']>): void {
  const { obb } = isl;
  const stone = plain(PEDESTAL, 0.7);
  const grass = plain(LAWN, 0.95);
  for (const p of isl.stone) cell(g, p.x, p.z, obb.rotY, SIDEWALK_H + 0.03, stone);
  for (const p of isl.grass) cell(g, p.x, p.z, obb.rotY, 0.1, grass);
  for (const [u, v] of [
    [-obb.hw + 4, -obb.hd + 4],
    [-obb.hw + 4, obb.hd - 4],
    [obb.hw - 4, -obb.hd + 4],
    [obb.hw - 4, obb.hd - 4],
  ] as const) {
    const o = toWorld(u, v, obb.rotY);
    const x = obb.x + o.x;
    const z = obb.z + o.z;
    const near = [...isl.stone, ...isl.grass].some((p) => Math.hypot(p.x - x, p.z - z) < 2);
    if (near) lamp(g, x, z, terrainHeight(x, z) + 0.1, LAWN);
  }
}

export function emitPlaza(g: GeoBuilder, plan: PlazaPlan): void {
  const { y, core } = plan;
  const g0 = y - SIDEWALK_H;
  slab(g, plan.pave, g0, SIDEWALK_H, plain(WALK, 0.85));
  slab(g, core, g0, SIDEWALK_H + 0.02, plain(GRANITE, 0.7));
  joints(g, core, y + 0.02);
  for (const r of plan.planters) {
    slab(g, r, y, 0.5, plain(PEDESTAL, 0.7));
    slab(
      g,
      { x0: r.x0 + 0.2, x1: r.x1 - 0.2, z0: r.z0 + 0.2, z1: r.z1 - 0.2 },
      y + 0.5,
      0.05,
      plain(SOIL, 0.95),
    );
    for (let z = r.z0 + 1.2; z < r.z1 - 0.8; z += 1.6) {
      g.place(UNIT_ICO, (r.x0 + r.x1) / 2, y + 0.75, z, 0.9, 0.45, 0.8, z, plain(BLOOM, 0.9));
    }
  }
  const c = plan.channel;
  slab(g, c, y + 0.02, 0.02, plain(WATER, 0.1));
  slab(
    g,
    { x0: c.x0 + 0.6, x1: c.x0 + 0.75, z0: c.z0, z1: c.z1 },
    y + 0.04,
    0.01,
    glow(CYAN, 0.35),
  ); // 물길 바닥 빛줄
  for (const j of plan.jets) g.box(j.x, y + 0.02, j.z, 0.35, 0.02, 0.35, 0, glow(CYAN, 0.6));
  plan.trees.forEach((t, i) =>
    tree(g, { kind: 'tree', x: t.x, y: g0, z: t.z, rotY: 0, seed: 0x6a3d + i * 7919 }),
  );
  sejongStatue(g, plan.sejong, y);
  yiStatue(g, plan.yi, y);
  for (const p of plan.pillars) pillar(g, p, y);
  for (const l of plan.lamps) lamp(g, l.x, l.z, l.y, GRANITE);
  const lawn = plain(LAWN, 0.95);
  for (const c of plan.lawn) {
    const base = c.pts.map((p) =>
      g.vertex([p.x, terrainHeight(p.x, p.z) + 0.06, p.z], [0, 1, 0], p.x, lawn),
    );
    for (let i = 1; i < base.length - 1; i++)
      g.tri(base[0] as number, base[i + 1] as number, base[i] as number);
  }
  southEdge(g, plan);
  if (plan.island) island(g, plan.island);
}

export function createGwanghwamunPlaza(
  L: PlanInput,
  parent: THREE.Group,
  material: THREE.Material,
): { dispose(): void } | null {
  const plan = planPlaza(L);
  if (!plan) return null;
  const cx = (plan.core.x0 + plan.core.x1) / 2;
  const cz = (plan.core.z0 + plan.core.z1) / 2;
  const g = new GeoBuilder(cx, cz);
  emitPlaza(g, plan);
  const geo = g.build();
  if (!geo) return null;
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'gwanghwamun-plaza';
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
