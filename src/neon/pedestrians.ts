import * as THREE from 'three';
import { NEON } from '../core/palette';
import type { Env } from '../core/types';
import type { Layout } from '../city/layout';
import type { CrossingWindow } from './signals';
import type { NeonUniforms } from './glsl';
import { TRACK_GLSL } from './sidewalks';
import { buildRobots } from './robotMesh';
import { WALK, WalkerIndex, crossingPlan, crowdAt, planStreetLife } from './walkers';

export const PED_MAX = 1000; // 20삼각형 × 1000 = 장면당 2만 삼각형
const PED_LOW = 400; // low(폰 기본)는 수만 줄인다
const RADIUS = 170; // m
const CELL = 40; // m, 카메라가 이 칸을 넘을 때만 다시 고른다
const MAX_CAM_Y = 160; // m, 이보다 높으면 그리지 않는다

const BODY = 0;
const UMB_TOP = 2;
const UMB_RIM = 3;

// 몸통 각기둥 8 + 머리 쌍각뿔 8 + 우산(맑으면 손에 든 기기) 4 = 20삼각형
const at = (arr: readonly THREE.Vector3[], i: number): THREE.Vector3 => arr[i % 4] as THREE.Vector3;

export function pedestrianGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const nrm: number[] = [];
  const part: number[] = [];
  const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, k: number, kc = k): void => {
    const n = new THREE.Vector3()
      .subVectors(b, a)
      .cross(new THREE.Vector3().subVectors(c, a))
      .normalize();
    for (const [p, kk] of [
      [a, k],
      [b, kc],
      [c, kc],
    ] as const) {
      pos.push(p.x, p.y, p.z);
      nrm.push(n.x, n.y, n.z);
      part.push(kk);
    }
  };
  const ring = (y: number, hx: number, hz: number): THREE.Vector3[] => [
    new THREE.Vector3(-hx, y, -hz),
    new THREE.Vector3(hx, y, -hz),
    new THREE.Vector3(hx, y, hz),
    new THREE.Vector3(-hx, y, hz),
  ];
  const lo = ring(0, 0.09, 0.08);
  const hi = ring(1.42, 0.25, 0.14);
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    tri(at(lo, i), at(lo, j), at(hi, j), BODY);
    tri(at(lo, i), at(hi, j), at(hi, i), BODY);
  }
  const top = new THREE.Vector3(0, 1.8, 0);
  const chin = new THREE.Vector3(0, 1.44, 0);
  const head = ring(1.6, 0.13, 0.14);
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    tri(top, at(head, j), at(head, i), 1);
    tri(chin, at(head, i), at(head, j), 1);
  }
  const apex = new THREE.Vector3(0, 2.3, 0);
  const rim = ring(1.98, 0.55, 0.55);
  for (let i = 0; i < 4; i++) tri(apex, at(rim, (i + 1) % 4), at(rim, i), UMB_TOP, UMB_RIM);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1));
  return g;
}

const VERT_PARS = /* glsl */ `
uniform float uTime;
uniform float uRain;
uniform float uCrowd;
uniform float uNight;
uniform float uPower;
uniform vec3 uRimGlow;
uniform vec3 uDeviceGlow;
attribute float aPart;
attribute vec4 iA;
attribute vec4 iB;
attribute vec4 iP;
attribute vec4 iX;
attribute vec3 iColor;
attribute vec3 iUmb;
varying vec3 vPed;
varying vec3 vGlow;
${TRACK_GLSL}
void pedFrame(out vec3 P, out vec3 F, out vec3 R, out float show, out float moving) {
  vec3 a = iA.xyz;
  vec3 b = iB.xyz;
  float len = max(length(b.xz - a.xz), 0.01);
  float s;
  float fwd;
  if (iA.w < 0.5) {
    vec2 tf;
    trackFrame(a, b, iX.x, iX.y, iP.x, iB.w, uTime, P, tf);
    F = vec3(tf.x, 0.0, tf.y);
    R = vec3(-tf.y, 0.0, tf.x);
    moving = 1.0;
    P.y += abs(sin(uTime * 6.5 + iP.w * 6.28)) * 0.05;
    show = step(iP.z, uCrowd);
    return;
  } else if (iX.x > 0.0) {
    float walk = len / iX.w;
    float x = uTime - iX.y;
    float k = floor(x / iX.x);
    float f = x - k * iX.x - iX.z; // s, 이번 주기 출발부터
    float dk = mod(k, 2.0) > 0.5 ? -1.0 : 1.0; // 홀수 주기는 b에서 a로
    float q = clamp(f / walk, 0.0, 1.0);
    s = dk > 0.0 ? q : 1.0 - q;
    moving = step(0.0, f) * step(f, walk);
    fwd = f > walk ? -dk : dk; // 기다릴 때는 건널 쪽을 본다
  } else {
    s = 0.0;
    fwd = 1.0;
    moving = 0.0;
  }
  vec2 d = (b.xz - a.xz) / len * fwd;
  F = vec3(d.x, 0.0, d.y);
  R = vec3(-d.y, 0.0, d.x);
  P = mix(a, b, s);
  P.xz += (1.0 - moving) * R.xz * sin(uTime * 0.7 + iP.y) * 0.04;
  P.y += moving * abs(sin(uTime * 6.5 + iP.w * 6.28)) * 0.05;
  show = step(iP.z, uCrowd);
}
`;

export interface Pedestrians {
  mesh: THREE.Object3D; // 보행자와 인도 로봇
  people: THREE.Mesh;
  count: number;
  update(camera: THREE.Vector3, env: Env): void;
  dispose(): void;
}

export function buildPedestrians(
  shared: NeonUniforms,
  L: Layout,
  windowAt: (roadId: number, s: number) => CrossingWindow,
): Pedestrians {
  const { walkers, robots: bots } = planStreetLife(L);
  const robots = buildRobots(shared, bots, windowAt);
  const index = new WalkerIndex(walkers);
  const plans = walkers.map((w) => crossingPlan(w, windowAt(w.road, w.s), w.delay / 6.28));
  const geo = new THREE.InstancedBufferGeometry();
  const base = pedestrianGeometry();
  for (const [name, attr] of Object.entries(base.attributes)) geo.setAttribute(name, attr);
  const iA = new Float32Array(PED_MAX * 4);
  const iB = new Float32Array(PED_MAX * 4);
  const iP = new Float32Array(PED_MAX * 4);
  const iX = new Float32Array(PED_MAX * 4);
  const iColor = new Float32Array(PED_MAX * 3);
  const iUmb = new Float32Array(PED_MAX * 3);
  const attrs = {
    iA: new THREE.InstancedBufferAttribute(iA, 4),
    iB: new THREE.InstancedBufferAttribute(iB, 4),
    iP: new THREE.InstancedBufferAttribute(iP, 4),
    iX: new THREE.InstancedBufferAttribute(iX, 4),
    iColor: new THREE.InstancedBufferAttribute(iColor, 3),
    iUmb: new THREE.InstancedBufferAttribute(iUmb, 3),
  };
  for (const [name, a] of Object.entries(attrs)) {
    a.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute(name, a);
  }
  geo.instanceCount = 0;

  const uRain = { value: 0 };
  const uCrowd = { value: 1 };
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0 });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uTime: shared.uTime,
      uNight: shared.uNight,
      uPower: shared.uPower,
      uRain,
      uCrowd,
      uRimGlow: { value: new THREE.Color(NEON.neonTeal.hex).multiplyScalar(0.45) },
      uDeviceGlow: { value: new THREE.Color(NEON.neonCyan.hex).multiplyScalar(1.2) },
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_PARS}`)
      .replace(
        '#include <beginnormal_vertex>',
        `vec3 pP; vec3 pF; vec3 pR; float pShow; float pMove;
        pedFrame(pP, pF, pR, pShow, pMove);
        float rainy = smoothstep(0.15, 0.4, uRain);
        bool umb = aPart > 1.5;
        vPed = umb ? iUmb : (aPart > 0.5 ? iColor * 0.6 + vec3(0.05, 0.035, 0.03) : iColor);
        float lit = uNight * uPower;
        vGlow = umb ? mix(uDeviceGlow * 0.5, uRimGlow * step(2.5, aPart), rainy) * lit : vPed * 0.25 * lit; // 밤에 실루엣이 노면에서 떨어져 보이게
        vec3 local = position;
        if (umb) local = mix(vec3(0.16, 1.12, 0.2) + vec3(position.x, 0.0, position.z) * 0.16, position, rainy);
        vec3 objectNormal = pR * normal.x + vec3(0.0, normal.y, 0.0) + pF * normal.z;
        #ifdef USE_TANGENT
          vec3 objectTangent = vec3(tangent.xyz);
        #endif`,
      )
      .replace(
        '#include <begin_vertex>',
        'vec3 transformed = pP + (pR * local.x + vec3(0.0, local.y, 0.0) + pF * local.z) * pShow * (0.92 + 0.16 * iP.w);',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPed;\nvarying vec3 vGlow;')
      .replace('#include <color_fragment>', 'diffuseColor.rgb = vPed;')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vGlow;',
      );
  };
  mat.customProgramCacheKey = () => 'neon-pedestrian';

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'neon-pedestrians';
  mesh.frustumCulled = false;
  const group = new THREE.Group();
  group.name = 'neon-street-life';
  group.add(mesh, robots.mesh);

  const color = new THREE.Color();
  let cellX = Number.NaN;
  let cellZ = Number.NaN;
  let cap = PED_MAX;
  const select = (x: number, z: number): void => {
    const ids = index.near(x, z, RADIUS, cap);
    ids.forEach((id, i) => {
      const w = walkers[id];
      const plan = plans[id];
      if (!w || !plan) return;
      iA.set([w.a[0], w.a[1], w.a[2], w.kind], i * 4);
      iB.set([w.b[0], w.b[1], w.b[2], w.speed], i * 4);
      iP.set([w.phase, w.delay, w.act, (id % 97) / 97], i * 4);
      if (w.kind === WALK) iX.set([w.side, w.shift, 0, 0], i * 4);
      else iX.set([plan.period, plan.t0, plan.start, plan.speed], i * 4);
      color.setHex(w.color).toArray(iColor, i * 3);
      color.setHex(w.umbrella).toArray(iUmb, i * 3);
    });
    for (const a of Object.values(attrs)) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, ids.length * a.itemSize);
      a.needsUpdate = true;
    }
    geo.instanceCount = ids.length;
  };

  return {
    mesh: group,
    people: mesh,
    count: walkers.length,
    update(camera, env) {
      robots.update(camera, env);
      mesh.visible = camera.y < MAX_CAM_Y;
      if (!mesh.visible) return;
      uRain.value = env.rain;
      uCrowd.value = crowdAt(env.timeOfDay);
      const cx = Math.floor(camera.x / CELL);
      const cz = Math.floor(camera.z / CELL);
      const want = env.quality === 'low' ? PED_LOW : PED_MAX;
      if (cx === cellX && cz === cellZ && want === cap) return;
      cap = want;
      cellX = cx;
      cellZ = cz;
      select(camera.x, camera.z);
    },
    dispose() {
      geo.dispose();
      base.dispose();
      mat.dispose();
      robots.dispose();
    },
  };
}
