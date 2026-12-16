import * as THREE from 'three';
import type { Road } from '../city/types';
import { NEON } from '../core/palette';
import { setInstanceAttributes, toInstanced } from './geom';
import { GlowMode, glowMaterial } from './glow';
import type { NeonUniforms } from './glsl';
import { ALL_RED_S, CYCLE_S, ZONE_PAD_M, type Junction, type TrafficPlan } from './signals';

export const HEAD_H = 6; // m, 차로 위에 걸린 신호등 높이
const HEAD_R = 0.45; // m, 등 반지름
const HEAD_IN = 1.5; // m, 길 가장자리에서 차로 쪽으로

export interface SignalHead {
  x: number;
  y: number;
  z: number;
  fx: number; // 등이 바라보는 쪽(다가오는 차 쪽)
  fz: number;
  green0: number; // s, uTime mod CYCLE_S에서 초록이 켜지는 때
  green: number; // s, 초록 길이
}

// 교차로 구역마다 다가오는 쪽 정지선 위, 진행 방향 오른쪽 차로 위에 등 하나
export function signalHeads(
  plan: Pick<TrafficPlan, 'zones' | 'junctions'>,
  roads: readonly Road[],
  groundY: (x: number, z: number, road: Road) => number,
): SignalHead[] {
  const byId = new Map(roads.map((r) => [r.id, r]));
  const out: SignalHead[] = [];
  for (const [roadId, zones] of plan.zones) {
    const r = byId.get(roadId);
    if (!r) continue;
    const L = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
    const dx = (r.b.x - r.a.x) / L;
    const dz = (r.b.z - r.a.z) / L;
    const side = r.width / 2 - HEAD_IN;
    for (const z of zones) {
      const J = plan.junctions[z.j] as Junction;
      const [g0, g1] = J.green[z.c] as readonly [number, number];
      for (const dir of [1, -1] as const) {
        const s = dir > 0 ? z.s0 + ZONE_PAD_M - 2 : z.s1 - ZONE_PAD_M + 2; // 횡단보도 바로 앞
        if (s < 0 || s > L) continue;
        const x = r.a.x + dx * s - dz * side * dir;
        const zz = r.a.z + dz * s + dx * side * dir;
        out.push({
          x,
          y: groundY(x, zz, r) + HEAD_H,
          z: zz,
          fx: -dx * dir,
          fz: -dz * dir,
          green0: (((J.offset + g0) % CYCLE_S) + CYCLE_S) % CYCLE_S,
          green: g1 - g0,
        });
      }
    }
  }
  return out;
}

export function buildTrafficLights(shared: NeonUniforms, heads: readonly SignalHead[]): THREE.Mesh {
  const n = heads.length;
  const iPos = new Float32Array(n * 4);
  const iColor = new Float32Array(n * 4);
  const iParam = new Float32Array(n * 4);
  heads.forEach((h, i) => {
    iPos.set([h.x, h.y, h.z, HEAD_R], i * 4);
    iColor.set([h.fx, 0, h.fz, 0], i * 4);
    iParam.set([h.green0, h.green, ALL_RED_S, CYCLE_S], i * 4);
  });
  const geo = setInstanceAttributes(toInstanced(new THREE.PlaneGeometry(2, 2)), n, {
    iPos: { size: 4, data: iPos },
    iColor: { size: 4, data: iColor },
    iParam: { size: 4, data: iParam },
  });
  const color = (hex: number, k: number): THREE.Color => new THREE.Color(hex).multiplyScalar(k);
  const mat = glowMaterial(shared, GlowMode.signal, {
    uniforms: {
      uGlowA: { value: color(NEON.neonTeal.hex, 2.2) }, // 초록
      uGlowB: { value: color(NEON.neonAmber.hex, 2.2) }, // 전적색 동안 노랑
      uHead: { value: color(NEON.neonRed.hex, 2.2) },
    },
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'neon-traffic-lights';
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  return mesh;
}
