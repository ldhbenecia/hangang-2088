import * as THREE from 'three';
import { ADDITIVE_TAIL, COMMON_PARS, PATH_PARS, neonMaterial, type NeonUniforms } from './glsl';
import { NEON } from '../core/palette';
import { PAINT_BELOW, PAINT_PAD_X, PAINT_RISE } from './wallSigns';
import { LOD_BAND } from './vehicleLod';

// 후광 지름 상한(화면 짧은 변 비율): 가까이 ≤ HALO_NEAR_M, 멀리 ≥ HALO_FAR_M
const HALO_SCREEN_NEAR = 0.1;
const HALO_SCREEN_FAR = 0.006;
const HALO_NEAR_M = 250;
const HALO_FAR_M = 900;
// 먼 후광의 밝기 비율과 창문 색 쪽 혼합
const HALO_FAR_GAIN = 0.45;
const HALO_FAR_WARM = 0.4;

const warm = new THREE.Color(NEON.windowWarm.hex);
const HALO_DEFS = /* glsl */ `
  #define HALO_SCREEN_NEAR ${HALO_SCREEN_NEAR.toFixed(4)}
  #define HALO_SCREEN_FAR ${HALO_SCREEN_FAR.toFixed(4)}
  #define HALO_NEAR_M ${HALO_NEAR_M.toFixed(1)}
  #define HALO_FAR_M ${HALO_FAR_M.toFixed(1)}
  #define HALO_FAR_GAIN ${HALO_FAR_GAIN.toFixed(3)}
  #define HALO_FAR_WARM ${HALO_FAR_WARM.toFixed(3)}
  #define HALO_WARM vec3(${warm.r.toFixed(3)}, ${warm.g.toFixed(3)}, ${warm.b.toFixed(3)})
`;

// 여러 효과가 프로그램 하나를 공유(uMode 분기): 재질마다 uniform만 다르고 define, side는 같아야 함
export const GlowMode = {
  halo: 0,
  holo: 1,
  decal: 2,
  vehicle: 3,
  fountain: 4,
  paint: 5,
  drone: 6,
  lane: 7,
  sky: 8,
  signal: 9,
} as const;
export type GlowMode = (typeof GlowMode)[keyof typeof GlowMode];
export const COLUMN_TEXT_W = 0.72; // 기둥 지름 중 글자가 차지하는 비율
const DRONE_CYCLE = 48; // s, 한강 → 서울 2088 → 원 → 흩어짐 → 한강

const PAINT_DEFS = /* glsl */ `
  #define PAINT_PAD_X ${PAINT_PAD_X.toFixed(3)}
  #define PAINT_RISE ${PAINT_RISE.toFixed(3)}
  #define PAINT_BELOW ${PAINT_BELOW.toFixed(3)}
`;

// 숨은 차의 불빛과 낮의 전조등 바닥 빛은 카메라 뒤로 보내 픽셀을 칠하지 않는다
const VERTEX = /* glsl */ `
  ${COMMON_PARS}
  ${PAINT_DEFS}
  ${HALO_DEFS}
  #define HALO_GROW_MAX_M 28.0
  #define DRONE_CYCLE ${DRONE_CYCLE.toFixed(1)}
  #define VEH_LOD_BAND ${LOD_BAND.toFixed(1)}
  ${PATH_PARS}
  uniform float uMode;
  uniform vec3 uHead; uniform vec3 uTail; uniform vec3 uGlowA; uniform vec3 uGlowB;
  attribute vec4 iPos; attribute vec4 iColor; attribute vec4 iRect; attribute vec4 iParam;
  attribute vec2 iSize; attribute vec2 aCorner; attribute float aKind;
  attribute vec3 iDim; attribute vec3 aAbs; uniform float uVehNear;
  varying vec2 vUv; varying vec3 vCol; varying float vAlpha; varying vec4 vRect; varying vec4 vParam;
  varying float vWorldY; varying float vPower; varying float vFace; varying float vFade;
  varying vec2 vWorld; varying float vPool; varying float vKind;
  #include <fog_pars_vertex>
  #if defined(USE_FOG) && defined(FOG_EXP2)
    uniform float fogDensity;
  #endif
  void main() {
    vec4 mvPosition;
    if (uMode < 0.5) {
      mvPosition = viewMatrix * vec4(iPos.xyz, 1.0);
      float dist = -mvPosition.z;
      // 반지름 상한 max(1.5x, 28 m): 멀리서 큰 후광이 덩어리로 번지지 않게
      float r = min(iPos.w * (1.0 + dist / 400.0), max(iPos.w * 1.5, HALO_GROW_MAX_M));
      // 화면 크기 상한(짧은 변 기준), 멀수록 작게
      float far = smoothstep(HALO_NEAR_M, HALO_FAR_M, dist);
      float capFrac = mix(HALO_SCREEN_NEAR, HALO_SCREEN_FAR, far);
      float pMax = max(projectionMatrix[0][0], projectionMatrix[1][1]);
      r = min(r, capFrac * max(dist, 1.0) / pMax);
      mvPosition.xyz *= max(0.2, 1.0 - min(r * 0.6, dist * 0.3) / max(dist, 1.0)); // 뒤 벽에 묻히지 않게
      mvPosition.xy += position.xy * r;
      float fogE = 0.0;
      #ifdef USE_FOG
        #ifdef FOG_EXP2
          float fd = fogDensity * 0.55 * dist;
          fogE = 1.0 - exp(-fd * fd);
        #endif
      #endif
      vAlpha = (0.02 + fogE * 0.35 * (1.0 - far)) * mix(1.0, HALO_FAR_GAIN, far)
        * powerOn(iColor.w, 3.0) * uGain;
      float lum = max(iColor.r, max(iColor.g, iColor.b));
      vCol = mix(iColor.rgb, HALO_WARM * lum, far * HALO_FAR_WARM);
      vUv = position.xy;
    } else if (uMode < 1.5) {
      float ang = uTime * iParam.x + iParam.z * 6.28;
      float c = cos(ang); float s = sin(ang);
      vec3 p = position * iPos.w;
      if (iSize.x > 0.0) p.x *= iSize.x; // 가로세로 비율. iSize.y = 1이면 벽에 비친 간판 빛(주사선 없이 iColor 색)
      vCol = iColor.rgb; vFade = iSize.y;
      float period = mix(3.0, 7.0, iParam.z);
      float jt = mod(uTime + iParam.z * 20.0, period);
      float jitter = (jt < 0.12 && uMotion > 0.5 && iSize.y < 0.5) ? (nHash(floor(uTime * 20.0) + iParam.z) - 0.5) * 0.04 : 0.0;
      vec3 world = iPos.xyz + vec3(c * p.x + s * p.z, p.y + jitter * iPos.w, -s * p.x + c * p.z);
      mvPosition = modelViewMatrix * vec4(world, 1.0);
      vUv = uv; vRect = iRect; vParam = iParam; vWorldY = world.y;
      vPower = powerOn(iParam.w, iParam.z * 30.0);
      // 십자의 거울 사본이 겹치지 않게 비스듬한 면은 흐림
      vec3 n0 = abs(position.x) < 1e-3 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 0.0, 1.0);
      vec3 n = vec3(c * n0.x + s * n0.z, 0.0, -s * n0.x + c * n0.z);
      float facing = dot(safeNormalize(-mvPosition.xyz, vec3(0.0, 0.0, 1.0)), mat3(modelViewMatrix) * n);
      vFace = iSize.y > 0.5 ? 1.0 : smoothstep(0.35, 0.85, abs(facing)) * sign(facing);
    } else if (uMode > 8.5) {
      // iPos = 신호등 자리와 반지름, iColor.xz = 바라보는 쪽, iParam = (초록이 켜지는 때, 초록 길이, 노랑 길이, 주기)
      float t = mod(uTime - iParam.x, iParam.w);
      vec3 col = t < iParam.y ? uGlowA : (t < iParam.y + iParam.z ? uGlowB : uHead);
      mvPosition = viewMatrix * vec4(iPos.xyz, 1.0);
      float vd = max(-mvPosition.z, 1.0);
      float size = max(iPos.w, vd * 0.0018); // 멀어도 1~2 px, 대신 어둡게
      mvPosition.xy += position.xy * size;
      vec2 toCam = safeNormalize(vec3(cameraPosition.x - iPos.x, 0.0, cameraPosition.z - iPos.z), vec3(0.0, 0.0, 1.0)).xz;
      float facing = smoothstep(-0.2, 0.5, dot(toCam, iColor.xz)); // 뒤에서는 보이지 않는다
      vCol = col * facing * (iPos.w / size) * (1.0 - smoothstep(500.0, 900.0, vd)) * mix(0.6, 1.0, uNight) * uPower;
      vUv = position.xy;
    } else if (uMode > 7.5) {
      // iPos = 축 바닥과 반지름, iParam = (높이, 띠 여부, 시드, 오르는 거리), iColor.w = 회전 rad/s
      float t = uTime * uMotion;
      float ang = t * iColor.w + iParam.z * 6.28;
      float c = cos(ang); float s = sin(ang);
      float phase = fract(t / 90.0 + iParam.z);
      float lift = iParam.y > 0.5 ? phase * iParam.w : sin(t * 0.25 + iParam.z * 9.0) * 3.0;
      vec3 p = vec3(position.x * iPos.w, position.y * iParam.x + lift, position.z * iPos.w);
      vec3 world = iPos.xyz + vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
      mvPosition = viewMatrix * vec4(world, 1.0);
      vUv = uv; vRect = iRect; vParam = iParam; vWorldY = world.y; vCol = iColor.rgb;
      vWorld = world.xz; vAlpha = iPos.x; vPool = iPos.z; vKind = iPos.w; // 축 xz와 반지름
      vFade = iParam.y > 0.5 ? smoothstep(0.0, 0.12, phase) * (1.0 - smoothstep(0.8, 1.0, phase)) : 1.0;
    } else if (uMode > 6.5) {
      mvPosition = viewMatrix * vec4(position, 1.0); // 월드 좌표 그대로인 비인스턴스 띠
      vUv = uv;
      float camD = length(cameraPosition - position);
      vFade = smoothstep(120.0, 420.0, camD) * (1.0 - smoothstep(500.0, 1400.0, camD)); // 가까우면 뿌옇게 넓어지고 전경에서는 선이 됨
    } else if (uMode > 5.5) {
      // iPos.xyz, iColor.xyz, iRect.xyz = 대형 세 개의 자리, iParam.xyz = 흩어진 자리, iPos.w = 시드
      float seed = iPos.w;
      float t = mod(uTime * step(0.5, uMotion) - seed * 0.6, DRONE_CYCLE); // 움직임 줄이기면 첫 대형에 멈춤
      vec3 P;
      if (t < 12.0) P = iPos.xyz;
      else if (t < 16.0) P = mix(iPos.xyz, iColor.xyz, smoothstep(12.0, 16.0, t));
      else if (t < 28.0) P = iColor.xyz;
      else if (t < 32.0) P = mix(iColor.xyz, iRect.xyz, smoothstep(28.0, 32.0, t));
      else if (t < 40.0) P = iRect.xyz;
      else if (t < 44.0) P = mix(iRect.xyz, iParam.xyz, smoothstep(40.0, 44.0, t));
      else P = mix(iParam.xyz, iPos.xyz, smoothstep(44.0, 48.0, t));
      P += vec3(sin(uTime * 1.3 + seed * 40.0), sin(uTime * 1.7 + seed * 23.0), cos(uTime * 1.1 + seed * 31.0)) * 0.5 * uMotion;
      mvPosition = viewMatrix * vec4(P, 1.0);
      float vd = max(-mvPosition.z, 1.0);
      float size = max(0.7, vd * 0.0016); // 멀어도 1~2 px은 남게, 대신 어둡게
      mvPosition.xy += position.xy * size;
      vec3 col = mix(uGlowA, uGlowB, step(0.8, fract(seed * 7.13)));
      float blink = 0.75 + 0.25 * sin(uTime * 3.0 + seed * 50.0);
      vCol = col * 1.6 * blink * (0.7 / size) * smoothstep(0.45, 0.85, uNight) * uPower;
      vUv = position.xy;
    } else if (uMode > 4.5) {
      // iPos = 벽 위 아래쪽 중심, iParam.xy = 벽 법선, iSize = 글씨 폭과 높이. 쿼드는 조명까지 늘어남
      vec3 n = vec3(iParam.x, 0.0, iParam.y);
      vec3 t = vec3(iParam.y, 0.0, -iParam.x);
      vec3 world = iPos.xyz + t * (position.x * iSize.x * PAINT_PAD_X)
        + vec3(0.0, (position.y * PAINT_RISE - PAINT_BELOW) * iSize.y, 0.0) + n * 0.06;
      mvPosition = viewMatrix * vec4(world, 1.0);
      vUv = vec2(position.x + 0.5, position.y);
      vRect = iRect;
      vParam = iParam;
    } else if (uMode > 3.5) {
      // iParam.xy 방향 iPos.w 길이, iParam.z 쪽으로 iSize.x 나가고 iSize.y 떨어지는 포물선
      vec2 along = iParam.xy;
      vec2 outw = vec2(-along.y, along.x) * iParam.z;
      float sArc = position.y;
      float wave = 0.72 + 0.28 * sin(uTime * 0.6 + iParam.w * 18.0);
      float v0 = 4.0 * wave;
      float yArc = iPos.y + v0 * sArc - (v0 + iSize.y) * sArc * sArc;
      float u = position.x + (position.x - 0.5) * 0.6 * sArc;
      vec2 xz = iPos.xz + along * (u * iPos.w) + outw * (iSize.x * wave * sArc);
      mvPosition = viewMatrix * vec4(xz.x, yArc, xz.y, 1.0);
      vUv = position.xy;
      vParam = iParam;
      vFade = 1.0 - smoothstep(1800.0, 2400.0, length(cameraPosition.xz - xz));
      vec2 toCam = cameraPosition.xz - iPos.xz; // 반대편 물줄기는 틈으로 비치므로 흐리게
      vFade *= mix(0.2, 1.0, step(0.0, dot(outw, toCam)));
    } else if (uMode > 2.5) {
      float kind = aKind;
      vec3 P; vec3 F; vec3 R; float fade;
      vehicleFrame(P, F, R, fade);
      vec3 lp = position * iDim + aAbs; // 차 불빛은 단위 차 기준
      float camP = distance(cameraPosition, P);
      if (uVehNear != 0.0) {
        float farT = smoothstep(abs(uVehNear) - VEH_LOD_BAND, abs(uVehNear) + VEH_LOD_BAND, camP);
        fade *= uVehNear > 0.0 ? 1.0 - farT : farT; // 차체 디더 띠와 같은 폭으로 밝기를 넘긴다
      }
      vec3 world = P + F * lp.x + vec3(0.0, lp.y, 0.0) + R * lp.z;
      mvPosition = viewMatrix * vec4(world, 1.0);
      float facing = dot(safeNormalize(cameraPosition - world, vec3(0.0, 1.0, 0.0)), F);
      vec3 col;
      if (kind < 0.5 || (kind > 4.5 && kind < 5.5)) {
        col = uHead * (0.25 + 0.75 * smoothstep(-0.2, 0.6, facing));
      } else if (kind < 1.5 || kind > 5.5) {
        col = uTail * (0.3 + 0.7 * smoothstep(-0.2, 0.6, -facing)) * (1.0 + 0.7 * vehBrake);
      } else if (kind < 2.5) {
        col = uHead * 0.035 * uNight;
      } else {
        col = mix(uGlowA, uGlowB, step(0.5, fract(iExtra.y * 0.618)));
      }
      if (kind < 1.5 && vehBlink * lp.z > 0.1) col = uGlowB * 1.8;
      float vd = -mvPosition.z;
      float pxM = max(vd, 1.0) / max(projectionMatrix[0][0], projectionMatrix[1][1]); // 화면 높이 1당 m
      if (kind > 4.5) {
        vec3 along = (viewMatrix * vec4(R, 0.0)).xyz;
        vec2 dir = length(along.xy) > 1e-4 ? normalize(along.xy) : vec2(1.0, 0.0);
        mvPosition.xy += vec2(-dir.y, dir.x) * aCorner.y * max(0.06, 0.0016 * pxM); // 얇은 선, 멀어도 1~2 px
        col *= 0.55;
      } else if (kind < 1.5 || (kind > 2.5 && kind < 3.5)) {
        float size = kind > 2.5 ? 1.1 : (kind < 0.5 ? 0.24 : 0.2) * (uVehNear < 0.0 ? 1.35 : 1.0); // 먼 단계는 #279 이전 크기
        float k = clamp(vd / 90.0, 1.0, 7.0);
        float vFar = smoothstep(HALO_NEAR_M, HALO_FAR_M, vd); // 후광과 같은 화면 크기 상한
        float vCap = mix(HALO_SCREEN_NEAR, HALO_SCREEN_FAR, vFar) * pxM;
        mvPosition.xy += aCorner * min(size * k, vCap);
        col /= k;
      }
      col *= fade;
      if (fade <= 0.0 || (kind > 1.5 && kind < 2.5 && uNight < 0.004)) mvPosition = vec4(0.0, 0.0, 1.0, 1.0);
      vCol = col * mix(0.35, 1.0, uNight);
      vUv = aCorner;
      vKind = aKind;
    } else {
      vec2 toCam = cameraPosition.xz - iPos.xz;
      float dist = length(toCam);
      vPool = iSize.y < 0.0 ? 1.0 : 0.0;
      vec2 xz;
      if (vPool > 0.5) {
        vUv = vec2(position.x, position.y - 0.5) * 2.0;
        xz = iPos.xz + vUv * iSize.x;
        vFade = 1.0 - smoothstep(200.0, 250.0, dist);
      } else {
        vec2 dir = dist > 1e-3 ? toCam / dist : vec2(0.0, 1.0);
        vec2 side = vec2(-dir.y, dir.x);
        float len = min(iSize.y, dist * 0.8);
        xz = iPos.xz + side * position.x * iSize.x + dir * position.y * len;
        vUv = vec2(position.x, position.y);
        vFade = 1.0 - smoothstep(300.0, 400.0, dist);
      }
      mvPosition = viewMatrix * vec4(xz.x, iPos.y, xz.y, 1.0);
      vCol = iColor.rgb;
      vWorld = xz;
    }
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const FRAGMENT = /* glsl */ `
  ${COMMON_PARS}
  ${PAINT_DEFS}
  #define COLUMN_TEXT_W ${COLUMN_TEXT_W.toFixed(2)}
  uniform float uMode; uniform sampler2D uAtlas; uniform vec3 uTint;
  uniform vec3 uHead; uniform vec3 uTail; uniform vec3 uGlowA; uniform vec3 uGlowB;
  varying vec2 vUv; varying vec3 vCol; varying float vAlpha; varying vec4 vRect; varying vec4 vParam;
  varying float vWorldY; varying float vPower; varying float vFace; varying float vFade;
  varying vec2 vWorld; varying float vPool; varying float vKind;
  #include <fog_pars_fragment>
  float vnoise(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(nHash2(i), nHash2(i + vec2(1, 0)), f.x), mix(nHash2(i + vec2(0, 1)), nHash2(i + vec2(1, 1)), f.x), f.y);
  }
  void main() {
    if (uMode < 0.5) {
      float d = dot(vUv, vUv);
      float a = exp(-d * 4.0) * (1.0 - smoothstep(0.7, 1.0, d));
      gl_FragColor = vec4(vCol * a * vAlpha, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      return;
    }
    if (uMode < 1.5) {
      vec2 fuv = vec2(vFace < 0.0 ? 1.0 - vUv.x : vUv.x, vUv.y);
      vec3 tex = texture2D(uAtlas, vRect.xy + clamp(fuv, 0.01, 0.99) * vRect.zw).rgb;
      float lum = max(tex.r, max(tex.g, tex.b));
      float scan = 0.55 + 0.45 * step(0.5, fract(vWorldY / 0.4));
      vec3 col = mix(tex, uTint * lum, 0.35) * 3.0;
      float a = vParam.y * scan * smoothstep(0.03, 0.25, lum) * vPower * uGain * abs(vFace);
      if (vFade > 0.5) {
        a = lum * vParam.y * vPower * uGain * uNight;
        col = vCol;
      }
      gl_FragColor = vec4(col * a, 1.0);
    } else if (uMode > 8.5) {
      float d = dot(vUv, vUv);
      gl_FragColor = vec4(vCol * (exp(-d * 5.0) + 0.6 * exp(-d * 40.0)), 1.0);
    } else if (uMode > 7.5) {
      float band = vParam.y;
      float tex; float rim = 0.0;
      if (band > 0.5) {
        tex = texture2D(uAtlas, vRect.xy + clamp(vec2(fract(vUv.x * 3.0), vUv.y), 0.004, 0.996) * vRect.zw).r;
      } else {
        // 기둥 글자는 카메라 쪽으로 투영해 어느 방향에서도 바로 읽힌다
        vec2 axis = vec2(vAlpha, vPool);
        vec2 toCam = safeNormalize(vec3(cameraPosition.x - axis.x, 0.0, cameraPosition.z - axis.y), vec3(0.0, 0.0, 1.0)).xz;
        float px = dot(vWorld - axis, vec2(toCam.y, -toCam.x)) / vKind;
        float u = px / COLUMN_TEXT_W * 0.5 + 0.5;
        float inside = step(0.0, u) * step(u, 1.0) * (gl_FrontFacing ? 1.0 : 0.0);
        tex = inside * texture2D(uAtlas, vRect.xy + clamp(vec2(u, vUv.y), 0.004, 0.996) * vRect.zw).r;
        rim = smoothstep(0.82, 1.0, abs(px)) * 0.25 + step(0.92, fract(vUv.x * 24.0)) * 0.05;
      }
      float scan = 0.55 + 0.45 * step(0.4, fract(vWorldY / 0.9 - uTime * 0.6 * uMotion));
      float edge = smoothstep(0.0, 0.1, vUv.y) * smoothstep(0.0, 0.1, 1.0 - vUv.y);
      float tear = 1.0 - 0.6 * step(0.985, nHash(floor(vWorldY / 3.0) + floor(uTime * 8.0))) * uMotion; // 가끔 가로 줄이 끊김
      float back = gl_FrontFacing ? 1.0 : 0.25;
      float day = mix(0.15, 1.0, smoothstep(0.3, 0.8, uNight)); // 정오에는 옅게
      float a = (tex * 2.6 + rim + 0.03) * scan * edge * tear * back * vFade * day * uPower * uGain;
      gl_FragColor = vec4(vCol * a, 1.0);
    } else if (uMode > 6.5) {
      if (vFade <= 0.0) discard;
      float across = exp(-vUv.x * vUv.x * 6.0);
      float s = fract(vUv.y / 80.0 - uTime * 0.35 * uMotion);
      float pulse = smoothstep(0.0, 0.12, s) * (1.0 - smoothstep(0.12, 0.5, s));
      vec3 col = mix(uGlowA, uGlowB, 0.3 + 0.3 * sin(vUv.y * 0.004));
      float a = (0.012 + 0.07 * pulse) * across * vFade * smoothstep(0.45, 0.85, uNight) * uPower;
      gl_FragColor = vec4(col * a, 1.0);
    } else if (uMode > 5.5) {
      float d = dot(vUv, vUv);
      gl_FragColor = vec4(vCol * (exp(-d * 6.0) + 0.5 * exp(-d * 30.0)), 1.0);
    } else if (uMode > 4.5) {
      float vy = vUv.y * PAINT_RISE - PAINT_BELOW;
      vec2 tuv = vec2((vUv.x - 0.5) * PAINT_PAD_X + 0.5, vy);
      float inside = step(0.0, tuv.x) * step(tuv.x, 1.0) * step(0.0, tuv.y) * step(tuv.y, 1.0);
      vec3 tex = texture2D(uAtlas, vRect.xy + clamp(tuv, 0.01, 0.99) * vRect.zw).rgb;
      float letter = inside * smoothstep(0.25, 0.6, max(tex.r, max(tex.g, tex.b)));
      float lit = 0.0;
      float heads = 0.0;
      float lampY = PAINT_RISE - PAINT_BELOW - 0.15;
      for (int i = 0; i < 3; i++) {
        float lx = 0.2 + 0.3 * float(i);
        float dy = lampY - vy;
        float spread = 0.06 + max(dy, 0.0) * 0.08;
        float dx = (vUv.x - lx) / spread;
        lit += exp(-dx * dx) * smoothstep(0.0, 0.3, dy) * clamp(1.0 - dy * 0.35, 0.0, 1.0);
        vec2 hd = vec2((vUv.x - lx) * 8.0, (vy - lampY - 0.05) * 3.0);
        heads += exp(-dot(hd, hd) * 6.0);
      }
      lit *= smoothstep(0.0, 0.15, vUv.x) * smoothstep(0.0, 0.15, 1.0 - vUv.x) // 사각형 가장자리가 보이지 않게
        * smoothstep(0.0, 0.2, vUv.y);
      float night = mix(0.25, 1.0, uNight);
      vec3 col = uTail * lit * 0.18 + uHead * letter * lit * 0.9 + uTail * heads * 2.0;
      gl_FragColor = vec4(col * night * uPower, 1.0);
    } else if (uMode > 3.5) {
      if (vFade <= 0.0) discard;
      float sArc = vUv.y;
      float cu = vUv.x * 6.0 + vParam.w * 13.0;
      float id = floor(cu);
      float halfW = mix(0.16, 0.34, nHash(id)) * (1.0 + 0.8 * sArc);
      float aa = max(fwidth(cu), 1e-4); // fwidth가 0일 수 있음
      float core = 1.0 - smoothstep(halfW * 0.35, halfW + aa, abs(fract(cu) - 0.5));
      float jet = mix(core, 0.4, smoothstep(0.25, 0.8, aa)); // 멀리서는 모아레 대신 고른 막으로
      float nearThin = mix(0.5, 1.0, smoothstep(0.004, 0.04, aa));
      float on = step(0.12, nHash(id + 11.0));
      float flow = 0.75 + 0.25 * sin(sArc * 18.0 - uTime * (4.0 + 2.0 * nHash(id + 3.0)) + id * 1.7);
      float body = (1.0 - 0.55 * sArc) * smoothstep(0.0, 0.04, sArc) * (1.0 - smoothstep(0.5, 0.88, sArc));
      float splash = smoothstep(0.6, 0.85, sArc) * (1.0 - smoothstep(0.85, 0.97, sArc));
      float mist = smoothstep(0.78, 0.95, sArc) * (1.0 - smoothstep(0.97, 1.0, sArc))
        * (0.55 + 0.45 * vnoise(vec2(vUv.x * 40.0 + vParam.w * 7.0, sArc * 6.0 - uTime * 0.4)));
      float k = fract(vParam.w + uTime * 0.03) * 3.0; // SEOUL.md 3.3: 무지개 금지
      float f = smoothstep(0.0, 0.35, fract(k));
      vec3 c0 = k < 1.0 ? uGlowA : (k < 2.0 ? uHead : uGlowB);
      vec3 c1 = k < 1.0 ? uHead : (k < 2.0 ? uGlowB : uGlowA);
      vec3 col = mix(uTail, mix(c0, c1, f), uNight);
      float night = uNight * uNight; // 낮에는 물이 빛나지 않게 옅게
      float strength = mix(0.09, 0.6, night);
      float a = strength * (jet * on * flow * body * nearThin + 0.22 * splash + 0.3 * mist) * vFade * uPower;
      gl_FragColor = vec4(col * a, 1.0);
    } else if (uMode > 2.5) {
      float a;
      if (vKind > 4.5) {
        a = (1.0 - smoothstep(0.8, 1.0, abs(vUv.x))) * exp(-vUv.y * vUv.y * 2.5);
      } else if (vKind > 1.5 && vKind < 2.5) {
        float across = vUv.y / mix(0.54, 1.0, vUv.x);
        float side = max(1.0 - across * across, 0.0);
        a = 1.5 * smoothstep(0.0, 0.1, vUv.x) * pow(max(1.0 - vUv.x, 0.0), 1.8) * side * side;
      } else {
        float d = dot(vUv, vUv);
        a = exp(-d * 5.0) + 0.6 * exp(-d * 28.0);
      }
      gl_FragColor = vec4(vCol * a, 1.0);
    } else {
      if (vFade <= 0.0) discard;
      if (vPool > 0.5) {
        float d = dot(vUv, vUv);
        float a = exp(-d * 6.0) * (1.0 - smoothstep(0.6, 1.0, d));
        float patchy = 0.72 + 0.28 * vnoise(vWorld * 2.2);
        float wetMix = mix(1.0, patchy, clamp(uWet, 0.0, 1.0));
        vec3 c = mix(vCol, vec3(dot(vCol, vec3(0.2126, 0.7152, 0.0722))), 0.35);
        gl_FragColor = vec4(c * 0.7 * a * wetMix * vFade * uNight * uPower, 1.0);
      } else {
        float across = exp(-vUv.x * vUv.x * 9.0) * (1.0 - smoothstep(0.22, 0.5, abs(vUv.x))); // 판 끝에서 0이 되어야 네모 모서리가 안 보인다
        float along = pow(max(1.0 - vUv.y, 0.0), 1.4) * smoothstep(0.0, 0.25, vUv.y);
        vec2 p = vWorld * 0.35 + vec2(0.0, uTime * 0.3 * 0.35);
        float puddle = smoothstep(0.35, 0.75, vnoise(vWorld * 0.06));
        float ripple = 0.6 + 0.4 * vnoise(p + vnoise(p * 2.3) * 0.8);
        float a = uWet * 0.6 * mix(0.12, 1.2, puddle) * ripple * across * along * vFade * uGain * uNight * uPower;
        gl_FragColor = vec4(vCol * a, 1.0);
      }
    }
    ${ADDITIVE_TAIL}
  }
`;

export function glowMaterial(
  shared: NeonUniforms,
  mode: GlowMode,
  opts: {
    atlas?: THREE.Texture | null;
    tint?: THREE.Color;
    uniforms?: Record<string, THREE.IUniform>;
  } = {},
): THREE.ShaderMaterial {
  return neonMaterial(shared, {
    additive: true,
    side: THREE.DoubleSide,
    uniforms: {
      uMode: { value: mode },
      uAtlas: { value: opts.atlas ?? null },
      uTint: { value: opts.tint ?? new THREE.Color() },
      uPath: { value: null },
      uSched: { value: null },
      ...opts.uniforms,
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
  });
}
