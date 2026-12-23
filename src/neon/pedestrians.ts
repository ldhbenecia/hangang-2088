import * as THREE from 'three';
import { MATERIAL, NEON } from '../core/palette';
import { mixHex } from '../core/color';
import type { Env } from '../core/types';
import type { Layout } from '../city/layout';
import type { CrossingWindow } from './signals';
import type { NeonUniforms } from './glsl';
import {
  NEAR_GLSL,
  STRIDE,
  dotPedestrianGeometry,
  nearPedestrianGeometry,
  pedestrianGeometry,
} from './pedestrianBody';
import { BEHIND, BESIDE, TURN, buildRobots, type Robots } from './robotMesh';
import { TRACK_GLSL, loopAt } from './sidewalks';
import {
  STAND,
  WALK,
  crossingAt,
  crossingPlan,
  crowdAt,
  planStreetLifeLater,
  type CrossPlan,
  type Walker,
} from './walkers';

export const PED_MAX = 1000;
const CROWD_STEPS = 20; // 시간대에 따른 사람 수를 이 단계로 올림해 다시 고른다
const PED_LOW = 400; // low(폰 기본)는 수만 줄인다
export const DOT_MAX = 6000; // 멀리서 판으로 그리는 사람
const DOT_LOW = 1500;
const MID_R = 90; // m, 이 안은 팔다리가 있는 몸으로 그린다
export const PED_REACH = 700; // m, 카메라에서 사람이 보이는 끝
const BIN = 5; // m, 가까운 순서로 상한까지 채울 때 거리를 나누는 칸
const CELL = 40; // m, 카메라가 이 칸을 넘을 때만 다시 고른다
export const NEAR_MAX = 55; // 다듬은 몸으로 그리는 사람
const NEAR_LOW = 12;
const NEAR_R = 24; // m
const NEAR_EVERY = 0.25; // s, 걸어 들어오고 나가는 사람을 다시 가르는 간격
const CLIMB = 20; // m, 카메라 높이가 이만큼 바뀌면 다시 고른다
const SLACK = CELL * 1.5; // m, 다시 고르기 전까지 카메라가 가는 거리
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
  MATERIAL.laneWhite, // 센머리
  mixHex(MATERIAL.deckUnderside, NEON.neonMagenta.hex, 0.4), // 물들인 머리
];

const VERT_PARS = /* glsl */ `
uniform float uTime;
uniform float uRain;
uniform float uCrowd;
uniform float uNight;
uniform float uPower;
uniform float uReach;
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
uniform vec3 uPants[5];
uniform vec3 uHair[5];
${TRACK_GLSL}
${NEAR_GLSL}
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
float rainy = smoothstep(0.15, 0.4, uRain);
float show = step(iP.z, uCrowd);
float pace = iA.w > 0.5 && iA.w < 1.5 && iX.w > 0.0 ? iX.w : iB.w;
float stride = uTime * ${STRIDE.toFixed(1)} * pace + iP.w * 6.28;
bool dot_ = aPart > 17.5;
bool nearBody = (aPart > 6.5 && !dot_) || aPivot.w < -1.5;
vec3 rnd = fract(iP.w * vec3(23.17, 41.71, 67.33));
vec3 local = position;
vec3 lNormal = normal;
if (aPivot.w >= 0.0 && aPivot.w < 5.0) {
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
if (aPart > 5.5 && aPart < 6.5) local *= device;
float tall = 0.92 + 0.16 * iP.w;
float far = 0.0;
if (dot_) {
  vec3 eye = cameraPosition - pP;
  float d = length(eye);
  pF = vec3(normalize(eye.xz + vec2(1e-4)), 0.0).xzy;
  pR = vec3(pF.z, 0.0, -pF.x);
  far = smoothstep(80.0, 300.0, d);
  bool head = aPart > 19.5;
  if (aPart < 18.5) local.x *= 1.0 + 0.5 * pMove * sin(stride);
  if (head && rainy > 0.5) local = vec3(local.x * 5.0, local.y + (local.y > 1.6 ? 0.45 : 0.6), 0.0);
  local *= clamp(1.0 + (d - 140.0) / 420.0, 1.0, 2.0);
  local *= smoothstep(0.0, 0.08, ${KEEP_GLSL} - iP.w) * (1.0 - smoothstep(uReach - 110.0, uReach - 60.0, d));
  local.z = -local.y * 0.7 * clamp(eye.y / d, 0.0, 1.0); // 내려다볼 때 판이 납작해지지 않게 눕힌다
}
if (nearBody) {
  if (aPivot.w > 5.0) pedLimb(local, lNormal, aPivot, stride / 6.28318, pMove, pSit, rainy + device, tall);
  float worn = 1.0;
  if (aPart > 11.5 && aPart < 12.5) worn = step(0.7, rnd.x);
  if (aPart > 12.5 && aPart < 13.5) worn = step(0.5, rnd.y);
  if (aPart > 13.5 && aPart < 14.5) worn = step(0.65, rnd.z) * step(pSit, 0.0);
  if (aPart > 14.5 && aPart < 15.5) worn = step(0.3, rnd.x) * step(rnd.x, 0.55);
  if (aPart > 16.5) worn = rainy;
  local *= worn;
  pP.y -= pMove * 0.035 * tall + pSit;
} else {
  pP.y += pMove * abs(sin(stride)) * 0.04 - pSit;
}
vec3 pants = uPants[int(rnd.y * 4.99)];
vec3 skin = iColor * 0.35 + vec3(0.07, 0.05, 0.04);
vPed = aPart < 0.5 || aPart > 4.5 ? iColor : (aPart < 1.5 ? skin : (aPart < 2.5 ? iUmb : pants));
float lit = uNight * uPower;
vGlow = vPed * 0.06 * lit; // 밤에는 실루엣 위주
if (aPart > 1.5 && aPart < 2.5 && position.y < 2.0) vGlow = uRimGlow * lit;
if (dot_) {
  vPed = aPart < 18.5 ? pants : aPart < 19.5 ? iColor : rainy > 0.5 ? iUmb : skin;
  vGlow = vPed * mix(0.06, 0.5, far) * lit;
  if (aPart > 18.5 && aPart < 19.5) vGlow += uDeviceGlow * device * 0.25 * far * lit;
} else if (aPart > 6.5) {
  vec3 hair = uHair[rnd.z > 0.95 ? 4 : rnd.z > 0.88 ? 3 : int(rnd.z * 3.4)];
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
  vGlow = vPed * 0.06 * lit;
}
if (aPart > 5.5 && aPart < 6.5) vGlow = uDeviceGlow * mix(0.35, 1.0, uNight) * uPower;
vec3 objectNormal = pR * lNormal.x + vec3(0.0, lNormal.y, 0.0) + pF * lNormal.z;
#ifdef USE_TANGENT
  vec3 objectTangent = vec3(tangent.xyz);
#endif
`;

export interface Pedestrians {
  mesh: THREE.Object3D; // 보행자와 인도 로봇
  count: number;
  update(camera: THREE.Camera, env: Env): void;
  dispose(): void;
}

// 한 사람의 인스턴스 값. 도시 전체를 미리 채워 두고, 고를 때는 옮겨 담기만 한다
const FIELDS = [
  ['iA', 4],
  ['iB', 4],
  ['iP', 4],
  ['iX', 4],
  ['iColor', 3],
  ['iUmb', 3],
] as const;
const FLOATS = FIELDS.reduce((n, [, size]) => n + size, 0);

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

interface Packed {
  data: Float32Array;
  spot: Float32Array; // x, y, z, 트랙 반길이
}

function pack(walkers: readonly Walker[], plans: readonly (CrossPlan | null)[]): Packed {
  const data = new Float32Array(walkers.length * FLOATS);
  const spot = new Float32Array(walkers.length * 4);
  const colors = new Map<number, THREE.Color>();
  const linear = (hex: number): THREE.Color => {
    let c = colors.get(hex);
    if (!c) colors.set(hex, (c = new THREE.Color(hex)));
    return c;
  };
  walkers.forEach((w, id) => {
    const o = id * FLOATS;
    const { a, b } = w;
    const plan = plans[id];
    data.set(a, o);
    data[o + 3] = w.kind;
    data.set(b, o + 4);
    data[o + 7] = w.speed;
    data[o + 8] = w.phase;
    data[o + 9] = w.delay;
    data[o + 10] = w.act;
    data[o + 11] = (id % 97) / 97;
    if (w.kind === WALK) {
      data[o + 12] = w.side;
      data[o + 13] = w.shift;
    } else if (w.kind === STAND) {
      data[o + 12] = w.yaw;
      data[o + 13] = w.sit;
    } else if (plan) {
      data[o + 12] = plan.period;
      data[o + 13] = plan.t0;
      data[o + 14] = plan.start;
      data[o + 15] = plan.speed;
    }
    linear(w.color).toArray(data, o + 16);
    linear(w.umbrella).toArray(data, o + 19);
    spot[id * 4] = (a[0] + b[0]) / 2;
    spot[id * 4 + 1] = (a[1] + b[1]) / 2;
    spot[id * 4 + 2] = (a[2] + b[2]) / 2;
    spot[id * 4 + 3] = Math.hypot(b[0] - a[0], b[2] - a[2]) / 2 + w.shift;
  });
  return { data, spot };
}

// 계획은 첫 프레임 뒤 나눠 계산하고, 끝나면 그때부터 그린다
export function buildPedestrians(
  shared: NeonUniforms,
  L: Layout,
  windowAt: (roadId: number, s: number) => CrossingWindow,
): Pedestrians {
  let walkers: readonly Walker[] = [];
  let packed: Packed | null = null;
  let found = new Float32Array(0); // 고르는 동안 쓰는 사람마다의 거리, 안 그리면 -1
  let plans: (CrossPlan | null)[] = [];
  let robots: Robots | null = null;
  let disposed = false;
  const group = new THREE.Group();
  group.name = 'neon-street-life';

  const far = instanced(pedestrianGeometry(), PED_MAX);
  const close = instanced(nearPedestrianGeometry(), NEAR_MAX);
  const dots = instanced(dotPedestrianGeometry(), DOT_MAX);

  const uRain = { value: 0 };
  const uCrowd = { value: 1 };
  const uReach = { value: PED_REACH };
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0 });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uTime: shared.uTime,
      uNight: shared.uNight,
      uPower: shared.uPower,
      uRain,
      uCrowd,
      uReach,
      uRimGlow: { value: new THREE.Color(NEON.neonTeal.hex).multiplyScalar(0.45) },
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
      .replace('#include <common>', '#include <common>\nvarying vec3 vPed;\nvarying vec3 vGlow;')
      .replace('#include <color_fragment>', 'diffuseColor.rgb = vPed;')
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

  let lookKey = '';
  let reach = PED_REACH;
  let picked: readonly number[] = [];
  let close_: ReadonlySet<number> | null = null; // null이면 다시 나눈다
  let splitAt = 0;
  const dir = new THREE.Vector3();
  const at = new THREE.Vector3(); // distance가 잰 사람의 지금 자리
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

  const select = (eye: THREE.Vector3, crowd: number, low: boolean): void => {
    if (!packed) return;
    const { data, spot } = packed;
    const level = Math.hypot(dir.x, dir.z) > 0.5;
    const flat = Math.hypot(dir.x, dir.z) || 1;
    const [dx, dz] = [dir.x / flat, dir.z / flat];
    bins.fill(0);
    // 화면에 안 나올 사람(시간대로 숨긴 사람, 카메라 뒤)은 삼각형을 쓰지 않게 뺀다
    for (let id = 0; id < found.length; id++) {
      found[id] = -1;
      const o = id * 4;
      const ex = (spot[o] ?? 0) - eye.x;
      const ez = (spot[o + 2] ?? 0) - eye.z;
      const half = spot[o + 3] ?? 0;
      if (Math.abs(ex) - half > PED_REACH || Math.abs(ez) - half > PED_REACH) continue;
      if ((data[id * FLOATS + 10] ?? 0) > crowd) continue;
      const ey = eye.y - (spot[o + 1] ?? 0);
      const away = Math.sqrt(ex * ex + ez * ez);
      const near = Math.max(0, away - half);
      const d = Math.sqrt(near * near + ey * ey);
      if (d >= PED_REACH) continue;
      const mid = d < MID_R;
      if (!mid && (data[id * FLOATS + 11] ?? 0) > keepAt(d - SLACK)) continue;
      if (level && near - SLACK > Math.max(BESIDE, ey)) {
        const ahead = ex * dx + ez * dz;
        if (ahead < (mid ? BEHIND : DOT_BESIDE) * away - half - SLACK) continue;
      }
      found[id] = d;
      const bin = Math.floor(d / BIN);
      bins[bin] = (bins[bin] ?? 0) + 1;
    }
    const mid = Math.min(MID_R, limit(low ? PED_LOW : PED_MAX, 0));
    reach = limit(low ? DOT_LOW : DOT_MAX, mid);
    const ids: number[] = [];
    const rest: number[] = [];
    for (let id = 0; id < found.length; id++) {
      const d = found[id] ?? -1;
      if (d < 0 || d >= reach) continue;
      (d < mid ? ids : rest).push(id);
    }
    picked = ids;
    close_ = null;
    write(dots, rest);
    dotMesh.visible = rest.length > 0;
  };

  const distance = (id: number, eye: THREE.Vector3, t: number): number => {
    const w = walkers[id];
    if (!w) return Infinity;
    let [x, y, z] = w.a;
    if (w.kind === WALK) ({ x, y, z } = loopAt(w, w.phase, w.speed, t));
    else if (w.kind !== STAND) {
      const plan = plans[id];
      const f = plan ? crossingAt(w, plan, t) : 0;
      x += (w.b[0] - w.a[0]) * f;
      z += (w.b[2] - w.a[2]) * f;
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
      const w = walkers[id];
      if (!w) continue;
      const reach = Math.hypot(w.b[0] - w.a[0], w.b[2] - w.a[2]) / 2 + w.shift;
      const track = Math.hypot((w.a[0] + w.b[0]) / 2 - eye.x, (w.a[2] + w.b[2]) / 2 - eye.z);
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

  void planStreetLifeLater(L).then((life) => {
    if (disposed) return;
    walkers = life.walkers;
    plans = walkers.map((w) =>
      w.kind === WALK || w.kind === STAND
        ? null
        : crossingPlan(w, windowAt(w.road, w.s), w.delay / 6.28),
    );
    packed = pack(walkers, plans);
    found = new Float32Array(walkers.length);
    robots = buildRobots(
      shared,
      { street: life.robots, yard: life.yard, big: life.big, sky: life.sky },
      windowAt,
    );
    group.add(robots.mesh);
    lookKey = '';
  });

  return {
    mesh: group,
    get count() {
      return walkers.length;
    },
    update(view, env) {
      robots?.update(view, env);
      const camera = view.position;
      const shown = camera.y < PED_REACH;
      mesh.visible = shown;
      if (!shown) {
        nearMesh.visible = false;
        dotMesh.visible = false;
        lookKey = '';
        return;
      }
      uRain.value = env.rain;
      uCrowd.value = crowdAt(env.timeOfDay);
      const low = env.quality === 'low';
      view.getWorldDirection(dir);
      const crowd = Math.ceil(uCrowd.value * CROWD_STEPS) / CROWD_STEPS;
      const key = [
        Math.floor(camera.x / CELL),
        Math.floor(camera.z / CELL),
        Math.floor(camera.y / CLIMB),
        Math.round(Math.atan2(dir.x, dir.z) / TURN),
        crowd,
        low,
      ].join();
      if (key !== lookKey) {
        lookKey = key;
        select(camera, crowd, low);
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
    },
  };
}
