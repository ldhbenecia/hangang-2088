import * as THREE from 'three';
import { MATERIAL, NEON } from '../core/palette';
import { mixHex } from '../core/color';
import type { NeonUniforms } from './glsl';
import { ARM, HIP, HIP_X, LEG, SHOULDER, SHOULDER_X } from './peopleFormat';
import { TPL_ROW, type PeopleTemplates } from './peopleBodies';
import { Bone, Part } from './peopleSewing';
import { NEAR_FADE_GLSL, RUN_STANCE, RUN_STRIDE, STANCE, STRIDE } from './peopleGait';
import { TRACK_GLSL } from './sidewalks';
import { KERB_GLSL } from './walkerMotion';
import { ACCENTS } from './peopleLook';

export const SLOT_TEXELS = 8; // 사람 값 7텍셀(streetLifeData FIELDS) + 몸 시작 정점

const PANTS = [
  mixHex(MATERIAL.facadeDark, NEON.windowCool.hex, 0.16),
  MATERIAL.facadeDark,
  MATERIAL.deckUnderside,
  mixHex(MATERIAL.facadeDark, MATERIAL.concrete, 0.45),
  mixHex(MATERIAL.facadeDark, NEON.neonMagenta.hex, 0.1),
];
const HAIR = [
  MATERIAL.deckUnderside,
  mixHex(MATERIAL.deckUnderside, NEON.neonOrange.hex, 0.12), // 짙은 갈색
  mixHex(MATERIAL.deckUnderside, NEON.neonOrange.hex, 0.28), // 갈색
  mixHex(MATERIAL.laneWhite, MATERIAL.concrete, 0.4), // 은발
  mixHex(MATERIAL.facadeDark, NEON.neonMagenta.hex, 0.5), // 물들인 머리
];

const f = (x: number): string => x.toFixed(4);
const is = (p: number): string => `(abs(aPart - ${p}.0) < 0.5)`;

const VERT_PARS = /* glsl */ `
uniform float uTime;
uniform float uUmbrella;
uniform float uCrowd;
uniform float uNight;
uniform float uPower;
uniform float uReach;
uniform vec3 uDeviceGlow;
uniform highp sampler2D uTpl;
uniform highp sampler2D uFolk;
uniform vec3 uPants[5];
uniform vec3 uHair[5];
uniform vec3 uAccent[${ACCENTS.length}];
varying vec3 vPed;
varying vec3 vGlow;
varying vec3 vPedN;
varying vec3 vCloth; // 편 자세의 좌표. 주름과 직조 무늬가 몸에 붙는다
varying vec4 vKind; // 보이는 정도, 반투명, 주름, 가장자리 빛
${TRACK_GLSL}${KERB_GLSL}
void pedFrame(vec4 iA, vec4 iB, vec4 iP, vec4 iX, out vec3 P, out vec2 F, out float moving, out float sit) {
  vec3 a = iA.xyz;
  vec3 b = iB.xyz;
  sit = 0.0;
  if (iA.w < 0.5) {
    trackFrame(a, b, iX.x, iX.y, iP.x, iB.w, iX.w, iX.z, uTime, P, F, moving);
    moving = 1.0 - moving;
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
vec3 bendX(vec3 v, float a) { // 앞으로 a만큼 돌린다
  float c = cos(a);
  float s = sin(a);
  return vec3(v.x, v.y * c + v.z * s, v.z * c - v.y * s);
}
vec3 rollZ(vec3 v, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec3(v.x * c - v.y * s, v.x * s + v.y * c, v.z);
}
vec3 yawY(vec3 v, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec3(v.x * c + v.z * s, v.y, v.z * c - v.x * s);
}
// 허벅지, 정강이, 발의 각과 무릎, 발목 자리
struct Leg { float thigh; float shin; float foot; vec3 knee; vec3 ankle; };
Leg legAt(float side, float cycle, float moving, float sit, float tall, float run) {
  float q = fract(cycle + (side > 0.0 ? 0.5 : 0.0));
  float st = mix(${f(STANCE)}, ${f(RUN_STANCE)}, run);
  float half_ = st * ${f(Math.PI / STRIDE)} / mix(1.0, ${f(RUN_STRIDE)}, run) / tall;
  float u = clamp((q - st) / (1.0 - st), 0.0, 1.0);
  float z = q < st ? mix(half_, -half_, q / st) : mix(-half_, half_, smoothstep(0.0, 1.0, u));
  z *= moving;
  float reach = ${f(LEG * 2 - 0.002)};
  float y = -${f(LEG * 2)} + 0.035 * moving + mix(0.11, 0.3, run) * sin(u * 3.14159) * moving;
  y = max(y, -sqrt(max(reach * reach - z * z, 0.01))); // 다리가 닿지 않으면 뒤꿈치가 들린다
  float bend = acos(clamp(length(vec2(z, y)) / ${f(LEG * 2)}, 0.0, 1.0));
  float base = atan(z, -y);
  Leg l;
  l.thigh = base + bend;
  l.shin = base - bend;
  l.foot = (u > 0.0 ? l.shin * 0.6 : min(l.shin + 0.2, 0.0) * 0.5) * moving;
  if (sit > 0.0) {
    bool ground = sit > 0.6; // 돗자리에 무릎을 세우고 앉는다
    l.thigh = ground ? 1.95 : 1.45;
    l.shin = ground ? 1.19 : 0.05;
    l.foot = 0.0;
  }
  vec3 hip = vec3(side * ${f(HIP_X)}, ${f(HIP)}, 0.0);
  l.knee = hip + bendX(vec3(0.0, -${f(LEG)}, 0.0), l.thigh);
  l.ankle = l.knee + bendX(vec3(0.0, -${f(LEG)}, 0.0), l.shin);
  return l;
}
// x: 어깨, y: 팔꿈치, z: 안쪽으로 모으는 각, w: 벌리는 각
vec4 armPose(float pose, bool right, float moving, float sit, float swing, float run) {
  vec4 p = vec4(swing * mix(0.42, 0.75, run) * moving, 0.16 + mix(0.22, 1.25, run) * moving, 0.12, 0.09);
  p.y += 0.25 * max(p.x, 0.0);
  if (pose < 0.5 || run > 0.5) return sit > 0.0 ? vec4(0.42, 0.85, 0.22, 0.08) : p;
  if (pose < 1.5) return right ? vec4(0.42, 1.5, 0.42, 0.04) : p; // 화면을 본다
  if (pose < 2.5) return right ? vec4(0.62, 2.3, 0.3, 0.12) : p; // 통화
  if (pose < 3.5) return vec4(-0.12 + p.x * 0.25, 0.62, 0.36, 0.2); // 주머니에 손
  if (pose < 4.5) return vec4(right ? 0.5 : 0.42, 1.42, 1.05, 0.05); // 팔짱
  return vec4(0.35, 1.2, 0.3, 0.03); // 두 손으로 든다
}
`;

// 멀수록 사람을 솎는다. 셰이더와 고르는 코드가 같은 식을 써야 경계에서 튀지 않는다
const KEEP_GLSL = '(1.1 - 0.7 * smoothstep(250.0, 650.0, d))';
export function keepAt(d: number): number {
  const q = Math.min(Math.max((d - 250) / 400, 0), 1);
  return 1.1 - 0.7 * q * q * (3 - 2 * q);
}

const VERT_BODY = /* glsl */ `
int fSlot = int(position.x + 0.5); // position은 좌표가 아니라 (칸, 그 옷의 몇째 정점)이다
vec4 iA = texelFetch(uFolk, ivec2(0, fSlot), 0);
vec4 iB = texelFetch(uFolk, ivec2(1, fSlot), 0);
vec4 iP = texelFetch(uFolk, ivec2(2, fSlot), 0);
vec4 iX = texelFetch(uFolk, ivec2(3, fSlot), 0);
vec4 iColor = texelFetch(uFolk, ivec2(4, fSlot), 0);
vec4 iUmb = texelFetch(uFolk, ivec2(5, fSlot), 0);
vec4 iTrim = texelFetch(uFolk, ivec2(6, fSlot), 0);
int fVert = int(position.y + 0.5) + int(texelFetch(uFolk, ivec2(7, fSlot), 0).x + 0.5);
ivec2 fAt = ivec2((fVert % ${TPL_ROW}) * 3, fVert / ${TPL_ROW});
vec4 fT0 = texelFetch(uTpl, fAt, 0);
vec3 lNormal = texelFetch(uTpl, fAt + ivec2(1, 0), 0).xyz;
vec4 fT2 = texelFetch(uTpl, fAt + ivec2(2, 0), 0);
vec3 local = fT0.xyz;
float aPart = fT0.w;
vCloth = local;
vec3 pP; vec2 pF2; float pMove; float pSit;
pedFrame(iA, iB, iP, iX, pP, pF2, pMove, pSit);
vec3 pF = vec3(pF2.x, 0.0, pF2.y);
vec3 pR = vec3(pF2.y, 0.0, -pF2.x);
float umbHash = fract(iP.w * 11.39);
float rainy = smoothstep(umbHash, umbHash + 0.03, uUmbrella); // 우산을 편 정도
float show = step(iP.z, uCrowd);
float pace = iA.w > 0.5 && iA.w < 1.5 && iX.w > 0.0 ? iX.w : iB.w;
float run = smoothstep(2.05, 2.4, pace) * pMove;
float cycle = (uTime * ${f(STRIDE)} * (run > 0.5 ? ${f(RUN_STRIDE)} : 1.0) * pace) / 6.28318 + iP.w;
vec3 rnd = fract(iP.w * vec3(23.17, 41.71, 67.33));
float tall = 0.94 + 0.13 * rnd.x;
float pose = iTrim.w;
vec3 toEye = cameraPosition - pP;
toEye.y -= clamp(toEye.y, 0.0, 1.8);
vKind = vec4(smoothstep(1.1, 2.4, length(toEye)), 0.0, 0.0, 1.0); // 카메라에 붙은 사람이 화면을 가리지 않게
float held = step(0.5, pose) * step(pose, 2.5) * (1.0 - step(0.5, rainy)) * (1.0 - step(0.5, run));
float far = 0.0;
bool dot_ = ${is(Part.dotLegs)} || ${is(Part.dotTop)} || ${is(Part.dotHead)};
if (dot_) {
  vec3 eye = cameraPosition - pP;
  float d = length(eye);
  pF = vec3(normalize(eye.xz + vec2(1e-4)), 0.0).xzy;
  pR = vec3(pF.z, 0.0, -pF.x);
  far = smoothstep(80.0, 300.0, d);
  if (aPart < ${Part.dotLegs}.5) local.x *= 1.0 + 0.5 * pMove * sin(cycle * 6.28318);
  if (aPart > ${Part.dotTop}.5 && rainy > 0.5) local = vec3(local.x * 5.0, local.y + (local.y > 1.6 ? 0.45 : 0.6), 0.0);
  local *= clamp(1.0 + (d - 140.0) / 420.0, 1.0, 2.0);
  local *= smoothstep(0.0, 0.08, ${KEEP_GLSL} - iP.w) * (1.0 - smoothstep(uReach - 110.0, uReach - 60.0, d));
  local.z = -local.y * 0.7 * clamp(eye.y / d, 0.0, 1.0); // 내려다볼 때 판이 납작해지지 않게 눕힌다
  pP.y -= pSit > 0.6 ? pSit * tall : pSit;
} else {
  float side = fT2.z;
  float u = fT2.y;
  if (${is(Part.umbrella)} || ${is(Part.shaft)}) {
    local.xz *= rainy;
    local.y = mix(1.4, local.y, rainy);
  }
  if (${is(Part.device)}) local = mix(vec3(side * ${f(SHOULDER_X)}, ${f(SHOULDER - ARM)}, 0.0), local, held);
  if (fT2.x > ${Bone.leg - 0.5} && fT2.x < ${Bone.leg + 0.5}) {
    Leg l = legAt(side, cycle, pMove, pSit, tall, run);
    vec3 hip = vec3(side * ${f(HIP_X)}, ${f(HIP)}, 0.0);
    vec3 up = hip + bendX(local - hip, l.thigh);
    vec3 nUp = bendX(lNormal, l.thigh);
    vec3 low = l.knee + bendX(local - hip + vec3(0.0, ${f(LEG)}, 0.0), l.shin);
    vec3 nLow = bendX(lNormal, l.shin);
    vec3 end = l.ankle + bendX(local - hip + vec3(0.0, ${f(LEG * 2)}, 0.0), l.foot);
    vec3 nEnd = bendX(lNormal, l.foot);
    vec3 v = u < 1.0 ? mix(local, up, u) : u < 2.0 ? mix(up, low, u - 1.0) : mix(low, end, u - 2.0);
    lNormal = u < 1.0 ? mix(lNormal, nUp, u) : u < 2.0 ? mix(nUp, nLow, u - 1.0) : mix(nLow, nEnd, u - 2.0);
    local = v;
  } else if (fT2.x > ${Bone.arm - 0.5} && fT2.x < ${Bone.arm + 0.5}) {
    float swing = cos((cycle + (side > 0.0 ? 0.0 : 0.5)) * 6.28318);
    vec4 a = armPose(pose, side > 0.0, pMove, pSit, swing, run);
    if (rainy > 0.5 && side > 0.0) a = vec4(0.25, 1.35, 0.1, 0.02); // 비 오면 오른팔로 우산을 든다
    vec3 sh = vec3(side * ${f(SHOULDER_X)}, ${f(SHOULDER)}, 0.0);
    vec3 e = vec3(0.0, -${f(ARM)}, 0.0);
    vec3 up = bendX(local - sh, a.x);
    vec3 nUp = bendX(lNormal, a.x);
    vec3 low = bendX(e + bendX(rollZ(local - sh - e, -side * a.z), a.y), a.x);
    vec3 nLow = bendX(bendX(rollZ(lNormal, -side * a.z), a.y), a.x);
    float k = clamp(u - 1.0, 0.0, 1.0);
    vec3 v = sh + rollZ(mix(up, low, k), side * a.w);
    vec3 n = rollZ(mix(nUp, nLow, k), side * a.w);
    float w = min(u, 1.0);
    local = mix(local, v, w);
    lNormal = mix(lNormal, n, w);
  } else if (fT2.x > ${Bone.hem - 0.5}) {
    Leg r = legAt(1.0, cycle, pMove, pSit, tall, run);
    Leg l = legAt(-1.0, cycle, pMove, pSit, tall, run);
    float a = mix(l.thigh, r.thigh, smoothstep(-0.12, 0.12, local.x));
    a = pSit > 0.0 ? a * smoothstep(0.0, 0.25, u) : a * u * 0.75;
    a += sin(uTime * 1.7 + iP.y + local.x * 6.0) * 0.03 * u; // 옷자락이 살짝 날린다
    vec3 hip = vec3(0.0, 0.92, 0.0);
    local = hip + bendX(local - hip, a);
    lNormal = bendX(lNormal, a);
    if (pSit > 0.0) local.y = mix(local.y, 0.9 + (local.y - 0.92) * 0.5, smoothstep(0.0, 0.3, u)); // 앉으면 옷자락이 허벅지에 눕는다
  } else if (fT2.x > ${Bone.head - 0.5}) {
    float look = 0.35 * sin(uTime * 0.31 + iP.y * 3.0) * smoothstep(-0.2, 0.4, sin(uTime * 0.17 + iP.y));
    float nod = pose > 0.5 && pose < 1.5 ? 0.42 : 0.0;
    vec3 neck = vec3(0.0, 1.47, -0.01);
    local = neck + bendX(yawY(local - neck, look * u), -nod * u);
    lNormal = bendX(yawY(lNormal, look * u), -nod * u);
  }
  float lean = run * 0.14 + pMove * 0.03;
  vec3 waist = vec3(0.0, 0.95, 0.0);
  if (local.y > 0.95) {
    float w = smoothstep(0.95, 1.2, local.y);
    local = waist + bendX(local - waist, -lean * w);
  }
  float hips = sin(cycle * 6.28318) * 0.018 * pMove + (1.0 - pMove) * step(pSit, 0.0) * sin(uTime * 0.5 + iP.y) * 0.012;
  local.x += hips * smoothstep(0.0, 0.9, local.y);
  pP.y -= pMove * 0.035 * tall + (pSit > 0.6 ? pSit * tall : pSit);
  pP.y += run * 0.05 * (1.0 - cos(cycle * 12.56637)) * 0.5;
}
vec3 pants = uPants[int(rnd.y * 4.99)];
vec3 skin = vec3(0.4, 0.245, 0.175) * (0.72 + 0.42 * rnd.x);
vec3 accent = uAccent[int(iUmb.w + 0.5)];
vec3 hair = uHair[rnd.z > 0.9 ? 4 : rnd.z > 0.8 ? 3 : int(rnd.z * 3.7)];
float lit = uNight * uPower;
float beat = 0.86 + 0.14 * sin(uTime * 1.6 + iP.w * 40.0);
float gleam = 0.66 / max(dot(accent, vec3(0.2126, 0.7152, 0.0722)), 0.42); // 어느 색이든 bloom 임계 바로 아래까지 밝힌다
vec3 glowing = accent * gleam * mix(0.4, 1.0, uNight) * uPower * beat;
vPed = iColor.rgb;
vKind.z = 1.0;
if (${is(Part.trim)}) vPed = iTrim.rgb;
if (${is(Part.pants)} || ${is(Part.dotLegs)}) vPed = pants;
if (${is(Part.skin)} || ${is(Part.dotHead)}) { vPed = skin; vKind.z = 0.0; }
if (${is(Part.hair)}) { vPed = hair; vKind.z = 0.4; }
if (${is(Part.shoe)}) { vPed = rnd.z > 0.6 ? vec3(0.34) : vec3(0.025); vKind.z = 0.0; }
if (${is(Part.gear)}) { vPed = vec3(0.022, 0.024, 0.028); vKind.z = 0.0; }
if (${is(Part.metal)}) { vPed = mix(vec3(0.3, 0.32, 0.34), vec3(0.06), step(0.5, rnd.y)); vKind.z = -1.0; }
if (${is(Part.pale)}) vPed = vec3(0.46, 0.46, 0.44);
if (${is(Part.brow)}) vPed = hair * 0.6;
if (${is(Part.lip)}) { vPed = skin * vec3(1.0, 0.55, 0.55); vKind.z = 0.0; }
if (${is(Part.eye)}) { vPed = vec3(0.012); vKind.z = 0.0; }
if (${is(Part.clear)}) { vPed = mix(vec3(0.5), accent, 0.3) * 0.7; vKind.y = 1.0; vKind.z = 0.35; }
if (${is(Part.umbrella)}) { vPed = rnd.x > 0.45 ? mix(vec3(0.4), accent, 0.35) : iUmb.rgb * 0.6; vKind.y = step(0.45, rnd.x); vKind.z = 0.0; }
if (${is(Part.dotTop)}) vPed = iColor.rgb;
if (${is(Part.dotHead)} && rainy > 0.5) vPed = iUmb.rgb;
vGlow = vPed * 0.09 * lit;
if (${is(Part.glow)}) { vPed = accent * 0.3; vGlow = glowing; vKind.zw = vec2(0.0); }
if (${is(Part.shaft)}) { vPed = accent * 0.2; vGlow = glowing * 0.7 * step(0.45, rnd.x); vKind.zw = vec2(0.0); }
if (${is(Part.hairGlow)}) { float dyed = step(0.5, rnd.z); vPed = mix(hair, accent, 0.6 * dyed); vGlow = accent * 0.12 * dyed * lit; }
if (${is(Part.visor)}) { vPed = accent * 0.12 + 0.01; vGlow = accent * (0.16 + 0.22 * uNight) * uPower; vKind.z = -2.0; }
if (${is(Part.device)}) { vPed = vec3(0.02); vGlow = uDeviceGlow * mix(0.3, 0.8, uNight) * uPower * step(0.0, lNormal.y); vKind.z = 0.0; }
if (dot_) {
  vKind = vec4(1.0, 0.0, 0.0, 0.0);
  vGlow = vPed * mix(0.11, 0.5, far) * lit * (${is(Part.dotHead)} && rainy > 0.5 ? 0.25 : 1.0);
  if (${is(Part.dotTop)}) vGlow += accent * step(0.35, rnd.y) * 0.22 * far * lit;
}
if (iA.w < 0.5) vKind.x *= trackShow(iA.xyz, iB.xyz, iX.x, iX.y, iX.z, iX.w, iP.x, iB.w, uTime);
vec3 objectNormal = pR * lNormal.x + vec3(0.0, lNormal.y, 0.0) + pF * lNormal.z;
vPedN = normalMatrix * objectNormal;
#ifdef USE_TANGENT
  vec3 objectTangent = vec3(tangent.xyz);
#endif
`;

const FRAG_PARS = /* glsl */ `
uniform float uRim;
varying vec3 vPed;
varying vec3 vGlow;
varying vec3 vCloth;
varying vec3 vPedN;
varying vec4 vKind;
float weave(vec3 p) {
  // 비스듬히 접히는 주름. 큰 물결이 자리를 정하고 잔주름이 그 안에만 생긴다
  float big = sin(p.y * 9.0 + p.x * 14.0 - p.z * 11.0 + sin(p.x * 23.0) * 0.8);
  float fine = sin(p.y * 38.0 - p.x * 27.0 + p.z * 21.0 + big * 2.2);
  return big * 0.55 + fine * smoothstep(0.0, 0.8, big) * 0.6;
}
`;

export interface PeopleMaterial {
  mat: THREE.MeshStandardMaterial;
  folk: THREE.DataTexture;
  uUmbrella: THREE.IUniform<number>;
  uCrowd: THREE.IUniform<number>;
  uReach: THREE.IUniform<number>;
  dress(tpl: PeopleTemplates): void;
  dispose(): void;
}

function bodyTexture(tpl: PeopleTemplates): THREE.DataTexture {
  const half = new Uint16Array(tpl.data.length);
  for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(tpl.data[i] ?? 0);
  const tex = new THREE.DataTexture(
    half,
    TPL_ROW * 3,
    tpl.rows,
    THREE.RGBAFormat,
    THREE.HalfFloatType,
  );
  tex.needsUpdate = true;
  return tex;
}

// 모든 사람이 같은 재질을 쓴다. 옷과 몸은 텍스처에서 읽어 종류가 늘어도 드로콜이 그대로다
export function peopleMaterial(
  shared: NeonUniforms,
  slots: number,
  reach: number,
  uRoute: THREE.IUniform<THREE.DataTexture>,
): PeopleMaterial {
  const folk = new THREE.DataTexture(
    new Float32Array(slots * SLOT_TEXELS * 4),
    SLOT_TEXELS,
    slots,
    THREE.RGBAFormat,
    THREE.FloatType,
  );
  folk.needsUpdate = true;
  const uTpl: THREE.IUniform<THREE.DataTexture | null> = { value: null };
  const uUmbrella = { value: 0 };
  const uCrowd = { value: 1 };
  const uReach = { value: reach };
  const mat = new THREE.MeshStandardMaterial({
    roughness: 0.82,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uTime: shared.uTime,
      uNight: shared.uNight,
      uPower: shared.uPower,
      uUmbrella,
      uCrowd,
      uReach,
      uTpl,
      uFolk: { value: folk },
      uRoute,
      uRim: shared.uNight,
      uPants: { value: PANTS.map((c) => new THREE.Color(c)) },
      uHair: { value: HAIR.map((c) => new THREE.Color(c)) },
      uAccent: { value: ACCENTS.map((c) => new THREE.Color(c)) },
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
      .replace('#include <common>', `#include <common>\n${FRAG_PARS}`)
      .replace(
        '#include <color_fragment>',
        `float vFade = vKind.x * (1.0 - 0.42 * vKind.y * (1.0 - smoothstep(4.0, 8.0, length(vViewPosition)))); // 멀리서는 점묘가 무늬로 보인다
${NEAR_FADE_GLSL}
float cloth = max(vKind.z, 0.0) * (1.0 - smoothstep(9.0, 26.0, length(vViewPosition)));
diffuseColor.rgb = vPed * (1.0 + 0.07 * cloth * weave(vCloth));`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = vKind.z < -1.5 ? 0.12 : vKind.z < -0.5 ? 0.34 : mix(roughnessFactor, 0.25, vKind.y);',
      )
      .replace(
        '#include <metalnessmap_fragment>',
        '#include <metalnessmap_fragment>\nmetalnessFactor = vKind.z < -1.5 ? 0.2 : vKind.z < -0.5 ? 0.75 : 0.0;',
      )
      // 정점 속성에 법선이 없어 three가 면마다 꺾인 법선을 쓰는 것을 막는다
      .replace(
        '#include <normal_fragment_begin>',
        'float faceDirection = gl_FrontFacing ? 1.0 : -1.0;\nvec3 normal = normalize(vPedN) * faceDirection;\nvec3 nonPerturbedNormal = normal;',
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
if (cloth > 0.0) {
  float e = 0.004;
  float h = weave(vCloth);
  vec3 g = vec3(weave(vCloth + vec3(e, 0.0, 0.0)), weave(vCloth + vec3(0.0, e, 0.0)), weave(vCloth + vec3(0.0, 0.0, e))) - h;
  normal = normalize(normal - 0.32 * cloth * g);
}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
float edge = 1.0 - clamp(abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0);
totalEmissiveRadiance += vGlow + (vPed * 0.5 + vec3(0.03, 0.06, 0.07)) * pow(max(edge, 0.0), 3.0) * uRim * vKind.w * (0.35 + 0.9 * vKind.y);`,
      );
  };
  mat.customProgramCacheKey = () => 'neon-pedestrian';
  return {
    mat,
    folk,
    uUmbrella,
    uCrowd,
    uReach,
    dress(tpl) {
      uTpl.value?.dispose();
      uTpl.value = bodyTexture(tpl);
    },
    dispose() {
      mat.dispose();
      folk.dispose();
      uTpl.value?.dispose();
    },
  };
}
