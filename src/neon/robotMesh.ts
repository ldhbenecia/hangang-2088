import * as THREE from 'three';
import { MATERIAL, NEON } from '../core/palette';
import type { Env } from '../core/types';
import type { CrossingWindow } from './signals';
import type { NeonUniforms } from './glsl';
import { NEAR_FADE_GLSL } from './peopleGait';
import { Joint, Part, TPL_ROW, type Templates } from './robotBuilder';
import { BigKind, DRONE_BODY, DRONE_FADE, RobotMode, type Robot } from './robots';
import { TRACK_GLSL } from './sidewalks';
import { KERB_GLSL, WAIT, WalkerIndex, crossingPlan, type CrossPlan } from './walkerMotion';

const CELL = 20; // m, 카메라가 이 칸을 넘을 때만 다시 고른다
export const FAR_VIEW_Y = 120; // m, 카메라가 이 위면 화면 가운데 지면 둘레에서 큰 로봇만 고른다
export const LOFT = 40; // m, 이 위에서는 몇십 m 차이가 보이지 않아 칸을 넓힌다. 궤도를 돌 때 매 프레임 다시 고르지 않게
const MAX_CAM_Y = 900; // m
export const TURN = Math.PI / 9; // rad, 이만큼 돌 때마다 화면 뒤쪽 로봇을 다시 뺀다
export const BEHIND = Math.cos((78 * Math.PI) / 180); // 21:9 화면의 반각 50°에 TURN과 여유를 더한 각
export const BESIDE = 30; // m, 이 안은 뒤에 있어도 둔다
const LOOK_MAX = 900; // m, 높은 카메라가 보는 지면까지 수평 거리 상한
const GROW_FROM = 200; // m, 높은 화면에서 이 거리부터 거리에 비례해 키운다
export const NEAR_LOD = 36; // m, 이 안은 다듬은 몸, 밖은 먼 몸

const THIN_FROM = 120; // m
export const SLOTS = 1700;
const BOT_TEXELS = 7;

export interface RobotPick {
  max: number;
  low: number; // low 품질의 상한
  radius: number; // m
  near?: number; // m, 다듬은 몸을 쓰는 거리(기본 NEAR_LOD)
  dots?: number; // max에 더해 상자 몸으로 그리는 수(low 품질은 1/4)
  dotAt?: number; // m, 이 밖은 상자 몸
  thin?: boolean; // 멀수록 솎는다
  grow?: number; // GROW_FROM 밖에서 거리에 비례해 키우는 상한(기본 1)
}
export const STREET_PICK: RobotPick = {
  max: 170,
  low: 80,
  radius: 700,
  dots: 400,
  dotAt: 60,
  thin: true,
};
export const FAR_STREET: RobotPick = {
  ...STREET_PICK,
  max: 0,
  low: 0,
  radius: 600,
  dots: 650,
  grow: 1.4,
};
export const YARD_PICK: RobotPick = { max: 80, low: 40, radius: 600, dots: 120, dotAt: 260 };
// 카메라가 FAR_VIEW_Y를 지날 때 모양과 크기가 바뀌지 않게 FAR_BIG과 수, 상자 거리, 배율을 맞춘다
export const BIG_PICK: RobotPick = {
  max: 150,
  low: 60,
  radius: 700,
  near: 45,
  dots: 250,
  dotAt: 500,
  grow: 1.6,
};
export const SKY_PICK: RobotPick = { max: 250, low: 80, radius: 1900, near: 90, grow: 3.6 };
export const DRONE_GROW = 1.5; // 화물 드론은 멀리서 robotsSite의 점이 대신 보인다
export const FAR_PICK: RobotPick = { max: 200, low: 60, radius: 600, grow: 3 };
export const FAR_BIG: RobotPick = {
  max: 150,
  low: 60,
  radius: 800,
  dots: 250,
  dotAt: 500,
  grow: 1.6,
};

const VERT_PARS = /* glsl */ `
uniform float uTime;
uniform float uGain;
uniform float uPower;
uniform float uNight;
uniform vec3 uBeaconA;
uniform vec3 uBeaconB;
uniform vec3 uBeaconC;
uniform vec3 uLamp;
uniform vec4 uEdge; // 무리마다 로봇이 다 사라지는 거리
uniform vec2 uFocus;
uniform highp sampler2D uTpl;
uniform highp sampler2D uBot;
varying vec3 vCol;
varying vec3 vGlow;
varying vec4 vSkin; // 몸 좌표, 부위
varying vec3 vBotN;
varying float vShow;
${TRACK_GLSL}${KERB_GLSL}
void robotFrame(vec4 iA, vec4 iB, vec4 iT, vec4 iX, vec2 iK, out vec3 P, out vec2 F, out float moving, out float travel, out float show) {
  vec3 a = iA.xyz;
  vec3 b = iB.xyz;
  moving = 0.0;
  show = 1.0;
  travel = uTime * (iA.w > 0.5 && iX.w > 0.0 ? iX.w : iB.w);
  if (iA.w < 0.5) {
    trackFrame(a, b, iT.x, iT.y, iT.z, iB.w, iX.z, iX.x, uTime, P, F, moving);
    moving = 1.0 - moving;
  } else if (iA.w < 1.5) {
    float len = max(length(b.xz - a.xz), 0.01);
    float s = 0.0;
    float fwd = 1.0;
    if (iX.x > 0.0) {
      float walk = len / iX.w;
      float x = uTime - iX.y;
      float k = floor(x / iX.x);
      float f = x - k * iX.x - iX.z;
      float dk = mod(k, 2.0) > 0.5 ? -1.0 : 1.0;
      float q = clamp(f / walk, 0.0, 1.0);
      s = dk > 0.0 ? q : 1.0 - q;
      moving = step(0.0, f) * step(f, walk);
      fwd = f > walk ? -dk : dk;
    }
    P = mix(a, b, s);
    P.y -= kerbDrop(iT.z, s, len);
    F = (b.xz - a.xz) / len * fwd;
  } else if (iA.w > 3.5) {
    float h = b.y - a.y;
    float f = fract(uTime * iB.w / (2.0 * h + 30.0) + iT.w); // 위아래 끝에서 멈춰 일한다
    travel = (smoothstep(0.03, 0.47, f) - smoothstep(0.53, 0.97, f)) * h;
    P = vec3(a.x, a.y + travel, a.z);
    F = vec2(sin(iK.y), cos(iK.y));
    moving = 1.0;
  } else if (iA.w > 2.5) {
    float len = max(length(b.xz - a.xz), 0.01);
    float d = fract(iT.z + iB.w * uTime / len) * len;
    P = mix(a, b, d / len);
    F = (b.xz - a.xz) / len;
    moving = 1.0;
    show = iT.x == 0.0 ? 1.0 : smoothstep(0.0, 2.5, d) * smoothstep(0.0, 2.5, len - d);
    if (iK.x == 28.0 || iK.x > 34.5) P.y += sin(uTime * 0.6 + iT.w * 6.28) * 0.8; // 화물 드론, 거리 위 드론
  } else {
    float yaw = iK.y;
    float ph = iT.w * 6.28;
    if (iK.x == 3.0) yaw += sin(uTime * 0.25 + ph) * 0.8; // 안내 로봇은 거리를 둘러본다
    if (iK.x == 2.0) yaw += sin(uTime * 0.35 + ph) * 0.5;
    if (iK.x == 7.0) yaw += sin(uTime * 0.45 + ph) * 1.3; // 공장 팔은 집은 것을 옆으로 옮긴다
    if (iK.x == 12.0 || iK.x == 13.0) yaw += uTime * (iK.x == 12.0 ? 0.08 : 0.3);
    P = a;
    if (iK.x == 12.0) P.y += sin(uTime * 1.1 + ph) * 0.05; // 물결에 뜬다
    if (iK.x == 13.0) {
      P.y += sin(uTime * 0.7 + ph) * 0.5;
      P.xz += 2.5 * vec2(sin(uTime * 0.31 + ph), cos(uTime * 0.23 + iT.w * 17.0)); // 설비 위를 훑는다
    }
    F = vec2(sin(yaw), cos(yaw));
  }
}
vec3 tiltX(vec3 v, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec3(v.x, v.y * c + v.z * s, v.z * c - v.y * s);
}
vec3 turnY(vec3 v, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec3(v.x * c + v.z * s, v.y, v.z * c - v.x * s);
}
// 두 마디 관절: 끝점(z, y)을 정하고 무릎 각을 푼다. seg 0 위 마디, 1 아래 마디, 2 끝(돌지 않는다)
void twoLink(inout vec3 v, inout vec3 n, vec3 hip, float l, vec2 to, float bend, float seg) {
  float d = clamp(length(to), 0.05 * l, 1.99 * l);
  float a = atan(to.x, -to.y);
  float k = acos(d / (2.0 * l)) * bend;
  vec3 r = v - hip;
  if (seg < 0.5) {
    v = hip + tiltX(r, a + k);
    n = tiltX(n, a + k);
  } else if (seg < 1.5) {
    vec3 knee = hip + l * vec3(0.0, -cos(a + k), sin(a + k));
    v = knee + tiltX(r + vec3(0.0, l, 0.0), a - k);
    n = tiltX(n, a - k);
  } else {
    v = hip + vec3(0.0, to.y, to.x) + r + vec3(0.0, 2.0 * l, 0.0);
  }
}
// travel: 몸 크기로 나눈 이동 거리(m). 디딘 발은 몸이 나아간 만큼 뒤로 가서 땅에 붙어 있다
void robotJoint(inout vec3 v, inout vec3 n, vec4 pv, float len, float travel, float moving, float seed) {
  float w = pv.w;
  float ph = seed * 6.28;
  if (w < ${Joint.swing.toFixed(1)} - 0.5) {
    float seg = floor(w / 10.0);
    float L = abs(len);
    float C = L * 1.15;
    float q = fract(travel / C + fract(w) + seed);
    float reach = C * 0.3; // 디딤 60% 동안 C * 0.6을 지난다
    float z = q < 0.6 ? mix(reach, -reach, q / 0.6) : mix(-reach, reach, smoothstep(0.6, 1.0, q));
    float lift = q < 0.6 ? 0.0 : sin((q - 0.6) / 0.4 * 3.14159) * 0.16 * L;
    twoLink(v, n, pv.xyz, L * 0.52, vec2(z * moving, lift * moving - L), sign(len), seg);
  } else if (w < ${Joint.turn.toFixed(1)} - 0.5) {
    float a = 0.38 * moving * sin((travel / (len * 1.15) + fract(w) + seed) * 6.28318);
    v = pv.xyz + tiltX(v - pv.xyz, a);
    n = tiltX(n, a);
  } else if (w < ${Joint.turn.toFixed(1)} + 0.5) {
    float a = 0.7 * sin(uTime * 0.4 + ph) * smoothstep(-0.2, 0.2, sin(uTime * 0.13 + ph * 3.0));
    v = pv.xyz + turnY(v - pv.xyz, a);
    n = turnY(n, a);
  } else if (w < ${Joint.wheel.toFixed(1)} + 0.5) {
    float a = -mod(travel * moving / len, 6.28318);
    v = pv.xyz + tiltX(v - pv.xyz, a);
    n = tiltX(n, a);
  } else if (w < ${Joint.spin.toFixed(1)} + 0.5) {
    float a = mod(uTime * len, 6.28318);
    v = pv.xyz + turnY(v - pv.xyz, a);
    n = turnY(n, a);
  } else if (w < ${Joint.crawl.toFixed(1)} + 0.99) {
    float q = fract(travel / len + fract(w) + seed);
    v.y += q < 0.6 ? mix(0.3, -0.3, q / 0.6) * len : mix(-0.3, 0.3, smoothstep(0.6, 1.0, q)) * len;
    v.z += q < 0.6 ? 0.0 : sin((q - 0.6) / 0.4 * 3.14159) * 0.25;
  } else if (w > ${Joint.pedal.toFixed(1)} - 0.5) {
    float a = travel * moving / 0.85 + ph + (pv.x > 0.0 ? 0.0 : 3.14159); // 한 바퀴에 5.3 m
    twoLink(v, n, pv.xyz, len, vec2(0.18 + 0.15 * sin(a), -0.63 + 0.15 * cos(a)), 1.0, w - ${Joint.pedal.toFixed(1)});
  } else {
    float t = uTime * 0.9 + ph;
    float l = abs(len);
    vec2 to = len > 0.0
      ? l * vec2(1.3 + 0.35 * sin(t), -0.35 + 0.5 * sin(t * 2.0 + 0.8)) // 집고, 옮기고, 내려놓는다
      : l * vec2(1.05 + 0.3 * sin(t * 0.6), 1.15 + 0.3 * sin(t * 0.37 + 1.0)); // 위로 뻗어 훑는다
    twoLink(v, n, pv.xyz, l, to, 1.0, w - ${Joint.reach.toFixed(1)});
  }
}
`;

const VERT_BODY = /* glsl */ `
int rSlot = int(position.x + 0.5); // position은 좌표가 아니라 (칸, 그 몸의 몇째 정점)이다
vec4 rTint = texelFetch(uBot, ivec2(6, rSlot), 0);
int rVert = int(position.y + 0.5) + int(rTint.a + 0.5);
ivec2 rAt = ivec2((rVert % ${TPL_ROW}) * 3, rVert / ${TPL_ROW});
vec4 rT0 = texelFetch(uTpl, rAt, 0);
vec4 rT1 = texelFetch(uTpl, rAt + ivec2(1, 0), 0);
vec4 rT2 = texelFetch(uTpl, rAt + ivec2(2, 0), 0);
vec4 iA = texelFetch(uBot, ivec2(0, rSlot), 0);
vec4 iB = texelFetch(uBot, ivec2(1, rSlot), 0);
vec4 iT = texelFetch(uBot, ivec2(2, rSlot), 0);
vec4 iX = texelFetch(uBot, ivec2(3, rSlot), 0);
vec4 iK = texelFetch(uBot, ivec2(4, rSlot), 0);
vec4 rShell = texelFetch(uBot, ivec2(5, rSlot), 0);
vec3 iShell = rShell.rgb;
vec3 iAccent = rTint.rgb;
float aPart = rT0.w;
vSkin = rT0;
vec3 rP; vec2 rF2; float rMove; float rTravel; float rShow;
robotFrame(iA, iB, iT, iX, iK.xy, rP, rF2, rMove, rTravel, rShow);
float rEdge = uEdge[int(rShell.a)];
float rThin = fract(rShell.a) * 1000.0; // 이 로봇을 솎아 내는 거리
if (rThin < 998.0) rEdge = min(rEdge, rThin);
rShow *= 1.0 - smoothstep(rEdge * 0.85, rEdge, distance(rP.xz, uFocus)); // 고르는 경계에서 갑자기 나타나지 않게
if (iK.x == ${BigKind.cargoDrone.toFixed(1)}) rShow *= 1.0 - smoothstep(${DRONE_FADE.toFixed(1)}, ${DRONE_BODY.toFixed(1)}, distance(cameraPosition, rP));
vec3 rF = vec3(rF2.x, 0.0, rF2.y);
vec3 rR = vec3(rF2.y, 0.0, -rF2.x);
float high = smoothstep(${FAR_VIEW_Y.toFixed(1)}, ${(FAR_VIEW_Y * 1.5).toFixed(1)}, cameraPosition.y);
float rGrow = rShell.a >= 2.0 ? mix(1.0, iK.w, high) : iK.w; // 마당과 거리 로봇은 높은 화면에서만 커지므로 높이에 따라 서서히
float grow = iK.z * clamp(distance(cameraPosition, rP) / ${GROW_FROM.toFixed(1)}, 1.0, rGrow) * rShow;
vec3 local = rT0.xyz;
vec3 lNormal = rT1.xyz;
if (rT2.w > -0.5) robotJoint(local, lNormal, rT2, rT1.w, rTravel / iK.z, rMove, iT.w);
float lit = uGain * uPower * mix(0.4, 1.0, uNight); // 낮에는 도장 색으로 읽히게
float pulse = 0.85 + 0.15 * sin(uTime * 2.0 + iT.w * 40.0);
vCol = iShell * 0.72; // 흰 도장이 정오 햇빛에 번지지 않게
vGlow = iShell * 0.07 * uNight * uPower; // 밤에 흰 몸체가 사람 실루엣과 갈리게
if (aPart > ${Part.dark}.5 - 1.0 && aPart < ${Part.dark}.5) { vCol = iShell * 0.12 + 0.012; vGlow = vec3(0.0); }
if (aPart > ${Part.accent}.5 - 1.0 && aPart < ${Part.accent}.5) { vCol = iAccent * 0.3; vGlow = iAccent * 1.6 * pulse * lit; }
if (aPart > ${Part.beacon}.5 - 1.0 && aPart < ${Part.beacon}.5) {
  float blink = step(0.5, fract(uTime * 1.1 + iT.w));
  vCol = iShell * 0.16;
  vGlow = (iK.x == 2.0 ? mix(uBeaconA, uBeaconB, blink) : uBeaconC * (0.4 + 0.6 * blink)) * 1.5 * lit;
}
if (aPart > ${Part.screen}.5 - 1.0 && aPart < ${Part.screen}.5) { vCol = iAccent * 0.3; vGlow = iAccent * 2.2 * lit; }
if (aPart > ${Part.ring}.5 - 1.0 && aPart < ${Part.ring}.5) {
  vCol = iAccent * 0.3;
  vGlow = iAccent * (0.5 + 0.4 * sin(uTime * 1.3 + iT.w * 9.0)) * lit;
}
if (aPart > ${Part.metal}.5 - 1.0 && aPart < ${Part.metal}.5) { vCol = iShell * 0.42 + 0.03; vGlow *= 0.4; }
if (aPart > ${Part.trim}.5 - 1.0 && aPart < ${Part.trim}.5) { vCol = mix(iShell, iAccent, 0.75) * 0.55; vGlow = vCol * 0.09 * uNight * uPower; }
if (aPart > ${Part.lamp}.5 - 1.0) { vCol = uLamp * 0.6; vGlow = uLamp * mix(0.25, 1.5, uNight) * uPower; }
float flow = smoothstep(0.55, 0.95, fract(uTime * 0.45 - dot(rP.xz, vec2(0.011, 0.007)))); // 높은 화면에서는 작업등이 거리를 따라 흐른다
if (aPart > ${Part.dark}.5) vGlow *= mix(1.0, 0.5 + 2.6 * flow, high);
vec3 objectNormal = rR * lNormal.x + vec3(0.0, lNormal.y, 0.0) + rF * lNormal.z;
vBotN = normalMatrix * objectNormal;
vShow = iA.w < 0.5 ? trackShow(iA.xyz, iB.xyz, iT.x, iT.y, iX.x, iX.z, iT.z, iB.w, uTime) : 1.0;
`;

// 도장은 매끈하고 유리는 더 매끈하다. 이음매와 화면의 주사선은 가까이서만 보인다
const SKIN_FRAG = /* glsl */ `
int rPart = int(vSkin.w + 0.5);
float rClose = 1.0 - smoothstep(5.0, 14.0, length(vViewPosition));
float roughnessFactor = mix(0.62, rPart == ${Part.dark} ? 0.4 : 0.5, rClose);
float rLines = rPart == ${Part.screen} ? 1.0 - 0.35 * rClose * step(0.5, fract(vSkin.y * 55.0)) : 1.0;
if (rPart == ${Part.shell} || rPart == ${Part.trim}) {
  float seam = abs(fract(vSkin.y * 2.7 + 0.35) - 0.5) / max(fwidth(vSkin.y * 2.7), 1e-4);
  diffuseColor.rgb *= 1.0 - 0.45 * rClose * (1.0 - smoothstep(0.6, 1.8, seam));
}
`;

// 멀수록 솎을 때 이 로봇이 사라지는 거리. 400 m에서 셋에 하나가 남는다
function thinEdge(seed: number): number {
  return THIN_FROM + 580 * (1 - seed) * (1 - seed);
}

type RobotSets = Record<'street' | 'yard' | 'big' | 'sky', readonly Robot[]>;

export interface Robots {
  mesh: THREE.Mesh;
  load(life: RobotSets): void; // 배치를 통째로 바꾼다
  update(camera: THREE.Camera, env: Env, floor?: number): boolean; // 이번 프레임에 다시 골랐는지. floor는 카메라 밑 땅의 높이(m)
  dispose(): void;
}

const dir = new THREE.Vector3();
// 화면 가운데가 닿는 지면. 수평선을 보면 LOOK_MAX 앞
export function lookPoint(camera: THREE.Camera, out: THREE.Vector3, floor = 0): THREE.Vector3 {
  camera.getWorldDirection(dir);
  const flat = Math.hypot(dir.x, dir.z);
  const down = Math.max(-dir.y, 1e-3);
  const reach = Math.min(((camera.position.y - floor) / down) * flat, LOOK_MAX);
  const k = flat > 1e-6 ? reach / flat : 0;
  return out.set(camera.position.x + dir.x * k, 0, camera.position.z + dir.z * k);
}

const FREE: CrossingWindow = { period: 0, open: [0, 0] }; // 도로가 아닌 왕복(road < 0)

// 모든 로봇을 드로콜 하나로 그린다. 정점은 칸과 몸 정점 번호만 들고, 몸과 로봇 상태는 텍스처에서 읽는다.
// 종류마다 필요한 정점만 넣으므로 종류를 늘려도 삼각형이 접혀 낭비되지 않는다
export function buildRobots(
  shared: NeonUniforms,
  life: RobotSets,
  windowAt: (roadId: number, s: number) => CrossingWindow,
  tpl: Templates,
  uRoute: THREE.IUniform<THREE.DataTexture>,
): Robots {
  const kinds = ({ big, sky, yard, street }: RobotSets) => [
    { robots: big, low: BIG_PICK, high: FAR_BIG },
    { robots: sky, low: SKY_PICK, high: SKY_PICK },
    { robots: yard, low: YARD_PICK, high: FAR_PICK },
    { robots: street, low: STREET_PICK, high: FAR_STREET },
  ];
  const arrange = (from: RobotSets) =>
    kinds(from).map(({ robots, low, high }) => ({
      low,
      high,
      robots,
      index: new WalkerIndex(robots),
      plans: new Map<Robot, CrossPlan>(),
    }));
  let sets = arrange(life);

  // 신호 창을 찾는 일이 무거워 화면에 처음 고를 때 구한다
  const planOf = (plans: Map<Robot, CrossPlan>, r: Robot): CrossPlan | undefined => {
    if (r.mode !== RobotMode.cross) return undefined;
    let p = plans.get(r);
    if (!p) {
      const win = r.road < 0 ? FREE : windowAt(r.road, r.s);
      p = crossingPlan({ kind: WAIT, a: r.a, b: r.b, speed: r.speed }, win, r.seed);
      plans.set(r, p);
    }
    return p;
  };

  const tplTex = new THREE.DataTexture(
    tpl.data,
    TPL_ROW * 3,
    tpl.rows,
    THREE.RGBAFormat,
    THREE.FloatType,
  );
  tplTex.needsUpdate = true;
  const bots = new Float32Array(SLOTS * BOT_TEXELS * 4);
  const edge = new THREE.Vector4();
  const at = new THREE.Vector2();
  const botTex = new THREE.DataTexture(bots, BOT_TEXELS, SLOTS, THREE.RGBAFormat, THREE.FloatType);
  botTex.needsUpdate = true;

  const geo = new THREE.BufferGeometry();
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity); // position이 좌표가 아니라 three가 계산하면 NaN이다
  let verts = new Uint16Array(0);
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.62, metalness: 0.1 });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uTime: shared.uTime,
      uGain: shared.uGain,
      uPower: shared.uPower,
      uNight: shared.uNight,
      uBeaconA: { value: new THREE.Color(NEON.neonRed.hex) },
      uBeaconB: { value: new THREE.Color(NEON.neonCyan.hex) },
      uBeaconC: { value: new THREE.Color(NEON.neonAmber.hex) },
      uLamp: { value: new THREE.Color(MATERIAL.streetLightCore) },
      uEdge: { value: edge },
      uFocus: { value: at },
      uTpl: { value: tplTex },
      uBot: { value: botTex },
      uRoute,
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_PARS}`)
      .replace('#include <beginnormal_vertex>', VERT_BODY)
      .replace(
        '#include <begin_vertex>',
        'vec3 transformed = rP + (rR * local.x + vec3(0.0, local.y, 0.0) + rF * local.z) * grow;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\nvarying vec3 vCol;\nvarying vec3 vGlow;\nvarying vec4 vSkin;\nvarying vec3 vBotN;\nvarying float vShow;\nuniform float uNight;\nuniform float uPower;`,
      )
      .replace(
        '#include <color_fragment>',
        `diffuseColor.rgb = vCol;\nfloat vFade = vShow * smoothstep(0.7, 1.9, length(vViewPosition));\n${NEAR_FADE_GLSL}`,
      )
      .replace('#include <roughnessmap_fragment>', SKIN_FRAG)
      .replace(
        '#include <normal_fragment_begin>', // normal 속성이 없으면 three가 면 법선을 써서 둥근 몸이 각져 보인다
        'float faceDirection = gl_FrontFacing ? 1.0 : -1.0;\nvec3 normal = normalize(vBotN) * faceDirection;\nvec3 nonPerturbedNormal = normal;',
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
float rim = 1.0 - clamp(abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0);
totalEmissiveRadiance += vGlow * rLines + (vCol * 0.35 + vec3(0.02, 0.05, 0.06)) * pow(max(rim, 0.0), 3.0) * uNight * uPower;`,
      );
  };
  mat.customProgramCacheKey = () => 'neon-robot';

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'neon-robots';
  mesh.frustumCulled = false;
  mesh.visible = false;

  const color = new THREE.Color();
  const focus = new THREE.Vector3();
  const goal = [0, 0, 0, 0];
  let key = '';

  const select = (eye: THREE.Vector3, high: boolean, low: boolean, cell: number): void => {
    const level = Math.hypot(dir.x, dir.z) > 0.5; // 거의 내려다볼 때는 앞뒤가 없다
    const slots: { r: Robot; range: readonly [number, number] }[] = [];
    for (const [set, { robots, index, plans, ...picks }] of sets.entries()) {
      const pick = high ? picks.high : picks.low;
      const full = low ? pick.low : pick.max; // 제 모양으로 그리는 수
      let left = full + Math.floor((pick.dots ?? 0) / (low ? 4 : 1));
      const bodies = left - full;
      const [ox, oz] = [focus.x - eye.x, focus.z - eye.z];
      const skip = (id: number, dx: number, dz: number, gone: number, reach: number): boolean => {
        if (pick.thin && gone - reach > thinEdge(robots[id]?.seed ?? 0) + cell) return true;
        if (!level) return false;
        const [ex, ez] = [dx + ox, dz + oz];
        const d = Math.hypot(ex, ez);
        return d - reach > Math.max(BESIDE, cell) && ex * dir.x + ez * dir.z < BEHIND * d - reach;
      };
      const ids = index.near(focus.x, focus.z, pick.radius, left, skip);
      const last = ids.length < left ? pick.radius : index.gapOf(ids[ids.length - 1]);
      goal[set] = Math.max(last - cell / 2, 0); // 다시 고르기 전에 다가올 수 있는 거리를 뺀다
      for (const id of ids) {
        const r = robots[id];
        if (left === 0 || slots.length >= SLOTS) break;
        if (!r) continue;
        const ex = (r.a[0] + r.b[0]) / 2 - eye.x;
        const ez = (r.a[2] + r.b[2]) / 2 - eye.z;
        const d = Math.hypot(ex, ez);
        const reach = Math.hypot(r.b[0] - r.a[0], r.b[2] - r.a[2]) / 2;
        if (r.kind === BigKind.cargoDrone && d - reach > DRONE_BODY + cell) continue;
        const gap = Math.hypot(Math.max(d - reach, 0), eye.y - r.a[1]);
        const lod =
          left <= bodies || gap > (pick.dotAt ?? Infinity)
            ? tpl.dot
            : !high && gap < (pick.near ?? NEAR_LOD)
              ? tpl.near
              : tpl.far;
        const range = lod.get(r.kind);
        if (!range) continue;
        left--;
        const p = planOf(plans, r);
        const o = slots.length * BOT_TEXELS * 4;
        bots.set(r.a, o);
        bots[o + 3] = r.mode;
        bots.set(r.b, o + 4);
        bots[o + 7] = r.speed;
        bots[o + 8] = r.side;
        bots[o + 9] = r.shift;
        bots[o + 10] = r.phase;
        bots[o + 11] = r.seed;
        bots[o + 12] = p?.period ?? r.door ?? 0; // 트랙은 문까지의 깊이
        bots[o + 13] = p?.t0 ?? 0;
        bots[o + 14] = p?.start ?? r.bow ?? 0; // 트랙은 휨
        bots[o + 15] = p?.speed ?? 0;
        bots[o + 16] = r.kind;
        bots[o + 17] = r.yaw;
        bots[o + 18] = r.size ?? 1;
        bots[o + 19] = r.kind === BigKind.cargoDrone ? DRONE_GROW : (pick.grow ?? 1);
        color.setHex(r.shell).toArray(bots, o + 20);
        bots[o + 23] = set + (pick.thin ? thinEdge(r.seed) : 999) / 1000;
        color.setHex(r.accent).toArray(bots, o + 24);
        bots[o + 27] = range[0];
        slots.push({ r, range });
      }
    }
    const n = slots.reduce((m, s) => m + s.range[1], 0);
    if (n * 2 > verts.length) {
      verts = new Uint16Array(Math.ceil(n * 1.3) * 2);
      const attr = new THREE.BufferAttribute(verts, 2);
      attr.setUsage(THREE.DynamicDrawUsage);
      geo.dispose(); // 옛 버퍼를 놓는다
      geo.setAttribute('position', attr);
    }
    let k = 0;
    const pairs = new Uint32Array(verts.buffer); // (칸, 정점)을 한 번에 쓴다
    for (const [slot, { range }] of slots.entries())
      for (let i = 0; i < range[1]; i++) pairs[k++] = slot | (i << 16);
    geo.setDrawRange(0, n);
    const attr = geo.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (attr) {
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, n * 2);
      attr.needsUpdate = true;
    }
    botTex.needsUpdate = true;
    mesh.visible = n > 0;
  };

  return {
    mesh,
    load(next) {
      sets = arrange(next);
      key = '';
    },
    update(camera, env, floor = 0) {
      const eye = camera.position;
      const up = eye.y - floor;
      if (up >= MAX_CAM_Y) {
        mesh.visible = false;
        key = '';
        return false;
      }
      const high = up >= FAR_VIEW_Y;
      if (high) lookPoint(camera, focus, floor);
      else focus.copy(eye);
      camera.getWorldDirection(dir);
      const heading = Math.round(Math.atan2(dir.x, dir.z) / TURN);
      const low = env.quality === 'low';
      const cell = up > LOFT ? CELL * 3 : CELL;
      const now = `${high}${low}${heading}:${cell}:${Math.floor(focus.x / cell)},${Math.floor(focus.z / cell)}`;
      const jump = key.slice(0, 4) !== now.slice(0, 4); // 높은 화면과 낮은 화면을 오갈 때
      const fresh = now !== key;
      if (fresh) {
        key = now;
        select(eye, high, low, cell);
      }
      at.set(focus.x, focus.z);
      goal.forEach((g, i) =>
        edge.setComponent(i, jump ? g : THREE.MathUtils.lerp(edge.getComponent(i), g, 0.12)),
      );
      return fresh;
    },
    dispose() {
      geo.dispose();
      mat.dispose();
      tplTex.dispose();
      botTex.dispose();
    },
  };
}
