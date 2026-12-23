import * as THREE from 'three';
import { EDGE_UNIT, QUIET } from './edgeSpan';
import { PUDDLE_SIZE, puddleData } from './puddle';

export const PUDDLE_REFLECTION = 2; // 밤에 완전히 젖은 웅덩이의 환경 반사 배율은 1 + 이 값

// 낮 웅덩이는 하늘을 비춰 아스팔트보다 은은히 밝게: 알베도를 깎으면 위에서 볼 때 프레넬이 작아 검은 반점이 된다
export const PUDDLE_DAY = { reflection: 1.35, roughness: 0.12, albedo: 0.8, grain: 0.1 } as const;
const DAY_WET_GATE = [0.62, 0.95] as const; // 맑은 날도 wetness가 0.55(WETNESS.dry)라 낮 웅덩이는 실제 비에서만

const DAY_DRY_ROUGH = 0.92;

// data는 도시 워커가 미리 만든 puddleData를 넘겨받는 자리
export function puddleTexture(
  seed = 2077,
  data = puddleData(seed, PUDDLE_SIZE),
): THREE.DataTexture {
  const N = PUDDLE_SIZE;
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

// 바닥 무늬용 정점 속성. 도로와 보도는 네 점짜리 사각형(첫 변이 진행 방향)만 쌓은 메시라 사각형에서 방향과 폭을 되찾는다.
// 도로의 aLane = 방향 x, z(×32767), 가운데에서 옆으로 cm, 반폭 cm. 보도의 aLane = 판의 네 변까지 거리(edgeSpan.ts). 법선을 Int8로 줄여 정점 크기는 그대로다
const WRAP = 24; // m, 판석(0.6 × 0.3)과 짙은 줄(3)의 공배수

// 변 거리가 없는 보도 조각은 첫 변을 판석 방향으로 삼고, 세계 좌표에서 이어지는 무늬만 준다
function walkSpan(
  at: (i: number) => number,
  edge: ArrayLike<number>,
  lane: Int16Array,
  v: number,
  top: boolean,
): void {
  const o = v * 3;
  const unit = (m: number): number => Math.min(32767, Math.round(m / EDGE_UNIT));
  if (!top || (edge[v * 4] as number) >= 0) {
    for (let k = 0; k < 16; k++) lane[v * 4 + k] = unit(edge[v * 4 + k] as number);
    return;
  }
  const len = Math.hypot(at(o + 3) - at(o), at(o + 5) - at(o + 2)) || 1;
  const ux = (at(o + 3) - at(o)) / len;
  const uz = (at(o + 5) - at(o + 2)) / len;
  const s = [0, 3, 6, 9].map((k) => at(o + k) * ux + at(o + k + 2) * uz);
  const l = [0, 3, 6, 9].map((k) => at(o + k + 2) * ux - at(o + k) * uz);
  const s0 = Math.floor(Math.min(...s) / WRAP) * WRAP;
  const l0 = Math.floor(Math.min(...l) / WRAP) * WRAP;
  for (let k = 0; k < 4; k++) {
    const q = (v + k) * 4;
    lane[q] = unit(QUIET + 10 + (s[k] as number) - s0);
    lane[q + 1] = unit(QUIET + 100);
    lane[q + 2] = unit(QUIET + 10 + (l[k] as number) - l0);
    lane[q + 3] = unit(QUIET + 100);
  }
}

export function addLanes(geo: THREE.BufferGeometry, road: boolean): void {
  const p = geo.getAttribute('position').array;
  const n = geo.getAttribute('normal').array;
  const count = p.length / 3;
  const lane = new Int16Array(count * 4);
  const nrm = new Int8Array(count * 4);
  const at = (i: number): number => p[i] as number;
  const edge = road ? null : geo.getAttribute('edge').array;
  for (let v = 0; v < count; v++)
    for (let k = 0; k < 3; k++) nrm[v * 4 + k] = Math.round((n[v * 3 + k] as number) * 127);
  for (let v = 0; v + 3 < count; v += 4) {
    if (edge) {
      walkSpan(at, edge, lane, v, (n[v * 3 + 1] as number) > 0.5);
      continue;
    }
    const o = v * 3;
    const dx = at(o + 3) - at(o);
    const dz = at(o + 5) - at(o + 2);
    const len = Math.hypot(dx, dz);
    if (len < 1e-3) continue; // 접힌 삼각형은 무늬 없이 둔다
    const ux = dx / len;
    const uz = dz / len;
    const half = ((at(o + 9) - at(o)) * -uz + (at(o + 11) - at(o + 2)) * ux) / 2;
    for (let k = 0; k < 4; k++) {
      const q = (v + k) * 4;
      lane[q] = Math.round(ux * 32767);
      lane[q + 1] = Math.round(uz * 32767);
      lane[q + 2] = Math.round((k < 2 ? -half : half) * 100);
      lane[q + 3] = Math.min(32767, Math.round(Math.abs(half) * 100));
    }
  }
  geo.deleteAttribute('edge');
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 4, true));
  geo.setAttribute('aLane', new THREE.BufferAttribute(lane, 4));
}

// 무늬는 모두 픽셀 폭으로 적분해(wLine) 멀리서 자글거리지 않는다
const PATTERN = /* glsl */ `
float wHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float wInt(float x, float a) { return floor(x) * a + min(fract(x), a); }
float wLine(float x, float w, float a) {
  w = max(w, 1e-4);
  return (wInt(x + 0.5 * w, a) - wInt(x - 0.5 * w, a)) / w;
}
`;

// 칸마다 빗방울 하나가 떨어져 퍼지는 동심원의 기울기
const RIPPLE = /* glsl */ `
vec2 wRing(vec2 p, float phase) {
  vec2 id = floor(p);
  float h = wHash(id);
  float beat = uTime * (0.9 + 0.5 * h) + h * 7.0 + phase;
  float t = fract(beat);
  float turn = fract(floor(beat) * 0.618);
  vec2 d = fract(p) - 0.5 - 0.3 * (vec2(fract(h * 17.0 + turn), fract(h * 31.0 + turn * 3.0)) - 0.5);
  float r = max(length(d), 1e-3);
  float w = (r - 0.34 * t) / 0.05;
  return d / r * sin(w * 2.5) * exp(-w * w) * (1.0 - t);
}
`;

const WALK = /* glsl */ `
vec2 gw = fwidth(vEdge.xz); // 분기 안에서는 미분이 정의되지 않는다
if (vEdge.x > -0.5) {
  vec4 quiet = step(QUIET, vEdge);
  vec4 ed = vEdge - QUIET * quiet;
  float near = min(min(ed.x, ed.y), min(ed.z, ed.w));
  vec2 g = ed.xz / vec2(0.6, 0.3); // 0.6 × 0.3 m 판석, 한 줄씩 반 칸 어긋난다
  vec2 pw = gw / vec2(0.6, 0.3);
  float row = floor(g.y);
  g.x += 0.5 * mod(row, 2.0);
  float joint = max(wLine(g.x, pw.x, 0.02), wLine(g.y, pw.y, 0.04));
  float tone = wHash(vec2(floor(g.x), row)) - 0.5;
  float seen = 1.0 - smoothstep(0.4, 1.4, max(pw.x, pw.y));
  float course = wLine(ed.z / 3.0, gw.y / 3.0, 0.1); // 3 m마다 짙은 줄
  float e = max(gw.x, gw.y) + 0.003;
  bool sideX = min(ed.x, ed.y) < min(ed.z, ed.w);
  float run = sideX ? ed.z : ed.x; // 가까운 변을 따라간 거리
  float runW = sideX ? gw.y : gw.x;
  float curb = 1.0 - smoothstep(0.2 - e, 0.2 + e, near);
  vec3 paver = diffuseColor.rgb * (1.0 + 0.3 * tone * seen) * (1.0 - 0.5 * joint) * (1.0 - 0.28 * course) * (0.8 + 0.4 * wWide);
  vec3 stone = vec3(0.085, 0.087, 0.084) * (0.8 + 0.4 * wGrain) * (1.0 - 0.6 * wLine(run, runW, 0.02)); // 1 m 화강석
  diffuseColor.rgb = mix(paver, stone, curb);
  vec4 busy = ed + 1000.0 * quiet;
  float t = min(min(busy.x, busy.y), min(busy.z, busy.w)) - 1.0;
  float strip = smoothstep(-e, e, t) * (1.0 - smoothstep(0.3 - e, 0.3 + e, t)) * step(1.0, near + e); // 연석에서 1 m, 폭 0.3 m 점자블록
  if (strip > 0.0) {
    float bars = wLine(t / 0.075, e / 0.075, 0.45);
    float gap = wLine(run / 0.3, runW / 0.3, 0.05);
    vec3 yellow = vec3(0.21, 0.14, 0.03) * (0.72 + 0.4 * bars) * (1.0 - 0.45 * gap) * (0.7 + 0.5 * wGrain);
    diffuseColor.rgb = mix(diffuseColor.rgb, yellow, strip * min(1.0, 0.3 / e));
  }
  wRough += (0.12 * tone * seen + 0.1 * joint) * (1.0 - curb);
}`.replace(/QUIET/g, QUIET.toFixed(1));

const ROADWAY = /* glsl */ `
float paint = smoothstep(0.1, 0.18, diffuseColor.r);
float pave = step(0.022, diffuseColor.r) * step(diffuseColor.r, 0.1); // 대로 띠의 판석(ROAD.band)
float worn = smoothstep(0.42, 0.66, 0.5 * wGrain + 0.5 * wWide);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.03), paint * (0.1 + 0.6 * worn)); // 닳은 페인트
vec2 q = vLane.xy;
vec2 qw = fwidth(q);
float wStone = texture2D(uPuddle, vWXZ / 0.9).g; // 미분이 필요해 분기 밖에서 읽는다
float wStain = texture2D(uPuddle, vWXZ.yx / 27.0, 2.0).r;
if (pave > 0.5) {
  vec2 g = q / vec2(0.8, 0.4);
  vec2 gw = qw / vec2(0.8, 0.4);
  float row = floor(g.y);
  g.x += 0.5 * mod(row, 2.0);
  float joint = max(wLine(g.x, gw.x, 0.02), wLine(g.y, gw.y, 0.04));
  float tone = (wHash(vec2(floor(g.x), row)) - 0.5) * (1.0 - smoothstep(0.4, 1.4, max(gw.x, gw.y)));
  diffuseColor.rgb *= (1.0 + 0.35 * tone) * (1.0 - 0.5 * joint) * (0.8 + 0.4 * wWide);
} else if (vLane.z > 1.2 && paint < 0.5) {
  float hw = vLane.z;
  float day = 1.0 - 0.6 * uNight;
  float stone = smoothstep(0.52, 0.72, wStone); // 골재 알갱이. 멀어지면 밉맵이 고르게 편다
  diffuseColor.rgb *= 1.0 + day * (1.5 * stone + 0.9 * (wGrain - 0.5) - 0.22 * wStain);
  float e = max(qw.x, qw.y) + 0.004;
  float n = max(1.0, floor((hw - 0.7) / 3.2));
  float lw = (hw - 0.7) / n;
  float lane = clamp(floor((abs(q.y) - 0.2) / lw), 0.0, n - 1.0);
  float mid = sign(q.y) * (0.2 + (lane + 0.5) * lw);
  if (hw > 2.7) {
    float t = (abs(q.y - mid) - 0.85) / 0.32;
    float track = exp(-t * t) * (0.45 + 0.55 * smoothstep(0.38, 0.62, wWide)); // 바퀴 자국: 매끈하고 조금 어둡다
    diffuseColor.rgb *= 1.0 - 0.34 * day * track;
    wRough -= 0.1 * track;
  } else {
    diffuseColor.rgb *= 1.0 - 0.45 * wLine(q.x / 4.0, qw.x / 4.0, 0.006); // 골목 콘크리트 줄눈
  }
  float fine = 1.0 - smoothstep(0.35, 0.5, e); // 픽셀이 0.5 m를 넘게 덮으면 금과 맨홀은 보이지 않는다
  float broad = 1.0 - smoothstep(1.0, 1.4, e);
  if (broad > 0.0) {
  vec2 c = vec2(floor(q.x / 17.0), sign(q.y) * (lane + 1.0) + hw);
  float h = wHash(c);
  float h2 = wHash(c + 3.7);
  vec2 d = abs(vec2((fract(q.x / 17.0) - 0.5) * 17.0, q.y - mid - (h2 - 0.5) * 0.8)) - vec2(1.0 + 3.5 * h2, 0.5 + 0.9 * wHash(c + 9.1));
  float box = max(d.x, d.y);
  float has = step(h, 0.4) * broad;
  float patchy = has * (1.0 - smoothstep(-e, e, box));
  float seam = has * (1.0 - smoothstep(0.03, 0.03 + e, abs(box))) * min(1.0, 0.06 / e);
  diffuseColor.rgb *= mix(1.0, h2 > 0.5 ? 0.68 : 1.35, patchy) * (1.0 - 0.45 * seam); // 보수 자국과 이음 타르
  if (fine > 0.0) {
  float bend = 0.14 * sin(q.x * 0.9 + h * 40.0) + 0.05 * sin(q.x * 2.7 + h2 * 9.0) + 0.1 * (wGrain - 0.5);
  float crack = step(0.5, h) * (1.0 - smoothstep(0.02, 0.02 + e, abs(q.y - mid - 1.5 * (h2 - 0.5) - bend))) * min(1.0, 0.05 / e);
  diffuseColor.rgb *= 1.0 - 0.5 * day * crack * fine; // 타르로 메운 금
  vec2 mc = vec2(floor(q.x / 23.0), hw);
  vec2 m = vec2((fract(q.x / 23.0) - 0.2 - 0.6 * wHash(mc)) * 23.0, q.y - (wHash(mc + 5.3) - 0.5) * hw);
  float r = length(m);
  if (r < 0.6) {
    float lid = fine * (1.0 - smoothstep(0.33, 0.33 + e, r));
    float rim = lid * smoothstep(0.29 - e, 0.29, r);
    float grip = wLine(m.x / 0.07, qw.x / 0.07, 0.5) * wLine(m.y / 0.07, qw.y / 0.07, 0.5);
    float collar = fine * (1.0 - smoothstep(0.42, 0.42 + e, r));
    diffuseColor.rgb = mix(diffuseColor.rgb * (1.0 - 0.35 * collar), vec3(0.05) * (0.7 + 0.8 * grip - 0.5 * rim), lid);
    wRough -= 0.2 * lid;
  }
  }
  }
}`;

// 겹친 면이 같은 높이면 무늬가 깜박인다: 넓은 면을 몇 mm 띄운다
const ROAD_VERTEX = /* glsl */ `
vec2 laneDir = aLane.xy / 32767.0;
vLane = aLane.xzw * 0.01;
if (vLane.z > 1.0) transformed.y += 0.0004 * min(vLane.z, 10.0) + 0.002 * abs(laneDir.x);
transformed.y += 0.01 * step(0.022, color.g) * step(color.g, 0.08); // 차도와 같은 면에 깐 색 바닥(ROAD.band, service)`;

const WALK_VERTEX = /* glsl */ `
vEdge = aLane * ${EDGE_UNIT};
if (vEdge.x > -0.5) {
  vec4 size = vEdge - QUIET * step(QUIET, vEdge);
  transformed.y += 0.0002 * min(min(size.x + size.y, size.z + size.w), 20.0);
}`.replace(/QUIET/g, QUIET.toFixed(1));

export interface WetUniforms {
  uWet: { value: number };
  uNight: { value: number };
  uPuddle: { value: THREE.Texture };
  uRain: { value: number };
  uTime: { value: number };
}

export function createWetMaterial(
  name: string,
  puddle: THREE.Texture,
  wet: WetUniforms['uWet'],
  night: WetUniforms['uNight'],
  dryRough: number,
  rain: Pick<WetUniforms, 'uRain' | 'uTime'>,
): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: dryRough,
    metalness: 0,
  });
  m.name = name;
  const road = name === 'road';
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uWet = wet;
    shader.uniforms.uNight = night;
    shader.uniforms.uPuddle = { value: puddle };
    shader.uniforms.uRain = rain.uRain;
    shader.uniforms.uTime = rain.uTime;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec4 aLane;\nvarying vec2 vWXZ;\nvarying vec3 vLane;\nvarying vec4 vEdge;',
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
${road ? ROAD_VERTEX : WALK_VERTEX}
        vWXZ = (modelMatrix * vec4(transformed, 1.0)).xz;
        ${road ? 'vLane.x = dot(vWXZ, laneDir);' : ''}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vWXZ;
        varying ${road ? 'vec3 vLane' : 'vec4 vEdge'};
        uniform float uWet;
        uniform float uNight;
        uniform sampler2D uPuddle;
        float wPud;
        uniform float uRain;
        uniform float uTime;
        float wFilm;
        float wGrain;
        float wRough = 0.0;
        ${PATTERN}
        ${RIPPLE}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float gate = mix(smoothstep(${DAY_WET_GATE[0].toFixed(2)}, ${DAY_WET_GATE[1].toFixed(2)}, uWet), smoothstep(0.15, 0.6, uWet), uNight);
        wPud = 0.0;
        if (gate > 0.0) { // uniform만 보는 분기라 안에서 텍스처를 읽어도 미분이 정의된다
          wPud = smoothstep(0.08, 0.95, texture2D(uPuddle, vWXZ / 32.0, 3.0).r) * gate; // 시선 방향으로 여러 번 읽으면 같은 웅덩이가 줄무늬로 겹쳐 찍힌다
          if (uNight < 1.0) {
            vec2 rw = mat2(0.8, -0.6, 0.6, 0.8) * vWXZ / 61.0;
            float patchy = smoothstep(0.02, 0.15, texture2D(uPuddle, rw, 4.0).r); // 32 m 반복을 깨는 낮 전용 덩이
            wPud *= mix(patchy, 1.0, uNight);
          }
        }
        wGrain = texture2D(uPuddle, vWXZ / 3.0).g;
        float wWide = texture2D(uPuddle, vWXZ / 19.0).g;
        ${road ? ROADWAY : WALK}
        float gAmp = mix(${PUDDLE_DAY.grain.toFixed(2)}, 0.3, uNight);
        wFilm = smoothstep(${DAY_WET_GATE[0].toFixed(2)}, ${DAY_WET_GATE[1].toFixed(2)}, uWet) * (1.0 - uNight);
        diffuseColor.rgb *= 1.0 - 0.38 * wFilm; // 비 오는 낮에는 웅덩이가 아닌 곳도 물을 먹어 짙다
        diffuseColor.rgb *= (1.0 - 0.5 * gAmp + gAmp * wGrain) * mix(1.0, mix(${PUDDLE_DAY.albedo.toFixed(2)}, 0.65, uNight), wPud);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float dryR = ${dryRough.toFixed(2)} + wRough + 0.15 * (wGrain - 0.5);
        float wetR = mix(dryR * mix(0.75, 0.52, wFilm), mix(${PUDDLE_DAY.roughness.toFixed(2)}, 0.1, uNight), wPud);
        float soak = mix(uWet * smoothstep(${DAY_WET_GATE[0].toFixed(2)}, ${DAY_WET_GATE[1].toFixed(2)}, uWet), uWet, uNight);
        roughnessFactor = mix(mix(${DAY_DRY_ROUGH.toFixed(2)} + wRough, dryR, uNight), wetR, soak); // 마른 낮 노면이 매끈하면 해를 마주 볼 때 길 전체가 하얗게 뜬다`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        float rDist = length(vViewPosition);
        if (uRain > 0.05 && wPud > 0.05 && rDist < 45.0) {
          vec2 slope = wRing(vWXZ / 0.55, 0.0) + wRing(vWXZ / 0.8 + 7.3, 0.5);
          slope *= 0.14 * uRain * wPud * (1.0 - smoothstep(15.0, 45.0, rDist));
          normal = normalize(normal + (viewMatrix * vec4(slope.x, 0.0, slope.y, 0.0)).xyz);
        }`,
      )
      .replace(
        '#include <lights_fragment_maps>',
        `#include <lights_fragment_maps>
        float rLum = dot(radiance, vec3(0.299, 0.587, 0.114));
        radiance = mix(radiance, mix(vec3(rLum), radiance, 0.5), wPud * uNight);
        float pGain = mix(${PUDDLE_DAY.reflection.toFixed(2)}, 1.0 + ${PUDDLE_REFLECTION.toFixed(2)} * uWet, uNight);
        radiance *= mix(1.0, pGain, wPud);`,
      );
  };
  m.customProgramCacheKey = () => `hangang-wet-v13-${name}`;
  return m;
}
