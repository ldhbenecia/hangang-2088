import type { SiteRobots } from './robotsSite';
import * as THREE from 'three';
import { MATERIAL, NEON } from '../core/palette';
import { mixHex } from '../core/color';
import type { Env } from '../core/types';
import type { Layout } from '../city/layout';
import type { CrossingWindow } from './signals';
import type { NeonUniforms } from './glsl';
import {
  NEAR_FADE_GLSL,
  NEAR_GLSL,
  RUN_STRIDE,
  STRIDE,
  dotPedestrianGeometry,
  nearPedestrianGeometry,
  pedestrianGeometry,
} from './pedestrianBody';
import { robotTemplates } from './robotBodies';
import { BEHIND, BESIDE, LOFT, TURN, buildRobots, type Robots } from './robotMesh';
import { TRACK_GLSL, loopAt, type V3 } from './sidewalks';
import {
  KERB_GLSL,
  kerbDrop,
  STAND,
  WAIT,
  WALK,
  crossingAt,
  crossingPlan,
  crowdAt,
  umbrellaShare,
} from './walkerMotion';
import { At, FIELDS, FLOATS, loadStreetLife, type People } from './streetLifeData';

export const PED_MAX = 460;
const CROWD_STEPS = 20; // 시간대에 따른 사람 수를 이 단계로 올림해 다시 고른다
const PED_LOW = 400; // low(폰 기본)는 수만 줄인다
export const DOT_MAX = 4500; // 멀리서 판으로 그리는 사람
const DOT_LOW = 1500;
const MID_R = 90; // m, 이 안은 팔다리가 있는 몸으로 그린다
export const PED_REACH = 700; // m, 카메라에서 사람이 보이는 끝
const BIN = 5; // m, 가까운 순서로 상한까지 채울 때 거리를 나누는 칸
const CELL = 40; // m, 카메라가 이 칸을 넘을 때만 다시 고른다
export const NEAR_MAX = 45; // 다듬은 몸으로 그리는 사람
const NEAR_LOW = 12;
const NEAR_R = 24; // m
const NEAR_EVERY = 0.25; // s, 걸어 들어오고 나가는 사람을 다시 가르는 간격
const CLIMB = 20; // m, 카메라 높이가 이만큼 바뀌면 다시 고른다
const SLACK = 1.5; // 칸 크기에 곱하면 다시 고르기 전까지 카메라가 가는 거리
const DOT_BESIDE = Math.cos((64 * Math.PI) / 180); // 21:9 화면의 반각 50°에 다시 고르는 각의 반과 여유를 더한 각

const PANTS = [
  mixHex(MATERIAL.facadeDark, NEON.windowCool.hex, 0.3), // 청바지
  MATERIAL.facadeDark,
  MATERIAL.concrete,
  mixHex(MATERIAL.retainingWall, MATERIAL.laneYellow, 0.4), // 베이지
  mixHex(MATERIAL.facadeDark, NEON.windowCool.hex, 0.12), // 남색
];
const HAIR = [
  MATERIAL.deckUnderside,
  mixHex(MATERIAL.deckUnderside, NEON.neonOrange.hex, 0.12), // 짙은 갈색
  mixHex(MATERIAL.deckUnderside, NEON.neonOrange.hex, 0.28), // 갈색
  mixHex(MATERIAL.laneWhite, MATERIAL.concrete, 0.55), // 센머리
  mixHex(MATERIAL.deckUnderside, NEON.neonMagenta.hex, 0.25), // 물들인 머리
];

const VERT_PARS = /* glsl */ `
uniform float uTime;
uniform float uUmbrella;
uniform float uCrowd;
uniform float uNight;
uniform float uPower;
uniform float uReach;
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
varying float vFade;
uniform vec3 uPants[5];
uniform vec3 uHair[5];
${TRACK_GLSL}${KERB_GLSL}
${NEAR_GLSL}
void pedFrame(out vec3 P, out vec2 F, out float moving, out float sit) {
  vec3 a = iA.xyz;
  vec3 b = iB.xyz;
  sit = 0.0;
  if (iA.w < 0.5) {
    trackFrame(a, b, iX.x, iX.y, iP.x, iB.w, iX.w, uTime, P, F);
    if (iX.z > 0.0) P.y -= 2.3 * clamp(1.0 - dot(P.xz - a.xz, normalize(b.xz - a.xz)) / iX.z, 0.0, 1.0); // 땅이 계단을 내려간 몸을 가린다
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
  P.y -= kerbDrop(iP.x, s, len);
  P.xz += (1.0 - moving) * vec2(F.y, -F.x) * sin(uTime * 0.7 + iP.y) * 0.04;
}
`;

// 멀수록 사람을 솎는다. 셰이더와 고르는 코드가 같은 식을 써야 경계에서 튀지 않는다
const KEEP_GLSL = '(1.1 - 0.7 * smoothstep(250.0, 650.0, d))';
export function keepAt(d: number): number {
  const q = Math.min(Math.max((d - 250) / 400, 0), 1);
  return 1.1 - 0.7 * q * q * (3 - 2 * q);
}

const VERT_BODY = /* glsl */ `
vec3 pP; vec2 pF2; float pMove; float pSit;
pedFrame(pP, pF2, pMove, pSit);
vec3 pF = vec3(pF2.x, 0.0, pF2.y);
vec3 pR = vec3(pF2.y, 0.0, -pF2.x);
float umbHash = fract(iP.w * 11.39);
float rainy = smoothstep(umbHash, umbHash + 0.03, uUmbrella); // 우산을 편 정도
float show = step(iP.z, uCrowd);
float pace = iA.w > 0.5 && iA.w < 1.5 && iX.w > 0.0 ? iX.w : iB.w;
float run = smoothstep(2.05, 2.4, pace) * pMove;
float stride = uTime * ${STRIDE.toFixed(1)} * (run > 0.5 ? ${RUN_STRIDE.toFixed(2)} : 1.0) * pace + iP.w * 6.28;
bool dot_ = aPart > 17.5;
bool nearBody = aPivot.w < -1.5 || aPivot.w > 5.0;
vec3 rnd = fract(iP.w * vec3(23.17, 41.71, 67.33));
vec3 local = position;
vec3 lNormal = normal;
if (aPivot.w >= 0.0 && aPivot.w < 5.0) {
  bool leg = aPart > 3.5 && aPart < 4.5;
  float swing = (leg ? 0.42 : 0.3) * (1.0 + 0.7 * run) * pMove * sin(stride + aPivot.w * 3.14159);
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
vec3 toEye = cameraPosition - pP;
toEye.y -= clamp(toEye.y, 0.0, 1.8);
vFade = smoothstep(1.1, 2.4, length(toEye)); // 카메라에 붙은 사람이 화면을 가리지 않게
float device = step(0.55, fract(iP.w * 7.13)) * (1.0 - rainy);
if (aPart > 5.5 && aPart < 6.5) local *= device;
float tall = 0.92 + 0.16 * iP.w;
float drop = pSit > 0.6 ? pSit * tall : pSit;
float far = 0.0;
if (dot_) {
  vec3 eye = cameraPosition - pP;
  float d = length(eye);
  pF = vec3(normalize(eye.xz + vec2(1e-4)), 0.0).xzy;
  pR = vec3(pF.z, 0.0, -pF.x);
  far = smoothstep(80.0, 300.0, d);
  if (aPart < 18.5) local.x *= 1.0 + 0.5 * pMove * sin(stride);
  if (aPart > 19.5 && rainy > 0.5) local = vec3(local.x * 5.0, local.y + (local.y > 1.6 ? 0.45 : 0.6), 0.0);
  local *= clamp(1.0 + (d - 140.0) / 420.0, 1.0, 2.0);
  local *= smoothstep(0.0, 0.08, ${KEEP_GLSL} - iP.w) * (1.0 - smoothstep(uReach - 110.0, uReach - 60.0, d));
  local.z = -local.y * 0.7 * clamp(eye.y / d, 0.0, 1.0); // 내려다볼 때 판이 납작해지지 않게 눕힌다
}
if (nearBody) {
  if (aPivot.w > 5.0) pedLimb(local, lNormal, aPivot, stride / 6.28318, pMove, pSit, rainy + device, tall, run);
  float worn = 1.0;
  if (aPart > 11.5 && aPart < 12.5) worn = step(0.7, rnd.x);
  if (aPart > 12.5 && aPart < 13.5) worn = step(0.5, rnd.y);
  if (aPart > 13.5 && aPart < 14.5) worn = step(0.65, rnd.z) * step(pSit, 0.0);
  if (aPart > 14.5 && aPart < 15.5) worn = step(0.3, rnd.x) * step(rnd.x, 0.55);
  if (aPart > 16.5) worn = rainy;
  local *= worn;
  pP.y -= pMove * 0.035 * tall + drop;
  pP.y += run * 0.05 * (1.0 - cos(stride * 2.0)) * 0.5;
} else {
  pP.y += pMove * abs(sin(stride)) * 0.04 - drop;
}
vec3 pants = uPants[int(rnd.y * 4.99)];
vec3 skin = iColor * 0.35 + vec3(0.07, 0.05, 0.04);
vPed = aPart < 0.5 || aPart > 4.5 ? iColor : (aPart < 1.5 ? skin : (aPart < 2.5 ? iUmb : pants));
float lit = uNight * uPower;
vGlow = vPed * 0.11 * lit; // 밤에는 실루엣 위주
if (aPart > 1.5 && aPart < 2.5) vGlow = vec3(0.0);
if (dot_) {
  vPed = aPart < 18.5 ? pants : aPart < 19.5 ? iColor : rainy > 0.5 ? iUmb : skin;
  vGlow = vPed * mix(0.11, 0.5, far) * lit * (aPart > 19.5 && rainy > 0.5 ? 0.25 : 1.0);
  if (aPart > 18.5 && aPart < 19.5) vGlow += uDeviceGlow * device * 0.25 * far * lit;
} else if (aPart > 6.5) {
  vec3 hair = uHair[rnd.z > 0.98 ? 4 : rnd.z > 0.93 ? 3 : int(rnd.z * 3.2)];
  vPed = iColor;
  if (aPart > 7.5) vPed = vec3(0.36, 0.23, 0.165) * (0.75 + 0.4 * rnd.x);
  if (aPart > 8.5) vPed = hair;
  if (aPart > 9.5) vPed = pants;
  if (aPart > 10.5) vPed = rnd.z > 0.5 ? vec3(0.42) : vec3(0.02);
  if (aPart > 11.5) vPed = mix(iUmb * 0.5, vec3(0.03), step(0.5, rnd.z));
  if (aPart > 12.5) vPed = hair;
  if (aPart > 13.5) vPed = iColor;
  if (aPart > 14.5) vPed = mix(vec3(0.3, 0.24, 0.17), iUmb * 0.6, step(0.5, rnd.y));
  if (aPart > 15.5) vPed = vec3(0.01);
  vGlow = vPed * 0.11 * lit;
}
if (aPart > 5.5 && aPart < 6.5) vGlow = uDeviceGlow * mix(0.35, 1.0, uNight) * uPower;
vec3 objectNormal = pR * lNormal.x + vec3(0.0, lNormal.y, 0.0) + pF * lNormal.z;
#ifdef USE_TANGENT
  vec3 objectTangent = vec3(tangent.xyz);
#endif
`;

export interface Pedestrians {
  mesh: THREE.Object3D; // 보행자와 인도 로봇
  update(camera: THREE.Camera, env: Env): void;
  dispose(): void;
}

// spot의 x가 x보다 작지 않은 첫 사람
function firstAt(spot: Float32Array, x: number): number {
  let lo = 0;
  let hi = spot.length / 4;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if ((spot[m * 4] ?? 0) < x) lo = m + 1;
    else hi = m;
  }
  return lo;
}

interface Crowd {
  geo: THREE.InstancedBufferGeometry;
  buf: THREE.InstancedInterleavedBuffer;
}

function instanced(base: THREE.BufferGeometry, max: number): Crowd {
  const geo = new THREE.InstancedBufferGeometry();
  for (const [name, attr] of Object.entries(base.attributes)) geo.setAttribute(name, attr);
  const buf = new THREE.InstancedInterleavedBuffer(new Float32Array(max * FLOATS), FLOATS);
  buf.setUsage(THREE.DynamicDrawUsage);
  let at = 0;
  for (const [name, size] of FIELDS) {
    geo.setAttribute(name, new THREE.InterleavedBufferAttribute(buf, size, at));
    at += size;
  }
  geo.instanceCount = 0;
  return { geo, buf };
}

// 계획은 첫 프레임 뒤 워커에서 구하고, 끝나면 그때부터 그린다
export function buildPedestrians(
  shared: NeonUniforms,
  L: Layout,
  windowAt: (roadId: number, s: number) => CrossingWindow,
): Pedestrians {
  let packed: People | null = null;
  let found = new Float32Array(0); // 고르는 동안 쓰는 사람마다의 거리, 안 그리면 -1
  let widest = 0; // m, 가장 긴 트랙의 반길이
  let planned = new Uint8Array(0); // 횡단 계획을 채운 사람
  let crossing = new Map<number, readonly [number, number]>(); // 사람 번호 → 도로 id, 건너는 자리
  let robots: Robots | null = null;
  let cargo: SiteRobots | null = null;
  let disposed = false;
  const group = new THREE.Group();
  group.name = 'neon-street-life';

  const far = instanced(pedestrianGeometry(), PED_MAX);
  const close = instanced(nearPedestrianGeometry(), NEAR_MAX);
  const dots = instanced(dotPedestrianGeometry(), DOT_MAX);

  const uUmbrella = { value: 0 };
  const uCrowd = { value: 1 };
  const uReach = { value: PED_REACH };
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0 });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uTime: shared.uTime,
      uNight: shared.uNight,
      uPower: shared.uPower,
      uUmbrella,
      uCrowd,
      uReach,
      uPants: { value: PANTS.map((c) => new THREE.Color(c)) },
      uHair: { value: HAIR.map((c) => new THREE.Color(c)) },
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
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vPed;\nvarying vec3 vGlow;\nvarying float vFade;',
      )
      .replace('#include <color_fragment>', `diffuseColor.rgb = vPed;\n${NEAR_FADE_GLSL}`)
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vGlow;',
      );
  };
  mat.customProgramCacheKey = () => 'neon-pedestrian';

  const mesh = new THREE.Mesh(far.geo, mat);
  mesh.name = 'neon-pedestrians';
  const nearMesh = new THREE.Mesh(close.geo, mat);
  nearMesh.name = 'neon-pedestrians-near';
  const dotMesh = new THREE.Mesh(dots.geo, mat);
  dotMesh.name = 'neon-pedestrians-far';
  for (const m of [mesh, nearMesh, dotMesh]) {
    m.frustumCulled = false;
    group.add(m);
  }

  let lookKey = -1;
  let reach = PED_REACH;
  let picked: readonly number[] = [];
  let close_: ReadonlySet<number> | null = null; // null이면 다시 나눈다
  let splitAt = 0;
  const dir = new THREE.Vector3();
  const at = new THREE.Vector3(); // distance가 잰 사람의 지금 자리
  const spotOf = (id: number, at: number): V3 => {
    const o = id * FLOATS + at;
    const d = packed?.data;
    return [d?.[o] ?? 0, d?.[o + 1] ?? 0, d?.[o + 2] ?? 0];
  };

  // 신호 창을 찾는 일이 무거워 화면에 처음 고를 때 구한다
  const plan = (id: number): void => {
    const at = crossing.get(id);
    if (!packed || !at || planned[id]) return;
    planned[id] = 1;
    const o = id * FLOATS;
    const w = {
      kind: WAIT,
      a: spotOf(id, 0),
      b: spotOf(id, 4),
      speed: packed.data[o + At.speed] ?? 0,
    } as const;
    const p = crossingPlan(w, windowAt(...at), (packed.data[o + At.delay] ?? 0) / 6.28);
    packed.data[o + At.x] = p.period;
    packed.data[o + At.x + 1] = p.t0;
    packed.data[o + At.x + 2] = p.start;
    packed.data[o + At.x + 3] = p.speed;
  };

  const write = (to: Crowd, ids: readonly number[]): void => {
    if (!packed) return;
    const out = to.buf.array as Float32Array;
    const from = packed.data;
    let k = 0;
    for (const id of ids)
      for (let j = id * FLOATS, e = j + FLOATS; j < e; j++) out[k++] = from[j] ?? 0;
    to.buf.clearUpdateRanges();
    to.buf.addUpdateRange(0, k);
    to.buf.needsUpdate = true;
    to.geo.instanceCount = ids.length;
  };

  const bins = new Uint32Array(Math.ceil(PED_REACH / BIN) + 1);
  // 가까운 칸부터 max명까지 들어가는 거리
  const limit = (max: number, from: number): number => {
    let n = 0;
    for (let i = Math.floor(from / BIN); i < bins.length; i++) {
      n += bins[i] ?? 0;
      if (n > max) return i * BIN;
    }
    return PED_REACH;
  };

  const select = (eye: THREE.Vector3, crowd: number, low: boolean, cell: number): void => {
    if (!packed) return;
    const { data, spot } = packed;
    const slack = cell * SLACK;
    const level = Math.hypot(dir.x, dir.z) > 0.5;
    const flat = Math.hypot(dir.x, dir.z) || 1;
    const [dx, dz] = [dir.x / flat, dir.z / flat];
    bins.fill(0);
    // 화면에 안 나올 사람(시간대로 숨긴 사람, 카메라 뒤)은 삼각형을 쓰지 않게 뺀다
    // 가운데 x 순서라 카메라 둘레 띠만 훑는다
    const from = firstAt(spot, eye.x - PED_REACH - widest);
    const to = firstAt(spot, eye.x + PED_REACH + widest);
    for (let id = from; id < to; id++) {
      found[id] = -1;
      const o = id * 4;
      const ex = (spot[o] ?? 0) - eye.x;
      const ez = (spot[o + 2] ?? 0) - eye.z;
      const half = spot[o + 3] ?? 0;
      if (Math.abs(ex) - half > PED_REACH || Math.abs(ez) - half > PED_REACH) continue;
      if ((data[id * FLOATS + At.act] ?? 0) > crowd) continue;
      const ey = eye.y - (spot[o + 1] ?? 0);
      const away = Math.sqrt(ex * ex + ez * ez);
      const near = Math.max(0, away - half);
      const d = Math.sqrt(near * near + ey * ey);
      if (d >= PED_REACH) continue;
      const mid = d < MID_R;
      if (!mid && (data[id * FLOATS + At.hash] ?? 0) > keepAt(d - slack)) continue;
      if (level && near - slack > Math.max(BESIDE, ey)) {
        const ahead = ex * dx + ez * dz;
        if (ahead < (mid ? BEHIND : DOT_BESIDE) * away - half - slack) continue;
      }
      found[id] = d;
      const bin = Math.floor(d / BIN);
      bins[bin] = (bins[bin] ?? 0) + 1;
    }
    const mid = Math.min(MID_R, limit(low ? PED_LOW : PED_MAX, 0));
    reach = limit(low ? DOT_LOW : DOT_MAX, mid);
    const ids: number[] = [];
    const rest: number[] = [];
    for (let id = from; id < to; id++) {
      const d = found[id] ?? -1;
      if (d < 0 || d >= reach) continue;
      plan(id);
      (d < mid ? ids : rest).push(id);
    }
    picked = ids;
    close_ = null;
    write(dots, rest);
    dotMesh.visible = rest.length > 0;
  };

  const distance = (id: number, eye: THREE.Vector3, t: number): number => {
    if (!packed) return Infinity;
    const { data } = packed;
    const o = id * FLOATS;
    const v = (k: number): number => data[o + k] ?? 0;
    const w = { a: spotOf(id, 0), b: spotOf(id, 4) };
    let [x, y, z] = w.a;
    if (v(At.kind) === WALK) {
      const loop = { ...w, side: v(At.x), shift: v(At.x + 1), bow: v(At.x + 3) };
      ({ x, y, z } = loopAt(loop, v(At.phase), v(At.speed), t));
    } else if (v(At.kind) !== STAND) {
      const [period, t0, start, speed] = [v(At.x), v(At.x + 1), v(At.x + 2), v(At.x + 3)];
      const f = crossingAt(w, { period, t0, start, speed }, t);
      x += (w.b[0] - w.a[0]) * f;
      z += (w.b[2] - w.a[2]) * f;
      y += (w.b[1] - w.a[1]) * f;
      y -= kerbDrop(v(At.phase), f, Math.hypot(w.b[0] - w.a[0], w.b[2] - w.a[2]));
    }
    at.set(x, y, z);
    return Math.hypot(x - eye.x, y + 1 - eye.y, z - eye.z);
  };

  // 카메라 뒤에 있으면 다듬은 몸의 몫을 쓰지 않는다. 걷는 사람은 트랙이 길어 자리로 본다
  const ahead = (eye: THREE.Vector3): boolean => {
    const [ex, ez] = [at.x - eye.x, at.z - eye.z];
    return Math.hypot(ex, ez) < 3 || Math.hypot(dir.x, dir.z) < 0.5 || ex * dir.x + ez * dir.z > 0;
  };

  // 지금 있는 자리로 재야 걸어오는 사람이 제때 바뀐다
  const split = (eye: THREE.Vector3, t: number, max: number): void => {
    const hits: { id: number; d: number }[] = [];
    for (const id of picked) {
      const o = id * 4;
      const reach = packed?.spot[o + 3] ?? 0;
      const track = Math.hypot((packed?.spot[o] ?? 0) - eye.x, (packed?.spot[o + 2] ?? 0) - eye.z);
      if (track - reach > NEAR_R + 2) continue;
      const d = distance(id, eye, t) - (close_?.has(id) ? 2 : 0); // 경계에서 오락가락하지 않게
      if (d < NEAR_R && ahead(eye)) hits.push({ id, d });
    }
    hits.sort((p, q) => p.d - q.d || p.id - q.id);
    const next = new Set(hits.slice(0, max).map((h) => h.id));
    const was = close_;
    if (was && next.size === was.size && [...next].every((id) => was.has(id))) return;
    close_ = next;
    write(close, [...next]);
    write(
      far,
      picked.filter((id) => !next.has(id)),
    );
    nearMesh.visible = next.size > 0;
  };

  // 한 콜백에서 이어 돌리면 100 ms 넘게 멈춰 단계마다 프레임을 넘긴다
  const pause = (): Promise<void> => new Promise((ok) => setTimeout(ok, 0));
  const gone = (): boolean => disposed;
  const start = async (): Promise<void> => {
    const loading = loadStreetLife(L);
    await pause();
    const bodies = robotTemplates(); // 워커가 배치를 구하는 동안 만든다
    const life = await loading;
    if (gone()) return;
    const { spot, waits } = life.people;
    found = new Float32Array(spot.length / 4);
    planned = new Uint8Array(found.length);
    for (let i = 3; i < spot.length; i += 4) widest = Math.max(widest, spot[i] ?? 0);
    crossing = new Map(
      Array.from({ length: waits.length / 3 }, (_, i) => [
        waits[i * 3] ?? 0,
        [waits[i * 3 + 1] ?? 0, waits[i * 3 + 2] ?? 0] as const,
      ]),
    );
    packed = life.people;
    lookKey = -1;
    await pause();
    if (gone()) return;
    robots = buildRobots(shared, life.robots, windowAt, bodies);
    group.add(robots.mesh);
    await pause();
    const { buildCargoLights } = await import('./robotsSite');
    if (gone()) return;
    cargo = buildCargoLights(shared, life.robots.sky);
    group.add(cargo.mesh);
  };
  start().catch((err: unknown) => {
    console.warn('[neon] pedestrians skipped', err);
  });

  return {
    mesh: group,
    update(view, env) {
      const busy = robots?.update(view, env) ?? false;
      const camera = view.position;
      const shown = camera.y < PED_REACH;
      mesh.visible = shown;
      if (!shown) {
        nearMesh.visible = false;
        dotMesh.visible = false;
        lookKey = -1;
        return;
      }
      uUmbrella.value = umbrellaShare(env.rain);
      uCrowd.value = crowdAt(env.timeOfDay);
      const low = env.quality === 'low';
      view.getWorldDirection(dir);
      const crowd = Math.ceil(uCrowd.value * CROWD_STEPS) / CROWD_STEPS;
      // 문자열 없이 칸, 높이, 방향, 혼잡도, 화질을 한 수에 담는다(모두 합쳐 53비트 안)
      const cell = camera.y > LOFT ? CELL * 2 : CELL; // 높이 칸(CLIMB)이 LOFT에서 갈려 key가 겹치지 않는다
      let key = Math.floor(camera.x / cell) + 2048;
      key = key * 4096 + Math.floor(camera.z / cell) + 2048;
      key = key * 64 + Math.max(0, Math.floor(camera.y / CLIMB));
      key = key * 32 + Math.round(Math.atan2(dir.x, dir.z) / TURN) + 16;
      key = key * 64 + Math.ceil(uCrowd.value * CROWD_STEPS) * 2 + (low ? 1 : 0);
      // 로봇을 다시 고른 프레임은 피해 한 프레임에 몰리지 않게 한다
      if (key !== lookKey && !(busy && lookKey >= 0)) {
        lookKey = key;
        select(camera, crowd, low, cell);
      }
      uReach.value += (reach - uReach.value) * (reach < uReach.value ? 1 : 0.05);
      const t = shared.uTime.value;
      if (close_ && Math.abs(t - splitAt) < NEAR_EVERY) return;
      splitAt = t;
      split(camera, t, low ? NEAR_LOW : NEAR_MAX);
    },
    dispose() {
      disposed = true;
      far.geo.dispose();
      close.geo.dispose();
      dots.geo.dispose();
      mat.dispose();
      robots?.dispose();
      cargo?.dispose();
    },
  };
}
