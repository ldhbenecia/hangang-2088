// 노들섬: 섬 둘레 녹지와 산책로, 동쪽의 낮은 계단식 문화 시설 매스, 서쪽 나무 숲, 밤에는 산책로 가로등. 첫 프레임 뒤 동적 import (초기 묶음 밖)
// 한강대교와 한강철교가 섬 위를 지나므로 매스와 나무는 교량 폭 밖에만 둔다. 밤 조명은 wash와 발광뿐이라 실제 PointLight를 늘리지 않는다
import * as THREE from 'three';
import { pointSegmentDistance, toWorld } from '../city/math';
import type { Layout, Vec2 } from '../city/types';
import { GeoBuilder, UNIT_CYL8, type Style, type V3 } from './builder';
import { FACADE } from './params';
import { glow, plain, style } from './shapes';
import { tree } from './trees';

const LAWN = 0x355a2c;
const WALK = 0x67645d;
const HALL = 0xb9b4a8; // 문화 시설 노출 콘크리트
const ROOF_LAWN = 0x3f6634;
const STEEL = 0x24282c;
const WARM = 0xffcf96;
const RING = 48;
const WALK_IN = 2.5; // m, 섬 가장자리에서 산책로 바깥 선까지
const WALK_W = 3.5;
const LAMP_STEP = 2; // 둘레 칸마다 하나씩 건너 둔다

interface Mass {
  u: number;
  v: number;
  w: number;
  d: number;
  h: number;
}

export interface NodeulPlan {
  x: number;
  z: number;
  rotY: number;
  hw: number;
  hd: number;
  masses: Mass[];
  trees: Vec2[]; // 로컬 (u, v)
  bridges: { a: Vec2; b: Vec2; half: number }[];
}

type PlanInput = Pick<Layout, 'landmarks' | 'bridges'>;

const MASSES: readonly Mass[] = [
  { u: 0.3, v: -8, w: 28, d: 18, h: 6 },
  { u: 0.52, v: 2, w: 24, d: 24, h: 9 },
  { u: 0.72, v: -4, w: 18, d: 16, h: 5 },
]; // u는 반폭에 대한 비율

export function planNodeul(L: PlanInput): NodeulPlan | null {
  const lm = L.landmarks.find((l) => l.id === 'nodeul');
  if (!lm) return null;
  const hw = lm.w / 2;
  const hd = lm.d / 2;
  const bridges = L.bridges
    .filter((b) => b.island === 'nodeul')
    .map((b) => ({ a: b.a, b: b.b, half: b.width / 2 + 4 }));
  const world = (u: number, v: number): Vec2 => {
    const o = toWorld(u, v, lm.rotY);
    return { x: lm.x + o.x, z: lm.z + o.z };
  };
  const clear = (u: number, v: number, r: number): boolean =>
    bridges.every((br) => pointSegmentDistance(world(u, v), br.a, br.b) > br.half + r);
  const masses = MASSES.map((m) => ({ ...m, u: m.u * hw })).filter((m) =>
    clear(m.u, m.v, Math.hypot(m.w, m.d) / 2),
  );
  const trees: Vec2[] = [];
  for (let u = -hw + 14; u < hw - 10; u += 9) {
    for (const v of [-hd * 0.45, 0, hd * 0.45]) {
      const inside = (u / (hw - 10)) ** 2 + (v / (hd - 9)) ** 2 < 1;
      const free = masses.every(
        (m) => Math.abs(u - m.u) > m.w / 2 + 4 || Math.abs(v - m.v) > m.d / 2 + 4,
      );
      if (inside && free && u < hw * 0.15 && clear(u, v, 4)) trees.push({ x: u, z: v + (u % 2) });
    }
  }
  return { x: lm.x, z: lm.z, rotY: lm.rotY, hw, hd, masses, trees, bridges };
}

const wash = (hex: number, y0: number, gain: number, reach: number): Style =>
  style(FACADE.emissive, hex, { param: -gain, windowY: y0, cellH: reach });

export function emitNodeul(g: GeoBuilder, p: NodeulPlan): void {
  const W = (u: number, y: number, v: number): V3 => {
    const o = toWorld(u, v, p.rotY);
    return [p.x + o.x, y, p.z + o.z];
  };
  const up: V3 = [0, 1, 0];
  const edge = (k: number, inset: number, y: number): V3 => {
    const a = (k / RING) * Math.PI * 2;
    return W(Math.cos(a) * (p.hw - inset), y, Math.sin(a) * (p.hd - inset));
  };
  const lawn = plain(LAWN, 0.95);
  const c0 = g.vertex(W(0, 0.08, 0), up, 0, lawn);
  const inner: number[] = [];
  for (let k = 0; k < RING; k++) inner.push(g.vertex(edge(k, WALK_IN + WALK_W, 0.08), up, k, lawn));
  for (let k = 0; k < RING; k++) g.tri(c0, inner[(k + 1) % RING] as number, inner[k] as number);
  const walk = plain(WALK, 0.85);
  const ring = (k: number): [number, number] => [
    g.vertex(edge(k, WALK_IN + WALK_W, 0.1), up, k, walk),
    g.vertex(edge(k, WALK_IN, 0.1), up, k, walk),
  ];
  let prev = ring(0);
  for (let k = 1; k <= RING; k++) {
    const cur = ring(k % RING);
    g.tri(prev[0], cur[0], cur[1]);
    g.tri(prev[0], cur[1], prev[1]);
    prev = cur;
  }

  const pole = plain(STEEL, 0.5);
  const bulb = glow(WARM, 2.6);
  for (let k = 0; k < RING; k += LAMP_STEP) {
    const q = edge(k, WALK_IN + 0.4, 0);
    g.place(UNIT_CYL8, q[0], 0.1, q[2], 0.08, 3.6, 0.08, 0, pole);
    g.box(q[0], 3.7, q[2], 0.4, 0.28, 0.4, 0, bulb);
  }

  const hall = style(FACADE.punched, HALL, {
    cellW: 3,
    cellH: 3,
    winW: 2.4,
    winH: 2,
    windowY: 0.1,
    seed: 0x40de,
    lit: 0.8,
  });
  const roof = plain(ROOF_LAWN, 0.95);
  for (const m of p.masses) {
    const c = W(m.u, 0, m.v);
    g.box(c[0], 0.1, c[2], m.w, m.h, m.d, p.rotY, hall);
    g.box(c[0], m.h + 0.1, c[2], m.w + 0.6, 0.35, m.d + 0.6, p.rotY, roof); // 옥상 잔디
    g.box(c[0], 0.1, c[2], m.w + 0.2, 0.5, m.d + 0.2, p.rotY, wash(HALL, 0.1, 1.2, m.h * 0.5));
  }
  p.trees.forEach((t, i) => {
    const q = W(t.x, 0, t.z);
    tree(
      g,
      { kind: 'tree', x: q[0], y: 0.08, z: q[2], rotY: 0, seed: 0x40d1 + i * 7919 },
      { base: false },
    );
  });
}

export function createNodeul(
  L: PlanInput,
  parent: THREE.Group,
  material: THREE.Material,
): { dispose(): void } | null {
  const plan = planNodeul(L);
  if (!plan) return null;
  const g = new GeoBuilder(plan.x, plan.z);
  emitNodeul(g, plan);
  const geo = g.build();
  if (!geo) return null;
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'nodeul';
  mesh.position.set(plan.x, 0, plan.z);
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
