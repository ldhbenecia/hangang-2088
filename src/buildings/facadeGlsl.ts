import { HASH12_GLSL, glslFloat } from '../core/shaders/glsl';
import { NEON, WINDOW_MIX } from '../core/palette';
import { Color } from 'three';
import { BRICK_GRAZE, FACADE_DAY, NIGHT_FILL } from './colors';
import { SEOUL_COLORS } from './seoul';

const vec3 = (c: readonly [number, number, number]): string =>
  `vec3(${c.map((v) => glslFloat(v)).join(', ')})`;
const UPLIGHT = new Color(SEOUL_COLORS.uplight).toArray() as [number, number, number];

export const VERT_PARS = /* glsl */ `
attribute vec2 aFace;
attribute vec4 aWin;
attribute vec4 aInfo;
varying vec2 vFace;
varying vec2 vDet; // 질감 좌표. 수평면은 높이가 같아 xz를 쓴다
varying vec4 vWin;
varying vec4 vInfo;
vec3 srgbToLinear(vec3 c) {
  return mix(c / 12.92, pow(max((c + 0.055) / 1.055, vec3(0.0)), vec3(2.4)), step(0.04045, c));
}
`;

export const FRAG_PARS = /* glsl */ `
varying vec2 vFace;
varying vec2 vDet;
varying vec4 vWin;
varying vec4 vInfo;
uniform float uLitRatio;
uniform float uNight;
uniform float uLamps;
uniform vec3 uFillColor;
uniform vec3 uSkyFill;
uniform float uPower;
uniform float uTime;
uniform float uCycle;
uniform sampler2D uDigits;
uniform vec3 uWinColors[4];
uniform vec3 uWhite;
uniform vec3 uDong;
uniform vec3 uShop;

${HASH12_GLSL}
float pulseI(float x, float a, float b) { return floor(x) * (b - a) + clamp(fract(x), a, b) - a; }
float fpulse(float x, float a, float b, float w) {
  w = max(w, 1e-4);
  return (pulseI(x + 0.5 * w, a, b) - pulseI(x - 0.5 * w, a, b)) / w;
}

// 픽셀보다 작은 창 셀은 평균되어 안개에 묻히므로 s × s 셀을 한 점으로 켬
vec3 farDots(vec2 c, float s, float ratio, float density, float seed) {
  vec2 q = c / s;
  vec2 b = floor(q);
  vec2 w = fwidth(q);
  float lit = step(hash12(b + seed * 29.0), ratio * 0.75 * density);
  float dotM = fpulse(q.x, 0.3, 0.7, w.x) * fpulse(q.y, 0.3, 0.7, w.y);
  vec3 col = mix(uWinColors[0], uWinColors[1], hash12(b + seed * 7.0 + 3.1));
  return col * (lit * dotM * 2.0);
}

float slot(float x, float a, float b, float w) {
  return clamp((x - a) / w + 0.5, 0.0, 1.0) * clamp((b - x) / w + 0.5, 0.0, 1.0);
}

vec4 roomLight(vec2 key, float office) {
  float hC = hash12(key + 5.7);
  float h2 = hash12(key + 11.3);
  float warmT = ${WINDOW_MIX.windowWarm.toFixed(3)} - office * 0.25;
  float amberT = warmT + ${WINDOW_MIX.windowAmber.toFixed(3)};
  float coolT = amberT + ${WINDOW_MIX.windowCool.toFixed(3)} + office * 0.25;
  if (hC < warmT) return vec4(mix(uWinColors[1], uWinColors[0], 0.4 + 0.6 * h2), ${NEON.windowWarm.hdr[0].toFixed(2)} + 0.3 * h2);
  if (hC < amberT) return vec4(uWinColors[1], ${NEON.windowAmber.hdr[0].toFixed(2)} + 0.25 * h2);
  if (hC < coolT) return vec4(mix(uWinColors[0], uWinColors[2], 0.5 + 0.5 * h2), ${NEON.windowCool.hdr[0].toFixed(2)} + 0.25 * h2);
  return vec4(uWinColors[3], ${NEON.windowTV.hdr[0].toFixed(2)} + 0.2 * h2);
}

#ifdef INTERIOR
uniform highp sampler2DArray uDetail;
uniform float uDetailMix;

// 텍스처 값은 0.5 중심. 배율이 서로 맞지 않는 큰 얼룩을 곱해 타일 반복을 숨긴다
vec3 detailTap(vec2 p, float layer, float tile, vec2 off) {
  return texture(uDetail, vec3(p / tile + off, layer)).rgb * 2.0 - 1.0;
}

vec2 facadeDetail(vec2 f, float type, float pick, float glass, float seed) {
  vec2 off = vec2(hash12(vec2(seed, 3.7)), hash12(vec2(seed, 8.3)));
  vec3 a = detailTap(f, 0.0, 3.1, off);
  vec3 b = detailTap(f, 1.0, 2.3, off.yx);
  vec3 big = detailTap(f, 1.0, 13.7, off * 3.1);
  float metalW = step(0.4, pick) * step(pick, 0.7);
  float concW = step(pick, 0.4);
  float tileW = step(1.5, type) * step(type, 2.5) * step(0.7, pick);
  float plasterW = 1.0 - min(metalW + concW + tileW, 1.0);
  if (type > 6.5 && type < 7.5) { metalW = 1.0; concW = 0.0; tileW = 0.0; plasterW = 0.0; }
  if (type > 2.5 && type < 4.5) { metalW = 0.0; concW = 0.3; tileW = 0.0; plasterW = 0.7; }
  if (type > 8.5) { metalW = 0.0; concW = 0.0; tileW = 0.0; plasterW = 0.8; }
  vec3 tile = texture(uDetail, vec3(f / 1.6 + off, 1.0)).rgb * 2.0 - 1.0;
  float wall = a.r * concW + a.g * metalW + tile.r * tileW + b.b * plasterW;
  float stain = (big.g * 0.22 + a.b * 0.12) * (1.0 - 0.6 * glass); // 큰 얼룩이 진하면 콘크리트가 위장 무늬로 읽힌다
  return vec2(wall * (1.0 - glass) + stain, a.b * glass); // x 알베도 변화, y 유리 얼룩
}

float boxHit(vec3 o, vec3 d, vec3 bmin, vec3 bmax) {
  vec3 t0 = (bmin - o) / d;
  vec3 t1 = (bmax - o) / d;
  vec3 tn = min(t0, t1);
  vec3 tf = max(t0, t1);
  float a = max(max(tn.x, tn.y), tn.z);
  float b = min(min(tf.x, tf.y), tf.z);
  return (b > max(a, 0.0)) ? a : 1e9;
}

// 뷰 공간 방향을 면 좌표(가로, 위, 바깥)로. vViewPosition은 카메라 쪽이라 시선은 그 반대다
vec3 faceView(vec3 nV, vec3 dv) {
  vec3 upV = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
  // 수평면은 normalize(0) = NaN이 되고 블룸이 검은 사각형으로 번지므로 다른 축으로 대체
  vec3 cr = cross(upV, nV);
  vec3 tV = dot(cr, cr) > 1e-8 ? normalize(cr) : normalize(cross(vec3(1.0, 0.0, 0.0), nV) + vec3(0.0, 0.0, 1e-4));
  return vec3(dot(dv, tV), dot(dv, upV), dot(dv, nV));
}

// 서 있는 사람. e는 발밑이 원점(m). 0 바깥, 1 바지, 2 윗옷, 3 얼굴, 4 머리카락
float figure(vec2 e, float tall, float arm) {
  float x = abs(e.x);
  float y = e.y / tall;
  if (y < 0.0 || y > 1.0 || x > 0.4) return 0.0;
  vec2 head = vec2(e.x / 0.085, (e.y - tall + 0.125) / 0.125);
  if (dot(head, head) < 1.0) return y > 0.945 || e.x * arm > 0.045 ? 4.0 : 3.0;
  if (y > 0.86) return step(x, 0.045) * 3.0;
  if (y > 0.47) {
    float side = mix(0.15, 0.205, smoothstep(0.5, 0.78, y)) - 0.13 * smoothstep(0.8, 0.86, y);
    return step(x, side) * 2.0;
  }
  return step(abs(x - 0.075), 0.066);
}

// 가게 안의 한 사람. for와 continue로 쓰면 Mac(ANGLE Metal)에서 화면 전체가 열 배 느려져 펼쳐 부른다
void person(vec3 p, vec3 d, float z, float at, vec2 k, float limit, inout float t, inout vec3 h, inout vec3 col) {
  float hp = hash12(k);
  float tp = -z / d.z;
  vec3 q = p + d * tp;
  float part = figure(vec2(q.x - at, q.y), 1.56 + 0.26 * hash12(k + 9.2), hp < 0.2 ? 1.0 : -1.0);
  float on = step(hp, limit) * step(tp, t) * step(0.5, part);
  vec3 cloth = 0.24 + 0.2 * cos(6.2832 * (hash12(k + 13.0) + vec3(0.0, 0.33, 0.67)));
  vec3 c = mix(vec3(0.06, 0.065, 0.08), cloth, step(1.5, part));
  c = mix(c, vec3(0.46, 0.32, 0.24), step(2.5, part));
  c = mix(c, vec3(0.04, 0.03, 0.03), step(3.5, part));
  col = mix(col, c * (0.7 + 0.3 * smoothstep(0.3, 1.6, q.y)), on);
  h = mix(h, q, on);
  t = mix(t, tp, on);
}

// 가게 안: 진열 선반이 선 벽, 타일 바닥, 천장 조명, 계산대, 가운데 진열대, 메뉴판, 사람
vec3 shopRoom(vec2 p, vec3 d, vec3 R, float seed, float lobby, float px) {
  d.x = abs(d.x) < 1e-4 ? 1e-4 : d.x;
  d.y = abs(d.y) < 1e-4 ? 1e-4 : d.y;
  d.z = min(d.z, -0.02);
  float tx = ((d.x > 0.0 ? R.x : 0.0) - p.x) / d.x;
  float ty = ((d.y > 0.0 ? R.y : 0.0) - p.y) / d.y;
  float tz = -R.z / d.z;
  float t = min(min(tx, ty), tz);
  vec3 h = vec3(p, 0.0) + d * t;
  float hw = hash12(vec2(seed * 71.0, 2.0));
  vec3 col = 0.46 + 0.16 * cos(6.2832 * (hw * 3.0 + vec3(0.0, 0.33, 0.67)));
  if (t == ty) {
    vec2 q = fract(h.xz / (d.y > 0.0 ? vec2(1.8, 1.4) : vec2(0.6)));
    col = d.y > 0.0
      ? vec3(0.4) + 0.9 * step(abs(q.x - 0.5), 0.1) * step(abs(q.y - 0.5), 0.38)
      : mix(vec3(0.3, 0.26, 0.22), vec3(0.2), hw) * (step(0.04, q.x) * step(0.04, q.y) * 0.3 + 0.7);
  } else if (lobby < 0.5) {
    float u = t == tz ? h.x : h.z;
    float kind = floor(hash12(vec2(seed * 29.0, 6.0)) * 4.0); // 0 진열대, 1 카페, 2 옷가게, 3 벽 선반
    vec3 hue = 0.3 + 0.2 * cos(6.2832 * (hash12(vec2(seed * 47.0, 8.0)) + vec3(0.0, 0.3, 0.6)));
    vec2 q = kind > 1.5 && kind < 2.5 ? vec2(u / 0.09, h.y - 0.6) : vec2(u / 0.2, h.y / 0.4);
    float hq = hash12(floor(q) + seed * 83.0);
    float item = step(0.1, fract(q.x)) * step(0.12, hq);
    vec3 goods = mix(hue, mix(vec3(0.5, 0.45, 0.36), vec3(0.16, 0.15, 0.14), step(0.7, hq)), step(0.4, hq));
    float on = 0.0;
    if (kind < 0.5) {
      on = step(h.y, 2.0);
      goods = mix(vec3(0.1), goods, item * step(fract(q.y), 0.45 + 0.4 * hq));
    } else if (kind < 1.5) { // 허리 벽널과 액자
      vec2 pic = vec2(abs(fract(u / 1.7) - 0.5) * 1.7, abs(h.y - 1.65));
      on = max(step(h.y, 0.95), step(pic.x, 0.36) * step(pic.y, 0.28));
      goods = h.y < 0.95
        ? vec3(0.2, 0.12, 0.07) * (0.8 + 0.2 * step(0.08, fract(u / 0.25)))
        : mix(vec3(0.08), hue * 1.3, step(pic.x, 0.31) * step(pic.y, 0.23));
    } else if (kind < 2.5) { // 봉에 걸린 옷
      on = step(0.25 * hq, q.y) * step(q.y, 1.0) * item * step(0.25, fract(u / 2.1));
    } else {
      float row = fract((h.y - 0.9) / 0.5);
      on = step(0.9, h.y) * step(h.y, 2.4) * max(step(0.93, row), step(row, 0.3 + 0.4 * hq) * item);
      goods = row > 0.93 ? vec3(0.22, 0.14, 0.08) : goods;
    }
    col = mix(col, mix(goods, vec3(0.24, 0.21, 0.17), smoothstep(0.03, 0.12, px)), on);
  }
  float cx = R.x * (0.25 + 0.3 * hw);
  if (lobby < 0.5 && t == tz) { // 계산대 위에서 빛나는 메뉴판
    vec2 m = vec2(h.x - cx, h.y - 1.95);
    float board = step(0.0, m.x) * step(m.x, 1.9) * step(0.0, m.y) * step(m.y, 0.62);
    vec3 tube = mix(vec3(0.15, 0.95, 0.9), vec3(1.0, 0.45, 0.2), step(0.5, hash12(vec2(seed * 53.0, 4.0))));
    float line = step(0.35, fract(m.y / 0.12)) * step(fract(m.x / 0.63), 0.35 + 0.5 * hash12(floor(m / vec2(0.63, 0.12)) + seed * 37.0));
    col = mix(col, tube * mix(mix(0.12, 0.9, line), 0.4, smoothstep(0.02, 0.08, px)), board);
  }
  float tb = boxHit(vec3(p, 0.0), d, vec3(cx, 0.0, -2.6), vec3(cx + min(2.4, R.x * 0.35), 1.02, -1.9));
  if (tb < t) {
    t = tb;
    h = vec3(p, 0.0) + d * t;
    col = h.y > 0.98 ? vec3(0.5, 0.46, 0.4) : mix(vec3(0.2, 0.12, 0.07), vec3(0.3), step(0.5, hw));
  }
  if (lobby < 0.5) {
    if (cx > 1.2) { // 가운데 진열대
      float ti = boxHit(vec3(p, 0.0), d, vec3(0.35, 0.0, -1.55), vec3(cx - 0.35, 1.25, -1.05));
      if (ti < t) {
        t = ti;
        h = vec3(p, 0.0) + d * t;
        vec2 q = vec2((h.x - h.z) / 0.16, h.y / 0.4);
        float hq = hash12(floor(q) + seed * 19.0);
        vec3 goods = 0.34 + 0.26 * cos(6.2832 * (hq + vec3(0.0, 0.3, 0.6)));
        float item = step(0.12, fract(q.x)) * step(fract(q.y), 0.4 + 0.4 * hq);
        col = h.y > 1.23 ? vec3(0.4) : mix(mix(vec3(0.07), goods, item), vec3(0.22), smoothstep(0.03, 0.12, px));
      }
    }
    vec2 k = vec2(seed * 113.0, 1.0);
    person(vec3(p, 0.0), d, 3.0, cx + 0.7, k, 0.8, t, h, col); // 계산대 뒤의 점원
    k.y = 8.3;
    person(vec3(p, 0.0), d, 0.6 + 2.8 * hash12(k + 3.1), R.x * (0.12 + 0.76 * hash12(k + 5.7)), k, 0.45, t, h, col);
    k.y = 15.6;
    person(vec3(p, 0.0), d, 0.6 + 2.8 * hash12(k + 3.1), R.x * (0.12 + 0.76 * hash12(k + 5.7)), k, 0.45, t, h, col);
  }
  return col * mix(1.4, 0.6, clamp(-h.z / R.z, 0.0, 1.0));
}

// 방 공간: x 0..R.x 면 방향, y 0..R.y 위, z -R.z..0 건물 안쪽, p0은 유리면 위
vec3 roomInterior(vec3 p0, vec3 d, vec3 R, vec2 key, vec3 light, float lit) {
  d.x = abs(d.x) < 1e-4 ? 1e-4 : d.x;
  d.y = abs(d.y) < 1e-4 ? 1e-4 : d.y;
  d.z = min(d.z, -0.02);
  float tx = ((d.x > 0.0 ? R.x : 0.0) - p0.x) / d.x;
  float ty = ((d.y > 0.0 ? R.y : 0.0) - p0.y) / d.y;
  float tz = (-R.z - p0.z) / d.z;
  float t = min(min(tx, ty), tz);
  vec3 h = p0 + d * t;
  float hA = hash12(key + 31.7);
  float hB = hash12(key + 47.3);
  float hF = hash12(key + 59.1);
  vec3 wallC = mix(vec3(0.62, 0.56, 0.46), vec3(0.46, 0.52, 0.5), hA);
  vec3 floorC = mix(vec3(0.24, 0.15, 0.09), vec3(0.32, 0.3, 0.27), hB);
  vec3 col = wallC;
  float fixture = 0.0;
  vec3 L = vec3(R.x * 0.5, R.y - 0.1, -R.z * 0.5);
  if (t == ty) {
    if (d.y > 0.0) {
      col = vec3(0.34);
      vec2 q = abs(h.xz - L.xz);
      fixture = (1.0 - smoothstep(0.35, 0.45, q.x)) * (1.0 - smoothstep(0.2, 0.3, q.y));
    } else {
      col = floorC;
    }
  } else if (t == tz) {
    col = wallC * 0.85;
  }
  float shade = 1.0 / (1.0 + dot(h - L, h - L) * 0.3);
  if (hF < 0.7) {
    float fw0 = R.x * (0.1 + 0.3 * hash12(key + 61.0));
    float fw1 = min(R.x - 0.2, fw0 + R.x * (0.3 + 0.3 * hF));
    float fz = R.z * (0.35 + 0.4 * hash12(key + 67.0));
    float fh = hF < 0.35 ? 0.75 : 0.95;
    float tb = boxHit(p0, d, vec3(fw0, 0.0, -fz - 0.9), vec3(fw1, fh, -fz));
    if (tb < t) {
      col = vec3(0.05, 0.045, 0.04);
      shade = 0.6;
      fixture = 0.0;
    }
  }
  float deep = clamp(-h.z / R.z, 0.0, 1.0);
  vec3 on = (col * shade * 2.2 * mix(1.0, 0.5, deep) + fixture * 1.1) * light;
  vec3 off = col * (0.012 + 0.01 * shade + uSkyFill * 0.55 * exp(h.z * 0.45)); // 낮에는 창가부터 하늘빛이 든다
  return mix(off, on, lit);
}
#endif
`;

// 옥상 바닥(roofPlan.ts와 같은 치수). 멀리서는 설비도 그림자와 함께 칠하고, 가까이서는 roofProps의 입체가 대신한다
export const ROOF_GLSL = /* glsl */ `
float boxAt(vec2 p, vec2 h, float w) {
  vec2 d = smoothstep(h + w, h - w, abs(p));
  return d.x * d.y;
}
void roofPaint(vec2 p, vec4 win, float seed, float house, float round_, inout vec3 col, inout float rough, inout vec3 emit) {
  vec2 h = win.xy * 0.5;
  float w = max(max(fwidth(p.x), fwidth(p.y)), 0.01) * 0.7;
  float edge = round_ > 0.5 ? h.x - length(p) : min(h.x - abs(p.x), h.y - abs(p.y));
  float kb = floor(win.z / 8.0 + 0.01);
  float left = step(p.x, win.w);
  float kind = mix(kb, win.z - kb * 8.0, left);
  vec2 lo = vec2(mix(win.w, -h.x, left), -h.y) + 1.6;
  vec2 hi = vec2(mix(h.x, win.w, left), h.y) - 1.6;
  vec2 q = p - lo;
  vec2 sz = hi - lo;
  float zone = boxAt(p - 0.5 * (lo + hi), max(0.5 * sz, vec2(0.0)), w) * smoothstep(1.6 - w, 1.6 + w, edge);
  vec3 base = col;
  vec3 wall = vec3(0.62, 0.6, 0.56) * max(max(base.r, base.g), base.b); // 난간과 기계실은 방수 색이 아니라 콘크리트
  float patch_ = hash12(floor(p / 4.0) + seed * 91.0);
  col *= 0.86 + 0.2 * patch_ * (1.0 - smoothstep(1.0, 4.0, w));
  vec3 c = col;
  float r = 0.9;
  if (kind > 4.5) {
    vec2 n = floor((win.xy - 4.0) / 7.0);
    vec2 g = p / 7.0 + n * 0.5;
    vec2 on = step(0.0, g) * step(g, n);
    c *= 0.85;
#ifndef INTERIOR
    float d = length(fract(g) - 0.5) * 7.0;
    c = mix(c, base * 1.25, on.x * on.y * smoothstep(2.6 + w, 2.6 - w, d));
    c = mix(c, vec3(0.012), on.x * on.y * smoothstep(2.1 + w, 2.1 - w, d));
#endif
  } else if (kind > 3.5) {
    float n = min(4.0, floor(sz.x / 3.6));
    float i = floor(q.x / 3.6);
    vec2 u = vec2(q.x - (i + 0.5) * 3.6, q.y - 1.4);
    float on = step(0.0, i) * step(i + 0.5, n);
    c *= 0.8;
#ifndef INTERIOR
    c = mix(c, base * 0.3, on * boxAt(u - vec2(0.5, 0.6), vec2(1.2, 0.8), w));
    c = mix(c, vec3(0.2, 0.21, 0.21), on * boxAt(u, vec2(1.2, 0.8), w));
    c = mix(c, vec3(0.03), on * smoothstep(0.6 + w, 0.6 - w, length(u)));
#endif
  } else if (kind > 2.5) {
    vec2 m = p - 0.5 * (lo + hi);
    float rad = min(sz.x, sz.y) * 0.42;
    float d = length(m);
    float ring = smoothstep(0.3 + w, 0.3 - w, abs(d - rad));
    float cross_ = max(boxAt(m, vec2(rad * 0.45, 0.25), w), boxAt(m, vec2(0.25, rad * 0.45), w));
    c = mix(vec3(0.03, 0.035, 0.04), vec3(0.42, 0.34, 0.08), max(ring, cross_));
    float a = fract(atan(m.y, m.x) * 1.90986);
    emit += vec3(0.1, 0.8, 0.7) * uNight * zone * ring * step(a, 0.12) * 1.5;
  } else if (kind > 1.5) {
    vec2 g = q / vec2(6.5, 5.0);
    vec2 cell = floor(g);
    vec2 m = (fract(g) - 0.5) * vec2(6.5, 5.0);
    float hc = hash12(cell + seed * 37.0);
    vec3 leaf = mix(vec3(0.02, 0.05, 0.018), vec3(0.06, 0.085, 0.025), hash12(floor(p * 1.4) + 3.0) * 0.6 + hc * 0.4);
    vec3 deck = vec3(0.11, 0.07, 0.04) * (0.8 + 0.2 * fpulse(p.y / 0.3, 0.06, 0.94, fwidth(p.y / 0.3)));
    c = mix(c * 0.9 + 0.02, hc < 0.2 ? deck : leaf, boxAt(m, vec2(2.65, 1.9), w));
    r = 0.95;
  } else if (kind > 0.5) {
    float row = q.y / 3.2;
    float on = step(0.0, row) * step(floor(row) + 0.8, sz.y / 3.2);
    c = mix(c, base * 0.35, on * fpulse(row, 0.1, 0.8, fwidth(row)));
#ifndef INTERIOR
    float cells = fpulse(q.x / 1.1, 0.04, 0.96, fwidth(q.x / 1.1));
    float pan = on * fpulse(row, 0.08, 0.7, fwidth(row));
    c = mix(c, vec3(0.012, 0.022, 0.05) + 0.05 * (1.0 - cells), pan);
    r = mix(r, 0.25, pan);
#endif
  }
  col = mix(col, c, zone);
  rough = mix(0.9, r, zone);
#ifndef INTERIOR
  vec2 ph = p - vec2(win.w, win.y * 0.18);
  vec2 ps = win.xy * vec2(0.15, 0.16);
  col = mix(col, base * 0.3, house * boxAt(ph - vec2(1.4, 1.6), ps, w));
  col = mix(col, wall * 1.2, house * boxAt(ph, ps, w));
#endif
  col = mix(col, base * 0.4, smoothstep(1.0 + w, 1.0 - w, edge)); // 난간벽 안쪽 그늘
  col = mix(col, wall * 1.6 + 0.015, smoothstep(0.35 + w, 0.35 - w, edge)); // 두겁돌
}
`;

export const FRAG_MAIN = /* glsl */ `
  float fType = floor(vInfo.x * 0.5 + 0.01);
  float fShop = vInfo.x - fType * 2.0;
  float fSeed = floor(vInfo.y * 1024.0 + 0.5) / 1024.0; // 보간 오차로 해시가 픽셀마다 바뀌지 않게
  float fLit = vInfo.z;
  float fParam = vInfo.w;
  vec3 fAlbedo = diffuseColor.rgb;
  float fRough = 0.82;
  float fMetal = 0.04;
  vec3 fEmit = vec3(0.0);
  vec2 f = vFace;
  float dayDim = 0.35 + 0.65 * uNight;
  float matPick = hash12(vec2(fSeed * 53.0, 7.0));
  float fGlass = 0.0;

  if (fType < 0.5) {
    fRough = fParam > 0.0 ? fParam : 0.82;
  } else if (fType > 9.5) {
    roofPaint(f, vWin, fSeed, fParam, fShop, fAlbedo, fRough, fEmit);
    fType = 0.0;
    f.y = 1e3; // 로컬 좌표라 아래의 바닥 반사광 계산에 쓰지 않는다
  } else if (fType > 4.5 && fType < 5.5) {
    float g = fParam;
    if (fShop > 0.5) {
      float kind = vWin.z; // storefronts.ts SHOP, 0은 종류 없는 진열장
      float bw = kind < 0.5 ? 3.2 : kind > 4.5 ? 2.6 : vWin.x / max(floor(vWin.x / (kind > 3.5 ? 0.95 : 1.7) + 0.5), 1.0);
      float bay = floor(f.x / bw);
      float hb = hash12(vec2(bay, fSeed * 97.0));
      float bx = fract(f.x / bw);
      float mull = fpulse(f.x / bw, 0.03, 0.97, fwidth(f.x / bw));
      if (hb < 0.14 && kind < 0.5) {
        fAlbedo = vec3(0.09) * (0.75 + 0.25 * fpulse(f.y * 6.0, 0.0, 0.5, fwidth(f.y * 6.0)));
        g = 0.0;
      } else {
        g *= (0.6 + 0.4 * hb) * mull;
        float side = abs(bx - 0.5) * 2.0;
        g *= 0.5 + 0.5 * (1.0 - side * side);
        g *= mix(0.22, 1.0, smoothstep(0.3, 2.6, f.y));
        g *= mix(0.45, 1.0, smoothstep(0.85, 1.0, f.y));
        float shelves = step(0.55, hb) * step(1.0, f.y);
        g *= 1.0 - shelves * 0.45 * fpulse(f.y / 0.45, 0.0, 0.18, fwidth(f.y / 0.45));
        float ux = f.x / 2.4;
        float uid = floor(ux);
        float uh = hash12(vec2(uid, fSeed * 41.0));
        float objH = uh < 0.55 ? 0.95 : 1.5;
        float obj = step(0.3, uh) * fpulse(ux, 0.1, 0.9, fwidth(ux)) * step(f.y, objH);
        obj *= 1.0 - 0.6 * step(1.2, objH) * fpulse(f.y / 0.5, 0.0, 0.1, fwidth(f.y / 0.5));
        float pc = (uid + 0.2 + 0.6 * hash12(vec2(uid, fSeed * 7.0 + 3.0))) * 2.4;
        float dx = abs(f.x - pc);
        float person = step(0.8, hash12(vec2(uid, fSeed * 13.0))) * (1.0 - step(0.3, uh));
        float head = 1.72 - dx * dx * 6.0 - f.y;
        float hw = fwidth(f.y);
        person *= (1.0 - smoothstep(0.16, 0.22, dx)) * smoothstep(-hw, hw, head);
        g *= 1.0 - 0.75 * max(obj, person);
        fAlbedo = vec3(0.015);
      }
      fRough = 0.15;
      vec3 tint = vec3(1.0, 0.86 + 0.14 * hb, 0.68 + 0.3 * hb);
      fEmit = diffuseColor.rgb * tint * g * dayDim;
      if (kind > 0.5) {
        fAlbedo = mix(${vec3(FACADE_DAY.glassDay)}, ${vec3(FACADE_DAY.glassNight)}, uNight);
        float px = fwidth(f.x);
        float py = fwidth(f.y);
        float hs = hash12(vec2(fSeed * 61.0, floor(kind + 0.1)));
        float lobby = step(4.5, kind) * step(kind, 5.5);
#ifdef INTERIOR
        vec3 rd = faceView(normalize(vNormal), normalize(-vViewPosition));
        fEmit = diffuseColor.rgb * shopRoom(f, rd, vec3(vWin.xy, lobby > 0.5 ? 9.0 : 4.5), fSeed, lobby, px) * fParam * dayDim;
#endif
        float dw = lobby > 0.5 ? 1.8 : 1.0;
        float dx = lobby > 0.5 ? 0.5 * (vWin.x - dw) - 99.0 * step(5.2, kind) : hs < 0.5 ? 0.3 : vWin.x - dw - 0.3;
        float door = slot(f.x, dx, dx + dw, px);
        float old = step(3.5, kind) * step(kind, 4.5);
        float knee = mix(0.3, 0.75, old) * (1.0 - 0.8 * lobby);
        float fr = 1.0 - slot(f.y, mix(knee, 0.06, door), vWin.y - 0.08, py);
        fr = max(fr, (1.0 - door) * (1.0 - fpulse(bx, 0.03, 0.97, px / bw)));
        fr = max(fr, slot(f.y, 2.12, 2.2, py));
        fr = max(fr, slot(abs(f.x - dx - 0.5 * dw), 0.5 * dw - 0.06, 0.5 * dw + 0.02, px) * step(f.y, 2.2));
        vec3 fc = hs < 0.35 ? vec3(0.04) : hs < 0.7 ? vec3(0.3) : vec3(0.13, 0.07, 0.035);
        vec2 tq = f / 0.15;
        vec3 tileC = mix(vec3(0.28, 0.22, 0.16), vec3(0.08, 0.17, 0.16), step(0.5, hash12(vec2(fSeed, 5.0))));
        tileC *= 0.7 + 0.3 * fpulse(tq.x, 0.06, 0.94, px / 0.15) * fpulse(tq.y, 0.06, 0.94, py / 0.15);
        float hx = hs < 0.5 ? dx + dw - 0.14 : dx + 0.14;
        float grip = slot(f.x, hx - 0.02, hx + 0.02, px) * slot(f.y, 0.85, 1.35, py);
        fr = max(fr, grip);
        fc = mix(fc, vec3(0.5), grip); // 문 손잡이
        fc = mix(fc, tileC, old * step(f.y, knee) * (1.0 - door));
        if (kind > 5.5) { // 시장: 문 없이 열린 앞면과 백열등 줄
          fr = 1.0 - step(0.04, bx) * step(f.y, vWin.y - 0.1);
          fc = vec3(0.12);
          fEmit = fEmit * 0.7 + diffuseColor.rgb * 1.5 * slot(f.y, 2.2, 2.32, py) * fpulse(f.x / 1.2, 0.45, 0.55, px / 1.2) * uNight;
        } else if (kind > 2.5 && kind < 3.5) { // 무인 매장: 밝은 기계 벽과 화면
          vec2 q = vec2(f.x / 1.1, f.y);
          float hq = hash12(vec2(floor(q.x), fSeed * 23.0));
          float unit = fpulse(q.x, 0.05, 0.95, px / 1.1) * slot(f.y, 0.1, 2.0, py) * (1.0 - door);
          float scr = fpulse(q.x, 0.2, 0.8, px / 1.1) * slot(f.y, 1.05, 1.75, py) * (1.0 - door);
          vec3 sc = 0.25 + 0.75 * abs(fract(hq + vec3(0.0, 0.66, 0.33)) * 2.0 - 1.0);
          fEmit = mix(fEmit, diffuseColor.rgb * 0.12 * dayDim, unit);
          fEmit = mix(fEmit, sc * 0.6 * dayDim, scr);
          fAlbedo = mix(fAlbedo, vec3(0.34) * (0.6 + 0.4 * hq), unit * (1.0 - scr));
        } else if (lobby < 0.5) { // 유리에 붙인 전단
          vec2 q = vec2(f.x / 0.7, (f.y - knee) / 0.55);
          float hq = hash12(floor(q) + fSeed * 37.0);
          float bill = step(hq, 0.07 + 0.09 * old) * fpulse(q.x, 0.15, 0.85, px / 0.7) * fpulse(q.y, 0.1, 0.9, py / 0.55);
          fAlbedo = mix(fAlbedo, mix(vec3(0.42, 0.4, 0.34), hq < 0.05 ? vec3(0.35, 0.06, 0.04) : vec3(0.4, 0.28, 0.06), step(hq, 0.09)), bill);
          fEmit *= 1.0 - 0.7 * bill;
        }
        fAlbedo = mix(fAlbedo, fc, fr);
        fEmit *= 1.0 - fr;
        fRough = mix(0.06, 0.6, fr);
        fMetal = kind > 5.5 ? 0.0 : 0.55 * (1.0 - uNight) * (1.0 - fr);
        if (kind > 1.5 && kind < 2.5) {
          float shut = smoothstep(vWin.y * (1.0 - smoothstep(0.3, 0.8, uNight)), vWin.y * (1.0 - smoothstep(0.3, 0.8, uNight)) + 0.02, f.y);
          vec3 slat = mix(vec3(0.2, 0.21, 0.21), mix(vec3(0.07, 0.13, 0.2), vec3(0.22, 0.1, 0.06), step(0.7, hs)), step(0.45, hs));
          fAlbedo = mix(fAlbedo, slat * (0.6 + 0.4 * fpulse(f.y / 0.11, 0.0, 0.6, py / 0.11)), shut);
          fEmit *= 1.0 - shut;
          fRough = mix(fRough, 0.5, shut);
        }
        fEmit += fAlbedo * (uSkyFill + uFillColor * 4.0) * max(fr, 0.3);
      }
    } else if (g < 0.0) { // 문화재 워시: 벽 색은 그대로, 바닥 조명이 위로 옅어지며 비춘다. vWin.y = 닿는 높이
      float reach = max(vWin.y, 0.5);
      float fade = exp(-max(f.y, 0.0) / reach);
      float pool = 0.7 + 0.3 * pow(max(0.5 + 0.5 * cos(6.2832 * f.x / 4.0), 0.0), 2.0); // 4 m 간격 조명 기구
      fEmit = diffuseColor.rgb * ${vec3(UPLIGHT)} * (-g) * fade * mix(1.0, pool, fade) * uLamps;
      fRough = 0.85;
    } else {
      float seg = fpulse(f.x / 1.5, 0.12, 0.88, fwidth(f.x / 1.5));
      vec3 ec = diffuseColor.rgb;
      vec3 alb = ec * 0.2;
      if (vWin.x < -0.5) { // 색 순환 외피(세빛섬): 40초에 한 바퀴, vWin.y = 위상. 낮에는 어두운 유리 쪽으로
        vec3 hue = clamp(abs(fract(uCycle / 40.0 + vWin.y + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0) - 1.0, 0.0, 1.0);
        ec = mix(hue, vec3(1.0), 0.15) * max(ec.r, max(ec.g, ec.b));
        alb = mix(vec3(0.05, 0.07, 0.08), ec * 0.2, uNight);
        ec *= mix(0.25, 1.0, uNight);
      }
      fEmit = ec * g * dayDim * mix(0.35, 1.0, seg);
      fAlbedo = alb;
      fRough = 0.3;
    }
  } else if (fType > 5.5 && fType < 6.5) {
    float digits = max(vWin.y, 1.0);
    float charW = vWin.z * 0.62;
    float total = charW * digits;
    float lx = f.x / charW;
    float idx = floor(lx);
    float inside = step(0.0, f.x) * step(f.x, total) * step(0.0, f.y) * step(f.y, vWin.z);
    float d = mod(floor(vWin.x / pow(10.0, digits - 1.0 - idx) + 0.001), 10.0);
    vec2 auv = vec2((d + clamp(fract(lx), 0.0, 1.0)) / 10.0, clamp(f.y / vWin.z, 0.0, 1.0));
    float glyph = texture2D(uDigits, auv).r * inside;
    fAlbedo = mix(fAlbedo, uDong, glyph);
    fEmit = uDong * 0.9 * uNight * glyph;
  } else if (fType > 7.5 && fType < 8.5) {
    float s = fpulse(f.x / 0.9, 0.0, 0.5, fwidth(f.x / 0.9));
    fAlbedo = mix(fAlbedo, vec3(0.42, 0.40, 0.36), s * 0.7);
    fRough = 0.7;
  } else {
    float cw = max(vWin.x, 0.05);
    float chh = max(vWin.y, 0.05);
    vec2 c = vec2(f.x / cw, f.y / chh);
    vec2 fw = fwidth(c);
    vec2 id = floor(c);
    vec2 fr = fract(c);
    float far = smoothstep(0.7, 2.2, max(fw.x, fw.y));
    float ratio = clamp(uLitRatio * fLit, 0.0, 1.0);
    float office = step(0.5, fType) * step(fType, 1.5);
    float mask = 0.0;
    float cover = 0.0;
    vec2 unit = id;
    float present = 1.0;
    float corridor = 0.0;
    vec4 rect = vec4(0.0, 1.0, 0.0, 1.0);
    float roomCells = 1.0;
    float bar = 0.0; // 창살
    float open = 0.0;
    vec2 cg = c; // 벽보다 들어간 유리면 위의 좌표
#ifdef INTERIOR
    vec3 dl = faceView(normalize(vNormal), normalize(-vViewPosition));
    float recess = (office > 0.5 ? 0.07 : 0.22) * (1.0 - far);
    cg += dl.xy * recess / max(-dl.z, 0.15) / vec2(cw, chh);
#endif

    if (fType < 1.5) {
      float ax = 0.5 * (1.0 - vWin.z / cw);
      float ay = 0.55 / chh;
      float by = (0.55 + vWin.w) / chh;
      mask = fpulse(c.x, ax, 1.0 - ax, fw.x) * fpulse(c.y, ay, by, fw.y);
      cover = (1.0 - 2.0 * ax) * (by - ay);
      rect = vec4(ax, 1.0 - ax, ay, by);
      unit = vec2(floor(id.x / 4.0), id.y);
      roomCells = 4.0;
      fAlbedo *= 1.0 + 0.25 * (1.0 - mask);
      fAlbedo *= 1.0 - 0.45 * fpulse(c.y, 0.0, 0.3 / chh, fw.y);
    } else if (fType < 2.5 || fType > 6.5) {
      float corr = step(6.5, fType) * step(fType, 7.5);
      float sill = corr > 0.5 ? chh - vWin.w - 0.8 : 0.9;
      float ax = 0.5 * (1.0 - vWin.z / cw);
      float ay = sill / chh;
      float by = (sill + vWin.w) / chh;
      mask = fpulse(c.x, ax, 1.0 - ax, fw.x) * fpulse(c.y, ay, by, fw.y);
      cover = (1.0 - 2.0 * ax) * (by - ay);
      rect = vec4(ax, 1.0 - ax, ay, by);
      if (fParam > 0.0) {
        present = step(hash12(id + fSeed * 31.0), fParam);
        mask *= mix(present, 1.0, far);
        cover *= fParam;
      }
      float mw = 0.035 / cw;
      float mull = fpulse(cg.x, 0.5 - mw, 0.5 + mw, fw.x);
      float tr = fpulse(cg.y, ay + (by - ay) * 0.72, ay + (by - ay) * 0.72 + 0.05 / chh, fw.y);
      open = mask;
      bar = max(mull, tr) * (1.0 - far);
      mask *= 1.0 - 0.85 * bar;
      if (corr > 0.5) {
        float rib = fpulse(f.x / 0.3, 0.0, 0.5, fwidth(f.x / 0.3));
        fAlbedo *= 0.8 + 0.25 * rib;
      }
      if (fType > 8.5) {
        float hw = 0.5 * vWin.z;
        vec2 q = vec2((fr.x - 0.5) * cw, max(fr.y * chh - (sill + vWin.w - hw), 0.0));
        mask *= 1.0 - smoothstep(hw - 0.04, hw + 0.04, length(q)) * (1.0 - far);
        float row = floor(f.y / 0.075);
        vec2 bc = vec2(f.x / 0.25 + 0.5 * mod(row, 2.0), f.y / 0.075);
        vec2 bw = fwidth(bc);
        float body = fpulse(bc.x, 0.05, 0.95, bw.x) * fpulse(bc.y, 0.12, 0.88, bw.y);
        body = mix(body, 0.82, smoothstep(0.25, 0.9, max(bw.x, bw.y)));
        float bh = hash12(floor(bc) + fSeed * 17.0);
        fAlbedo *= mix(1.3, 0.82 + 0.3 * bh, body);
      }
    } else if (fType < 3.5) {
      float m1 = fpulse(c.x, 0.3 / 6.0, 2.9 / 6.0, fw.x) * fpulse(c.y, 0.25 / chh, 2.25 / chh, fw.y);
      float m2 = fpulse(c.x, 3.7 / 6.0, 5.1 / 6.0, fw.x) * fpulse(c.y, 0.8 / chh, 2.3 / chh, fw.y);
      mask = m1 + m2;
      cover = (2.6 / 6.0) * (2.0 / chh) + (1.4 / 6.0) * (1.5 / chh);
      rect = fr.x < 0.55
        ? vec4(0.3 / 6.0, 2.9 / 6.0, 0.25 / chh, 2.25 / chh)
        : vec4(3.7 / 6.0, 5.1 / 6.0, 0.8 / chh, 2.3 / chh);
    } else {
      float ax = 0.5 * (1.0 - vWin.z / cw);
      mask = fpulse(c.x, ax, 1.0 - ax, fw.x) * fpulse(c.y, 1.1 / chh, 2.0 / chh, fw.y);
      cover = (1.0 - 2.0 * ax) * (0.9 / chh);
      rect = vec4(ax, 1.0 - ax, 1.1 / chh, 2.0 / chh);
      float strip = fpulse(c.y, (chh - 0.42) / chh, (chh - 0.3) / chh, fw.y);
      float segOn = step(hash12(vec2(floor(c.x / 2.0), id.y) + fSeed * 13.0), 0.85);
      corridor = strip * mix(segOn, 0.85, far);
    }

    // 1층(f.y < 0): 가게 없는 벽은 맨 위 한 줄만 창이고 나머지는 민벽이다. open, bar까지 지워야 창살만 남지 않는다
    bool low = f.y < 0.0 && fType > 1.5 && fType < 2.5 && fShop < 0.5 && id.y > -1.5;
    if (f.y < 0.0 && !low) {
      mask = 0.0;
      open = 0.0;
      bar = 0.0;
      present = 0.0;
    }

    vec2 key = unit + fSeed * vec2(113.1, 71.7);
    float rowSel = hash12(vec2(id.y * 1.37, fSeed * 91.3));
    float lit = rowSel < 0.2
      ? step(hash12(vec2(id.y * 1.7 + 3.1, fSeed * 53.1)), ratio)
      : step(hash12(key), ratio);
    float hT = hash12(key + 17.3);
    if (hT < 0.002) lit = step(0.5, fract(uTime / (120.0 + 120000.0 * hT) + hT * 37.0));

    vec4 light = roomLight(key, office);
    vec3 lightC = light.rgb * light.a;
    vec2 frg = fr + cg - c;
    float wy = clamp((frg.y - rect.z) / max(rect.w - rect.z, 1e-3), 0.0, 1.0);
    float edgeM = min(min(frg.x - rect.x, rect.y - frg.x) * cw, min(frg.y - rect.z, rect.w - frg.y) * chh);
    float jamb = 0.0;
    float shade = 1.0;
#ifdef INTERIOR
    open = max(open, mask);
    jamb = (1.0 - smoothstep(-0.01, 0.005, edgeM)) * (1.0 - far) * step(0.001, open);
    mask *= 1.0 - jamb;
    open *= 1.0 - jamb;
    float jl = frg.y < rect.z ? 1.3 : frg.y > rect.w ? 0.4 : 0.65; // 턱, 상인방 밑, 옆면
    fAlbedo *= mix(1.0, jl, jamb);
    if (fType > 1.5) { // 창턱 돌과 그 아래 그림자
      float sx = slot(fr.x * cw, rect.x * cw - 0.08, rect.y * cw + 0.08, fw.x * cw);
      float sy = (rect.z - fr.y) * chh;
      float sw = fw.y * chh;
      fAlbedo *= 1.0 + present * sx * (1.0 - far) * (0.45 * slot(sy, 0.0, 0.08, sw) - 0.4 * slot(sy, 0.08, 0.17, sw));
    }
  #if NUM_DIR_LIGHTS > 0
    vec3 ls = faceView(normalize(vNormal), directionalLights[0].direction);
    if (ls.z > 0.02) {
      vec2 sp = frg + ls.xy * recess / ls.z / vec2(cw, chh);
      float inS = min(min(sp.x - rect.x, rect.y - sp.x) * cw, min(sp.y - rect.z, rect.w - sp.y) * chh);
      shade = mix(1.0, 0.35, (1.0 - smoothstep(-0.03, 0.02, inS)) * (1.0 - far)); // 창틀 안에 드리운 벽 그림자
    }
  #endif
#endif
    float frame = 1.0 - smoothstep(0.03, 0.07, edgeM);
    float inner = mix(0.5, 1.0, smoothstep(0.05, 0.45, edgeM));
    vec3 nearE;
#ifdef INTERIOR
    if (far < 0.99 && mask > 0.001) {
      float roomW = roomCells * cw;
      float rx = roomCells > 1.5 ? fract(cg.x / roomCells) * roomW : frg.x * cw;
      vec3 R = vec3(roomW, chh, 3.5 + 4.0 * hash12(key + 23.1));
      vec3 room = roomInterior(vec3(rx, frg.y * chh, 0.0), dl, R, key, lightC, lit);
      float hCur = hash12(key + 9.1);
      if (hCur < 0.2) {
        float level = 1.0 - (0.25 + 0.5 * hash12(key + 3.3));
        float curtain = smoothstep(level - 0.02, level + 0.02, wy);
        float folds = 0.8 + 0.2 * sin(rx * 9.0 + hCur * 40.0);
        vec3 cloth = mix(vec3(0.75, 0.68, 0.55), vec3(0.55, 0.6, 0.62), hash12(key + 71.0));
        room = mix(room, cloth * folds * mix(vec3(0.006) + uSkyFill * 0.5 * shade, lightC * 0.4, lit), curtain);
      } else if (hCur < 0.34) { // 블라인드
        float level = 1.0 - (0.35 + 0.6 * hash12(key + 3.3));
        float sl = 0.55 + 0.45 * fpulse(frg.y * chh / 0.07, 0.0, 0.65, fw.y * chh / 0.07);
        room = mix(room, vec3(0.6, 0.58, 0.54) * sl * mix(vec3(0.006) + uSkyFill * 0.45 * shade, lightC * 0.45, lit), step(level, wy));
      }
      float mx = max(max(room.r, room.g), room.b);
      room *= mx > 1.1 ? 1.1 / mx : 1.0;
      nearE = room * inner * (1.0 - frame) * mask * present;
    } else
#endif
    {
      nearE = lightC * (0.68 + 0.42 * wy) * inner * lit * mask * present;
    }
    float lvl = max(0.0, log2(max(fw.x, fw.y) / 0.75));
    float s0 = exp2(floor(lvl));
    float density = clamp(cover * 1.8, 0.0, 1.0);
    vec3 farE = mix(
      farDots(c, s0, ratio, density, fSeed),
      farDots(c, s0 * 2.0, ratio, density, fSeed),
      fract(lvl)
    );
    fEmit = mix(nearE, farE, far);
    fEmit += uWhite * 1.2 * corridor * uNight;

    if (low) fEmit *= 1.0 - far; // 원경 불빛 점은 2층부터
    else if (f.y < 0.0) {
      fEmit = vec3(0.0);
#ifdef INTERIOR
      fShop *= step(fType, 1.5); // 가까이서는 storefronts.ts의 전면이 대신한다
#endif
      if (fShop > 0.5) {
        float b = hash12(vec2(floor(f.x / 3.2), fSeed * 7.0));
        fEmit = uShop * (0.3 + 0.35 * b) * step(0.15, b) * dayDim * (1.0 - smoothstep(-1.2, -0.6, f.y));
      }
    }
    float day = 1.0 - uNight;
    float concrete = step(matPick, 0.4);
    float metal = step(0.4, matPick) * step(matPick, 0.7);
    float wallRough = mix(0.8, 0.35, metal * day);
    fAlbedo *= 1.0 + day * (${glslFloat(FACADE_DAY.concreteGain)} * concrete + ${glslFloat(FACADE_DAY.metalGain)} * metal);
    float gm = clamp(mask, 0.0, 1.0) * (1.0 - 0.5 * far);
    float fm = max(frame * gm * (1.0 - far), bar * open);
    vec3 glass = mix(${vec3(FACADE_DAY.glassNight)}, ${vec3(FACADE_DAY.glassDay)}, day);
    fAlbedo = mix(fAlbedo, glass * shade, gm);
    fAlbedo = mix(fAlbedo, mix(vec3(0.03), vec3(${glslFloat(FACADE_DAY.frame)}), day) * shade, fm); // 낮에는 밝은 창틀이 유리와 벽을 가른다
    float slab = fpulse(c.y, 0.0, 0.24 / chh, fw.y) * (1.0 - gm) * (1.0 - far);
    fAlbedo *= 1.0 + day * ${glslFloat(FACADE_DAY.slabBand)} * slab; // 층 띠
    fRough = mix(wallRough, 0.05, gm);
    fRough = mix(fRough, 0.5, fm);
    fMetal = mix(mix(0.04, 0.45, metal * day), 0.55 * day, gm);
    fMetal = mix(fMetal, 0.6, fm);
    fGlass = gm;
  }
#ifdef INTERIOR
  if (uDetailMix > 0.0 && (fType < 4.5 || fType > 6.5) && !(fType > 7.5 && fType < 8.5)) {
    float px = max(fwidth(vDet.x), fwidth(vDet.y));
    float dm = uDetailMix * (1.0 - smoothstep(0.25, 0.9, px)); // 한 픽셀이 수십 cm면 밉맵 평균뿐이라 끈다
    bool sleek = fType < 0.5 && fRough < 0.55; // 광택 있는 소품은 콘크리트 얼룩 대신 옅은 금속 결
    vec2 dt = facadeDetail(vDet, fType, sleek ? 0.5 : matPick, fGlass, fSeed) * dm * (sleek ? 0.4 : 1.0);
    fAlbedo *= max(1.0 + 0.55 * dt.x, 0.2);
    fRough = clamp(fRough + 0.12 * dt.x * (1.0 - fGlass) + 0.6 * max(dt.y, 0.0), 0.04, 1.0);
  }
#endif
  bool wash = fType > 4.5 && fType < 5.5 && fParam < 0.0 && fShop < 0.5; // 벽 알베도를 쓰니 채움도 받는다
  if (fType < 4.5 || fType > 6.5 || wash) { // 5 발광, 6 동 번호는 자체 발광이라 제외
    float bounce = exp(-max(f.y + 4.0, 0.0) / ${glslFloat(NIGHT_FILL.bounceFalloff)});
    float brick = step(8.5, fType);
    fEmit += uFillColor * (1.0 - 0.6 * brick) + ${vec3(NIGHT_FILL.bounce)} * bounce * uNight;
    vec3 upView = (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
    float down = clamp(-dot(normalize(vNormal), upView), 0.0, 1.0);
    fEmit += fAlbedo * uSkyFill * (1.0 + ${glslFloat(FACADE_DAY.groundBounce)} * down);
    float graze = ${glslFloat(BRICK_GRAZE.floor)} + exp(-max(f.y + 4.0, 0.0) / ${glslFloat(BRICK_GRAZE.falloff)});
    fEmit += brick * fAlbedo * ${vec3(BRICK_GRAZE.color)} * graze * uNight;
  }
  diffuseColor.rgb = fAlbedo;
`;
