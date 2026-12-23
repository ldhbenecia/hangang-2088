import * as THREE from 'three';
import { MATERIAL, NEON } from '../core/palette';
import { mixHex } from '../core/color';
import type { Env } from '../core/types';
import type { Layout } from '../city/layout';
import type { CrossingWindow } from './signals';
import type { NeonUniforms } from './glsl';
import { NEAR_GLSL, STRIDE, nearPedestrianGeometry, pedestrianGeometry } from './pedestrianBody';
import { BEHIND, BESIDE, TURN, buildRobots, type Robots } from './robotMesh';
import { TRACK_GLSL, loopAt } from './sidewalks';
import {
  STAND,
  WALK,
  WalkerIndex,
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
const RADIUS = 170; // m
const CELL = 40; // m, 카메라가 이 칸을 넘을 때만 다시 고른다
export const NEAR_MAX = 55; // 다듬은 몸으로 그리는 사람
const NEAR_LOW = 12;
const NEAR_R = 24; // m
const NEAR_EVERY = 0.25; // s, 걸어 들어오고 나가는 사람을 다시 가르는 간격
const MAX_CAM_Y = 160; // m, 이보다 높으면 그리지 않는다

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

const VERT_BODY = /* glsl */ `
vec3 pP; vec2 pF2; float pMove; float pSit;
pedFrame(pP, pF2, pMove, pSit);
vec3 pF = vec3(pF2.x, 0.0, pF2.y);
vec3 pR = vec3(pF2.y, 0.0, -pF2.x);
float rainy = smoothstep(0.15, 0.4, uRain);
float show = step(iP.z, uCrowd);
float pace = iA.w > 0.5 && iA.w < 1.5 && iX.w > 0.0 ? iX.w : iB.w;
float stride = uTime * ${STRIDE.toFixed(1)} * pace + iP.w * 6.28;
bool nearBody = aPart > 6.5 || aPivot.w < -1.5;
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
if (aPart > 6.5) {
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

interface Crowd {
  geo: THREE.InstancedBufferGeometry;
  data: Record<'iA' | 'iB' | 'iP' | 'iX' | 'iColor' | 'iUmb', Float32Array>;
  attrs: THREE.InstancedBufferAttribute[];
}

function instanced(base: THREE.BufferGeometry, max: number): Crowd {
  const geo = new THREE.InstancedBufferGeometry();
  for (const [name, attr] of Object.entries(base.attributes)) geo.setAttribute(name, attr);
  const data = {
    iA: new Float32Array(max * 4),
    iB: new Float32Array(max * 4),
    iP: new Float32Array(max * 4),
    iX: new Float32Array(max * 4),
    iColor: new Float32Array(max * 3),
    iUmb: new Float32Array(max * 3),
  };
  const attrs = Object.entries(data).map(([name, arr]) => {
    const a = new THREE.InstancedBufferAttribute(arr, arr.length / max);
    a.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute(name, a);
    return a;
  });
  geo.instanceCount = 0;
  return { geo, data, attrs };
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

  const far = instanced(pedestrianGeometry(), PED_MAX);
  const close = instanced(nearPedestrianGeometry(), NEAR_MAX);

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
  for (const m of [mesh, nearMesh]) {
    m.frustumCulled = false;
    group.add(m);
  }

  const color = new THREE.Color();
  let cellX = Number.NaN;
  let cellZ = Number.NaN;
  let cap = PED_MAX;
  let lookKey = '';
  let picked: readonly number[] = [];
  let close_: ReadonlySet<number> | null = null; // null이면 다시 나눈다
  let splitAt = 0;
  const dir = new THREE.Vector3();
  const at = new THREE.Vector3(); // distance가 잰 사람의 지금 자리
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
    picked = ids;
    close_ = null;
  };

  const write = (to: Crowd, ids: readonly number[]): void => {
    const { data } = to;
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
      else data.iX.fill(0, i * 4, i * 4 + 4);
      color.setHex(w.color).toArray(data.iColor, i * 3);
      color.setHex(w.umbrella).toArray(data.iUmb, i * 3);
    });
    for (const a of to.attrs) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, ids.length * a.itemSize);
      a.needsUpdate = true;
    }
    to.geo.instanceCount = ids.length;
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

  // picked는 가까운 트랙부터라 앞쪽만 본다. 지금 있는 자리로 재야 걸어오는 사람이 제때 바뀐다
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
    get count() {
      return walkers.length;
    },
    update(view, env) {
      robots?.update(view, env);
      const camera = view.position;
      mesh.visible = camera.y < MAX_CAM_Y;
      if (!mesh.visible) {
        nearMesh.visible = false;
        close_ = null;
        return;
      }
      uRain.value = env.rain;
      uCrowd.value = crowdAt(env.timeOfDay);
      const cx = Math.floor(camera.x / CELL);
      const cz = Math.floor(camera.z / CELL);
      const want = env.quality === 'low' ? PED_LOW : PED_MAX;
      view.getWorldDirection(dir);
      const crowd = Math.ceil(uCrowd.value * CROWD_STEPS) / CROWD_STEPS;
      const key = `${crowd},${Math.round(Math.atan2(dir.x, dir.z) / TURN)}`;
      if (cx !== cellX || cz !== cellZ || want !== cap || key !== lookKey) {
        lookKey = key;
        cap = want;
        cellX = cx;
        cellZ = cz;
        select(camera.x, camera.z, crowd);
      }
      const t = shared.uTime.value;
      if (close_ && Math.abs(t - splitAt) < NEAR_EVERY) return;
      splitAt = t;
      split(camera, t, env.quality === 'low' ? NEAR_LOW : NEAR_MAX);
    },
    dispose() {
      disposed = true;
      far.geo.dispose();
      close.geo.dispose();
      mat.dispose();
      robots?.dispose();
    },
  };
}
