import * as THREE from 'three';
import type { Road } from '../city/types';
import { NEON } from '../core/palette';
import { setInstanceAttributes, toInstancedUnlit } from './geom';
import { GlowMode, glowMaterial } from './glow';
import type { NeonUniforms } from './glsl';
import { ALL_RED_S, CYCLE_S, ZONE_PAD_M, type Junction, type TrafficPlan } from './signals';

export const HEAD_H = 6; // m, 차로 위에 걸린 신호등 높이
const HEAD_R = 0.45; // m, 등 반지름
const HEAD_IN = 1.5; // m, 길 가장자리에서 차로 쪽으로

interface SignalHead {
  x: number;
  y: number;
  z: number;
  fx: number; // 등이 바라보는 쪽(다가오는 차 쪽)
  fz: number;
  green0: number; // s, uTime mod CYCLE_S에서 초록이 켜지는 때
  green: number; // s, 초록 길이
  ox: number; // 길 가장자리 쪽(기둥이 서는 쪽)
  oz: number;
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
          ox: -dz * dir,
          oz: dx * dir,
        });
      }
    }
  }
  return out;
}

export const NEAR_POLES = 300; // 기둥을 그리는 가까운 등 수(등 4천여 개를 다 그리면 삼각형 20만 개)
export const POLE_R = 450; // m, 이보다 먼 등의 기둥은 한두 픽셀이라 그리지 않는다
export const POLE_OUT = HEAD_IN + 0.6; // m, 등에서 보도 위 기둥까지
export const ARM_UP = 0.55; // m, 팔은 등 바로 위
const POLE_W = 0.85; // 표지 기둥 원기둥(지름 약 0.2 m)에 곱하는 굵기
const ARM_W = 0.55;

// 기둥과 팔: 'sign-poles'의 단위 원기둥(높이 1, 바닥이 원점)에 곱할 행렬
export function signalPoles(heads: readonly SignalHead[]): THREE.Matrix4[] {
  const out: THREE.Matrix4[] = [];
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const dir = new THREE.Vector3();
  for (const h of heads) {
    const ground = h.y - HEAD_H;
    const px = h.x + h.ox * POLE_OUT;
    const pz = h.z + h.oz * POLE_OUT;
    const top = HEAD_H + ARM_UP + 0.25;
    out.push(
      new THREE.Matrix4().compose(
        new THREE.Vector3(px, ground, pz),
        q.identity(),
        new THREE.Vector3(POLE_W, top, POLE_W),
      ),
    );
    q.setFromUnitVectors(up, dir.set(-h.ox, 0, -h.oz));
    out.push(
      new THREE.Matrix4().compose(
        new THREE.Vector3(px, ground + HEAD_H + ARM_UP, pz),
        q,
        new THREE.Vector3(ARM_W, POLE_OUT + 0.3, ARM_W),
      ),
    );
  }
  return out;
}

// 카메라에서 r 안의 가까운 등 max개의 기둥과 팔(signalPoles와 같은 순서의 행렬 쌍)을 고르는 함수. 고른 등이 지난번과 같으면 null.
// 카메라가 도는 동안 계속 불려 새 객체를 만들지 않는다. 돌려준 배열은 다음 부름에 다시 쓴다
export function nearPoleFinder(
  heads: readonly SignalHead[],
  poles: readonly THREE.Matrix4[],
  r = POLE_R,
  max = NEAR_POLES,
): (x: number, z: number) => readonly THREE.Matrix4[] | null {
  const xs = Float64Array.from(heads, (h) => h.x);
  const zs = Float64Array.from(heads, (h) => h.z);
  const ids = new Int32Array(heads.length);
  const dist = new Float64Array(heads.length);
  const sorted = new Float64Array(heads.length);
  const shown = new Int32Array(max);
  let shownN = -1;
  const out: THREE.Matrix4[] = [];
  return (x, z) => {
    let n = 0;
    for (let i = 0; i < xs.length; i++) {
      const d = ((xs[i] as number) - x) ** 2 + ((zs[i] as number) - z) ** 2;
      if (d >= r * r) continue;
      ids[n] = i;
      dist[n++] = d;
    }
    let far = Infinity;
    if (n > max) {
      sorted.set(dist);
      far = sorted.subarray(0, n).sort()[max - 1] as number;
    }
    let k = 0;
    let same = true;
    for (let j = 0; j < n && k < max; j++) {
      if ((dist[j] as number) > far) continue;
      const i = ids[j] as number;
      if (shown[k] !== i) same = false;
      shown[k++] = i;
    }
    if (same && k === shownN) return null;
    shownN = k;
    out.length = k * 2;
    for (let j = 0; j < k; j++) {
      const i = shown[j] as number;
      out[j * 2] = poles[i * 2] as THREE.Matrix4;
      out[j * 2 + 1] = poles[i * 2 + 1] as THREE.Matrix4;
    }
    return out;
  };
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
  const geo = setInstanceAttributes(toInstancedUnlit(new THREE.PlaneGeometry(2, 2)), n, {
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
