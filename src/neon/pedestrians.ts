import * as THREE from 'three';
import { NEON } from '../core/palette';
import type { Env } from '../core/types';
import type { Layout } from '../city/layout';
import type { CrossingWindow } from './signals';
import type { NeonUniforms } from './glsl';
import { Builder, SIDES } from './robotBuilder';
import { BEHIND, BESIDE, TURN, buildRobots, type Robots } from './robotMesh';
import { TRACK_GLSL } from './sidewalks';
import {
  STAND,
  WALK,
  WalkerIndex,
  crossingPlan,
  crowdAt,
  planStreetLifeLater,
  type CrossPlan,
  type Walker,
} from './walkers';

export const PED_MAX = 1000;
const CROWD_STEPS = 20; // 시간대에 따른 사람 수를 이 단계로 올림해 다시 고른다
export const PED_TRIS = 68; // 한 사람 삼각형 수: 한 장면 6.8만
const PED_LOW = 400; // low(폰 기본)는 수만 줄인다
const RADIUS = 170; // m
const CELL = 40; // m, 카메라가 이 칸을 넘을 때만 다시 고른다
const MAX_CAM_Y = 160; // m, 이보다 높으면 그리지 않는다

const Part = { body: 0, head: 1, umbrella: 2, legs: 4, arms: 5, device: 6 } as const;

// 엉덩이 높이 0.85 m. 다리와 팔은 aPivot에서 셰이더가 흔든다(w: 위상, 0과 1은 반대 박자)
export function pedestrianGeometry(): THREE.BufferGeometry {
  const B = new Builder();
  for (const [sx, ph] of [
    [-1, 0],
    [1, 1],
  ] as const) {
    B.piv = [sx * 0.08, 0.85, 0, ph];
    B.box(sx * 0.08 - 0.055, sx * 0.08 + 0.055, 0, 0.86, -0.07, 0.07, Part.legs, SIDES);
    B.piv = [sx * 0.235, 1.38, 0, 1 - ph];
    B.box(sx * 0.235 - 0.04, sx * 0.235 + 0.04, 0.84, 1.4, -0.05, 0.05, Part.arms, SIDES);
  }
  B.piv = [0, 0, 0, -1];
  B.prism(4, 0.2, 0.27, 0.84, 1.44, Part.body, Part.body, 1, 0.5);
  B.box(-0.09, 0.09, 1.47, 1.71, -0.1, 0.1, Part.head);
  B.prism(6, 0.6, 0.02, 1.98, 2.24, Part.umbrella);
  B.box(0.1, 0.17, 1.12, 1.12, 0.12, 0.24, Part.device, ['py']);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(B.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(B.nrm, 3));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(B.part, 1));
  g.setAttribute('aPivot', new THREE.Float32BufferAttribute(B.pivot, 4));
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
attribute vec4 aPivot;
attribute vec4 iA;
attribute vec4 iB;
attribute vec4 iP;
attribute vec4 iX;
attribute vec3 iColor;
attribute vec3 iUmb;
varying vec3 vPed;
varying vec3 vGlow;
${TRACK_GLSL}
void pedFrame(out vec3 P, out vec2 F, out float moving, out float sit) {
  vec3 a = iA.xyz;
  vec3 b = iB.xyz;
  sit = 0.0;
  if (iA.w < 0.5) {
    trackFrame(a, b, iX.x, iX.y, iP.x, iB.w, uTime, P, F);
    moving = 1.0;
    return;
  }
  if (iA.w > 1.5) {
    P = a;
    sit = iX.y;
    float yaw = iX.x + sin(uTime * 0.21 + iP.y) * 0.25 * (1.0 - step(0.01, sit)); // 서 있으면 가끔 고개를 돌리듯 몸을 튼다
    F = vec2(sin(yaw), cos(yaw));
    moving = 0.0;
    return;
  }
  float len = max(length(b.xz - a.xz), 0.01);
  float s = 0.0;
  float fwd = 1.0;
  moving = 0.0;
  if (iX.x > 0.0) {
    float walk = len / iX.w;
    float x = uTime - iX.y;
    float k = floor(x / iX.x);
    float f = x - k * iX.x - iX.z; // s, 이번 주기 출발부터
    float dk = mod(k, 2.0) > 0.5 ? -1.0 : 1.0; // 홀수 주기는 b에서 a로
    float q = clamp(f / walk, 0.0, 1.0);
    s = dk > 0.0 ? q : 1.0 - q;
    moving = step(0.0, f) * step(f, walk);
    fwd = f > walk ? -dk : dk; // 기다릴 때는 건널 쪽을 본다
  }
  F = (b.xz - a.xz) / len * fwd;
  P = mix(a, b, s);
  P.xz += (1.0 - moving) * vec2(F.y, -F.x) * sin(uTime * 0.7 + iP.y) * 0.04;
}
`;

const VERT_BODY = /* glsl */ `
vec3 pP; vec2 pF2; float pMove; float pSit;
pedFrame(pP, pF2, pMove, pSit);
vec3 pF = vec3(pF2.x, 0.0, pF2.y);
vec3 pR = vec3(pF2.y, 0.0, -pF2.x);
float rainy = smoothstep(0.15, 0.4, uRain);
float show = step(iP.z, uCrowd);
float stride = uTime * 5.2 * iB.w + iP.w * 6.28;
vec3 local = position;
vec3 lNormal = normal;
if (aPivot.w >= 0.0) {
  bool leg = aPart > 3.5 && aPart < 4.5;
  float swing = (leg ? 0.42 : 0.3) * pMove * sin(stride + aPivot.w * 3.14159);
  float ang = pSit > 0.0 ? (leg ? -1.35 : -0.35) : swing;
  if (!leg && rainy > 0.5 && aPivot.x > 0.0) ang = -1.1; // 비 오면 오른팔로 우산을 든다
  float c = cos(ang);
  float s = sin(ang);
  vec3 v = local - aPivot.xyz;
  local = aPivot.xyz + vec3(v.x, v.y * c - v.z * s, v.y * s + v.z * c);
  lNormal = vec3(lNormal.x, lNormal.y * c - lNormal.z * s, lNormal.y * s + lNormal.z * c);
}
if (aPart > 1.5 && aPart < 2.5) local *= vec3(rainy, 1.0, rainy);
if (aPart > 1.5 && aPart < 2.5) local.y = mix(1.4, local.y, rainy);
float device = step(0.55, fract(iP.w * 7.13)) * (1.0 - rainy);
if (aPart > 5.5) local *= device;
pP.y += pMove * abs(sin(stride)) * 0.04 - pSit;
float tall = 0.92 + 0.16 * iP.w;
vec3 pants = iColor * 0.45 + 0.01;
vec3 skin = iColor * 0.35 + vec3(0.07, 0.05, 0.04);
vPed = aPart < 0.5 || aPart > 4.5 ? iColor : (aPart < 1.5 ? skin : (aPart < 2.5 ? iUmb : pants));
float lit = uNight * uPower;
vGlow = vPed * 0.06 * lit; // 밤에는 실루엣 위주
if (aPart > 1.5 && aPart < 2.5 && position.y < 2.0) vGlow = uRimGlow * lit;
if (aPart > 5.5) vGlow = uDeviceGlow * mix(0.35, 1.0, uNight) * uPower;
vec3 objectNormal = pR * lNormal.x + vec3(0.0, lNormal.y, 0.0) + pF * lNormal.z;
#ifdef USE_TANGENT
  vec3 objectTangent = vec3(tangent.xyz);
#endif
`;

export interface Pedestrians {
  mesh: THREE.Object3D; // 보행자와 인도 로봇
  people: THREE.Mesh;
  count: number;
  update(camera: THREE.Camera, env: Env): void;
  dispose(): void;
}

// 계획은 첫 프레임 뒤 나눠 계산하고, 끝나면 그때부터 그린다
export function buildPedestrians(
  shared: NeonUniforms,
  L: Layout,
  windowAt: (roadId: number, s: number) => CrossingWindow,
): Pedestrians {
  let walkers: readonly Walker[] = [];
  let index: WalkerIndex | null = null;
  let plans: (CrossPlan | null)[] = [];
  let robots: Robots | null = null;
  let disposed = false;
  const group = new THREE.Group();
  group.name = 'neon-street-life';

  const geo = new THREE.InstancedBufferGeometry();
  const base = pedestrianGeometry();
  for (const [name, attr] of Object.entries(base.attributes)) geo.setAttribute(name, attr);
  const data = {
    iA: new Float32Array(PED_MAX * 4),
    iB: new Float32Array(PED_MAX * 4),
    iP: new Float32Array(PED_MAX * 4),
    iX: new Float32Array(PED_MAX * 4),
    iColor: new Float32Array(PED_MAX * 3),
    iUmb: new Float32Array(PED_MAX * 3),
  };
  const attrs = Object.entries(data).map(([name, arr]) => {
    const a = new THREE.InstancedBufferAttribute(arr, arr.length / PED_MAX);
    a.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute(name, a);
    return a;
  });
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
      uDeviceGlow: { value: new THREE.Color(NEON.neonCyan.hex).multiplyScalar(0.9) },
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_PARS}`)
      .replace('#include <beginnormal_vertex>', VERT_BODY)
      .replace(
        '#include <begin_vertex>',
        'vec3 transformed = pP + (pR * local.x + vec3(0.0, local.y, 0.0) + pF * local.z) * show * tall;',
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
  group.add(mesh);

  const color = new THREE.Color();
  let cellX = Number.NaN;
  let cellZ = Number.NaN;
  let cap = PED_MAX;
  let lookKey = '';
  const dir = new THREE.Vector3();
  const select = (x: number, z: number, crowd: number): void => {
    if (!index) return;
    const level = Math.hypot(dir.x, dir.z) > 0.5;
    const ids: number[] = [];
    // 화면에 안 나올 사람(시간대로 숨긴 사람, 카메라 뒤)은 삼각형을 쓰지 않게 뺀다
    for (const id of index.near(x, z, RADIUS, Infinity)) {
      if (ids.length >= cap) break;
      const w = walkers[id];
      if (!w || w.act > crowd) continue;
      const ex = (w.a[0] + w.b[0]) / 2 - x;
      const ez = (w.a[2] + w.b[2]) / 2 - z;
      const d = Math.hypot(ex, ez);
      const reach = Math.hypot(w.b[0] - w.a[0], w.b[2] - w.a[2]) / 2 + CELL * 1.5;
      if (level && d - reach > BESIDE && ex * dir.x + ez * dir.z < BEHIND * d - reach) continue;
      ids.push(id);
    }
    ids.forEach((id, i) => {
      const w = walkers[id];
      if (!w) return;
      const plan = plans[id];
      data.iA.set([w.a[0], w.a[1], w.a[2], w.kind], i * 4);
      data.iB.set([w.b[0], w.b[1], w.b[2], w.speed], i * 4);
      data.iP.set([w.phase, w.delay, w.act, (id % 97) / 97], i * 4);
      if (w.kind === WALK) data.iX.set([w.side, w.shift, 0, 0], i * 4);
      else if (w.kind === STAND) data.iX.set([w.yaw, w.sit, 0, 0], i * 4);
      else if (plan) data.iX.set([plan.period, plan.t0, plan.start, plan.speed], i * 4);
      color.setHex(w.color).toArray(data.iColor, i * 3);
      color.setHex(w.umbrella).toArray(data.iUmb, i * 3);
    });
    for (const a of attrs) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, ids.length * a.itemSize);
      a.needsUpdate = true;
    }
    geo.instanceCount = ids.length;
  };

  void planStreetLifeLater(L).then((life) => {
    if (disposed) return;
    walkers = life.walkers;
    index = new WalkerIndex(walkers);
    plans = walkers.map((w) =>
      w.kind === WALK || w.kind === STAND
        ? null
        : crossingPlan(w, windowAt(w.road, w.s), w.delay / 6.28),
    );
    robots = buildRobots(
      shared,
      { street: life.robots, yard: life.yard, big: life.big, sky: life.sky },
      windowAt,
    );
    group.add(robots.mesh);
    cellX = Number.NaN;
  });

  return {
    mesh: group,
    people: mesh,
    get count() {
      return walkers.length;
    },
    update(view, env) {
      robots?.update(view, env);
      const camera = view.position;
      mesh.visible = camera.y < MAX_CAM_Y;
      if (!mesh.visible) return;
      uRain.value = env.rain;
      uCrowd.value = crowdAt(env.timeOfDay);
      const cx = Math.floor(camera.x / CELL);
      const cz = Math.floor(camera.z / CELL);
      const want = env.quality === 'low' ? PED_LOW : PED_MAX;
      view.getWorldDirection(dir);
      const crowd = Math.ceil(uCrowd.value * CROWD_STEPS) / CROWD_STEPS;
      const key = `${crowd},${Math.round(Math.atan2(dir.x, dir.z) / TURN)}`;
      if (cx === cellX && cz === cellZ && want === cap && key === lookKey) return;
      lookKey = key;
      cap = want;
      cellX = cx;
      cellZ = cz;
      select(camera.x, camera.z, crowd);
    },
    dispose() {
      disposed = true;
      geo.dispose();
      base.dispose();
      mat.dispose();
      robots?.dispose();
    },
  };
}
