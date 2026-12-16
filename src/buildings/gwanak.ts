// 관악: 서울대 정문(샤 모양 문)과 신림 산동네 위에서 관악산 꼭대기로 오르는 케이블 리프트. 첫 프레임 뒤 동적 import (초기 묶음 밖)
// 정문은 글자를 그린 로고가 아니라 실존 구조물의 실루엣(ㅅ 다리 둘과 ㅑ 기둥)이다
import * as THREE from 'three';
import { NEON } from '../core/palette';
import { GWANAK_LIFT, SNU_GATE, terrainHeight } from '../city/layout';
import { toWorld } from '../city/math';
import type { Vec2 } from '../city/types';
import { GeoBuilder, type V3 } from './builder';
import { PROP } from './colors';
import { glow, plain } from './shapes';

const GATE_STEEL = 0x5a5e60;
const BAR = 2.2; // m, 문 부재 단면
const GATE_Y = 1.3; // 정문 높이 배율: 둘레 캠퍼스 건물(12~28 m) 사이에서 읽히게
const PYLONS = 4;
const PYLON_H = 22; // m, 지면 위 케이블 높이
const STATION_H = 8;
const CABLE_GAP = 2.2; // m, 오르내리는 두 줄 사이 반폭
const CABINS = 6;

type Stroke = readonly [number, number, number, number]; // 로컬 x0, y0, x1, y1

// 찻길(폭 10 m)은 x -6..7 사이로 지나간다
const GATE: readonly Stroke[] = [
  [-13, 0, -7.5, 17],
  [-9, 10, -6, 0],
  [7, 0, 7, 17],
  [7, 12, 11, 12],
  [7, 7, 11, 7],
  [-7.5, 17, 7, 17],
];

export function emitGate(g: GeoBuilder): void {
  const { x, z, rotY } = SNU_GATE;
  const y0 = terrainHeight(x, z);
  const W = (u: number, y: number): V3 => {
    const o = toWorld(u, 0, rotY);
    return [x + o.x, y0 + y, z + o.z];
  };
  const side = toWorld(0, 1, rotY);
  const steel = plain(GATE_STEEL, 0.45);
  for (const [u0, v0, u1, v1] of GATE) {
    g.beam(W(u0, v0 * GATE_Y), W(u1, v1 * GATE_Y), BAR, BAR, [side.x, 0, side.z], steel);
  }
  const strip = glow(NEON.windowWarm.hex, 1.3);
  g.beam(
    W(-7.5, 17 * GATE_Y - 1.2),
    W(7, 17 * GATE_Y - 1.2),
    0.2,
    BAR + 0.1,
    [side.x, 0, side.z],
    strip,
  ); // 밤에 상인방 아래 줄 불빛
}

export interface LiftPoint {
  x: number;
  z: number;
  ground: number;
  top: number;
}

export function liftPoints(a: Vec2 = GWANAK_LIFT[0], b: Vec2 = GWANAK_LIFT[1]): LiftPoint[] {
  const out: LiftPoint[] = [];
  for (let i = 0; i <= PYLONS + 1; i++) {
    const t = i / (PYLONS + 1);
    const x = a.x + (b.x - a.x) * t;
    const z = a.z + (b.z - a.z) * t;
    const ground = terrainHeight(x, z);
    const end = i === 0 || i === PYLONS + 1;
    out.push({ x, z, ground, top: ground + (end ? STATION_H : PYLON_H) });
  }
  return out;
}

export function emitLift(g: GeoBuilder): void {
  const pts = liftPoints();
  const [a, b] = GWANAK_LIFT;
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  const nx = -(b.z - a.z) / len;
  const nz = (b.x - a.x) / len;
  const yaw = Math.atan2(-(b.z - a.z), b.x - a.x);
  const steel = plain(PROP.exoSteel, 0.5);
  const cable = plain(PROP.pole, 0.4);
  const red = glow(NEON.neonRed.hex, 2.5);
  const teal = glow(NEON.neonTeal.hex, 1.4);
  pts.forEach((p, i) => {
    if (i === 0 || i === pts.length - 1) {
      g.box(p.x, p.ground - 1, p.z, 12, STATION_H + 1, 9, yaw, plain(PROP.roofPlant, 0.8));
      g.box(p.x, p.top - 0.6, p.z, 12.4, 0.3, 9.4, yaw, teal);
      return;
    }
    g.beam([p.x, p.ground, p.z], [p.x, p.top, p.z], 1.2, 1.2, [1, 0, 0], steel);
    const l: V3 = [p.x - nx * (CABLE_GAP + 1), p.top, p.z - nz * (CABLE_GAP + 1)];
    const r: V3 = [p.x + nx * (CABLE_GAP + 1), p.top, p.z + nz * (CABLE_GAP + 1)];
    g.beam(l, r, 0.6, 0.6, [0, 1, 0], steel);
    g.box(p.x, p.top + 0.3, p.z, 0.7, 0.7, 0.7, 0, red);
  });
  for (const s of [-1, 1]) {
    for (let i = 0; i < pts.length - 1; i++) {
      const p = pts[i] as LiftPoint;
      const q = pts[i + 1] as LiftPoint;
      g.beam(
        [p.x + nx * CABLE_GAP * s, p.top, p.z + nz * CABLE_GAP * s],
        [q.x + nx * CABLE_GAP * s, q.top, q.z + nz * CABLE_GAP * s],
        0.12,
        0.12,
        [0, 1, 0],
        cable,
      );
    }
  }
  const cabin = plain(PROP.liftShaft, 0.5);
  const lit = glow(NEON.windowWarm.hex, 1.5);
  for (let k = 0; k < CABINS; k++) {
    const s = k % 2 === 0 ? 1 : -1;
    const f = (k + 0.5) / CABINS;
    const seg = Math.min(pts.length - 2, Math.floor(f * (pts.length - 1)));
    const p = pts[seg] as LiftPoint;
    const q = pts[seg + 1] as LiftPoint;
    const t = f * (pts.length - 1) - seg;
    const x = p.x + (q.x - p.x) * t + nx * CABLE_GAP * s;
    const z = p.z + (q.z - p.z) * t + nz * CABLE_GAP * s;
    const y = p.top + (q.top - p.top) * t;
    g.beam([x, y - 1.6, z], [x, y, z], 0.1, 0.1, [1, 0, 0], cable);
    g.box(x, y - 4, z, 2.4, 2.4, 2.4, yaw, cabin);
    g.box(x, y - 3.2, z, 2.5, 0.8, 2.5, yaw, lit);
  }
}

export function createGwanak(
  parent: THREE.Group,
  material: THREE.Material,
): { dispose(): void } | null {
  const [a] = GWANAK_LIFT;
  const g = new GeoBuilder(a.x, a.z);
  emitGate(g);
  emitLift(g);
  const geo = g.build();
  if (!geo) return null;
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'gwanak';
  mesh.position.set(a.x, 0, a.z);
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
