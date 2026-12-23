import { VALUE_NOISE_GLSL } from '../core/shaders/glsl';
import * as THREE from 'three';
import { TERRAIN_COLORS } from '../core/palette';
import { LAYOUT, RIVER, terrainHeight } from '../city/layout';
import type { Env } from '../core/types';
import { LAKE_ISLAND_LIFT } from './lake';
import type { Rim } from './rim';
import { BANK_UNIT, DROPS, RIVER_MAP, SHORE_REACH, WAVE_RANGE } from './riverMapSpec';
import { buildWaterGeometry } from './waterGeometry';

// 물결은 미리 만든 기울기 무늬(waveTile)를 크기와 방향을 달리해 세 번 읽는다. 멀어서 뭉개진 기울기는 분산(gVar)으로 넘겨 거칠기가 된다
const waterPars = (bridges: number): string => /* glsl */ `
uniform float uTime;
uniform float uRain;
uniform sampler2D uRiverMap;
uniform sampler2D uBank;
uniform sampler2D uWaves;
uniform sampler2D uDrops;
uniform vec4 uBridge[${bridges}];
uniform vec4 uBridgeDim[${bridges}];
uniform vec3 uWaterAnti;
uniform vec3 uWaterSun;
varying vec2 vWaterXZ;
vec2 gSlope;
float gVar;
float gPx;
float gShore;
float gWake;
${VALUE_NOISE_GLSL}
vec2 riverMap(vec2 p) {
  vec2 m = texture2D(uRiverMap, (p - vec2(${RIVER_MAP.x0.toFixed(1)}, ${RIVER_MAP.z0.toFixed(1)})) / vec2(${(RIVER_MAP.w * RIVER_MAP.cell).toFixed(1)}, ${(RIVER_MAP.h * RIVER_MAP.cell).toFixed(1)})).rg;
  return vec2(${SHORE_REACH.toFixed(1)} * (1.0 - sqrt(clamp(2.0 - 2.0 * m.r, 0.0, 1.0))), m.g);
}
vec3 waves(vec2 p) {
  return texture2D(uWaves, p).rgb * ${(2 * WAVE_RANGE).toFixed(1)} - ${WAVE_RANGE.toFixed(1)};
}
float smudge(float tile) {
  return smoothstep(0.02, 0.16, gPx / tile);
}
vec2 ring(vec2 q) {
  vec2 c = floor(q);
  float tt = uTime * 1.1 + texture2D(uDrops, (c + 0.5) / ${DROPS.toFixed(1)}).b;
  float n = floor(tt);
  float f = tt - n;
  vec2 r = q - c - 0.3 - 0.4 * texture2D(uDrops, (c + n * vec2(3.0, 5.0) + 0.5) / ${DROPS.toFixed(1)}).rg;
  float l = length(r);
  float x = clamp((l - f * 0.3) * 14.0, -1.0, 1.0);
  return r / max(l, 1e-3) * (2.0 * x * (1.0 - x * x) * (1.0 - f));
}
`;

const WATER_NORMAL = /* glsl */ `
#include <normal_fragment_maps>
{
  float scale = mix(1.0, 2.2, vLake); // 호수는 잔물결을 잘게
  vec2 p = vWaterXZ * scale;
  vec2 wx = dFdx(p);
  vec2 wy = dFdy(p);
  gPx = max(length(wx), length(wy));
  gSlope = vec2(0.0);
  gVar = 0.0004;
  vec2 m = riverMap(vWaterXZ);
  gShore = mix(m.x, ${SHORE_REACH.toFixed(1)}, vLake);
  gWake = m.y * (1.0 - vLake);
  float steep = 0.045 * mix(1.0, 0.45, vLake) * (1.0 + 1.1 * gWake) * (1.0 + 0.25 * uRain);
  vec2 q = p + vec2(uTime * 0.7, 0.0); // 한강은 서쪽으로 흐른다
  float big = (1.0 - smoothstep(0.8, 3.0, gPx)) * (1.0 + 0.25 * waves(vWaterXZ * vec2(0.0011, 0.0023) + uTime * 0.002).b); // 바람결. 멀리서는 무늬가 되풀이돼 보여 끈다
  vec2 a = waves(q / 57.0 + vec2(uTime * 0.012, uTime * 0.004)).rg;
  vec2 b = waves(mat2(0.8, 0.6, -0.6, 0.8) * q / 19.3 - vec2(uTime * 0.021, uTime * 0.008)).rg;
  vec2 c = waves(mat2(0.6, -0.8, 0.8, 0.6) * q / 6.7 + vec2(uTime * 0.05, -uTime * 0.03)).rg;
  gSlope = steep * (big * a + mat2(0.8, -0.6, 0.6, 0.8) * b + 0.8 * (mat2(0.6, 0.8, -0.8, 0.6) * c));
  gVar += 0.5 * steep * steep * (smudge(57.0) + smudge(19.3) + 0.64 * smudge(6.7));
  float lap = (1.0 - vLake) * smoothstep(0.0, 1.0, gShore) * exp(-gShore * 0.35) * (1.0 - smoothstep(0.6, 1.8, gPx));
  if (lap > 0.02) {
    vec2 toward = vec2(riverMap(vWaterXZ + vec2(2.0, 0.0)).x, riverMap(vWaterXZ + vec2(0.0, 2.0)).x) - m.x;
    gSlope += toward * 0.5 * sin(gShore * 2.4 + uTime * 1.6) * lap * 0.05; // 물가와 부두에 부딪혀 돌아오는 잔물결
  }
  float drops = uRain * (1.0 - smoothstep(0.08, 0.3, gPx));
  if (drops > 0.0) gSlope += (ring(vWaterXZ * 0.45) + ring(vWaterXZ * 0.75 + 17.3)) * drops * 0.22;
  gVar += 0.004 * uRain * (1.0 - drops);
  roughnessFactor = pow(max(pow(max(roughnessFactor, 0.0), 4.0) + 2.0 * gVar, 0.0), 0.25);
  normal = normalize((viewMatrix * vec4(normalize(vec3(-gSlope.x, 1.0, -gSlope.y)), 0.0)).xyz);
}
`;

const vec3 = (c: readonly number[]): string => `vec3(${c.map((v) => v.toFixed(4)).join(', ')})`;
const LAKE_WARM = [0.024, 0.015, 0.008] as const; // 선형, 블룸 문턱보다 훨씬 아래
const LAKE_LAMP = [1.0, 0.56, 0.24] as const; // 선형, 물가 가로등과 성 조명 반사색

// 물결이 있을 때만: 물가 띠의 가로등 반사는 카메라 쪽으로 늘어진 줄무늬, 성은 반사 광선이 성 기둥에 닿는 높이의 조명.
// 성 치수는 buildings/lakeside.ts castle()과 맞춘다(몸체 반폭 6.5 m, 높이 12, 가운데 탑 20, 첨탑 29)
const LAKE_LIGHTS = /* glsl */ `
if (vLake > 0.5 && uNight > 0.01) {
  vec2 fwdL = -viewW.xz / max(length(viewW.xz), 1e-3);
  vec2 acrossL = vec2(-fwdL.y, fwdL.x);
  float a = dot(vWaterXZ, acrossL) + dot(normalW.xz, acrossL) * 40.0; // 잔물결 기울기만큼 줄을 옆으로 흔든다
  float b = dot(vWaterXZ, fwdL);
  float n = vnoise(vec2(a * 0.07, b * 0.025 + uTime * 0.05)) * 0.65 + vnoise(vec2(a * 0.16, b * 0.05 - uTime * 0.08)) * 0.35;
  float band = 1.0 - smoothstep(0.0, 0.7, vShore);
  float lamps = band * (0.12 + 1.3 * smoothstep(0.35, 0.95, n)); // 가로 주파수를 낮추고 문턱을 넓혀 빗살 대신 물결 따라 늘어진 띠
  vec2 d2 = rd.xz;
  vec2 rel = uLakeCastle.xz - vWaterXZ;
  float s = dot(rel, d2) / max(dot(d2, d2), 1e-5);
  float hy = s * rd.y - (uLakeCastle.y - uLakeWaterY);
  float miss = length(vWaterXZ + d2 * s - uLakeCastle.xz);
  float r = hy < 12.0 ? 6.5 : (hy < 20.0 ? 2.7 : 3.3 * max(0.0, 1.0 - (hy - 20.0) / 9.0));
  float body = step(0.0, s) * step(0.0, hy) * step(hy, 29.0) * (1.0 - smoothstep(r - 0.5, r + 1.5, miss));
  float b1 = (hy - 9.5) / 1.2;
  float b2 = hy - 15.5;
  float glowH = 0.9 * exp(-max(hy, 0.0) / 4.0) + 0.7 * exp(-b1 * b1) + 0.9 * exp(-b2 * b2) + 0.12;
  float castle = body * glowH * uLakeCastle.w;
  reflectedLight.indirectSpecular += ${vec3(LAKE_LAMP)} * uNight * (lamps * 0.04 + castle * 0.35);
}
`;
const BANK_WARM = [1.0, 0.5, 0.2] as const; // 선형, 강변 가로등과 창빛 반사색
const BANK_COOL = [0.1, 0.75, 0.7] as const; // 선형, 강변 네온 반사색
const BODY_DAY = [0.05, 0.094, 0.086] as const; // 선형, 낮 물빛이 하늘빛에서 가져오는 비율
const NIGHT_BODY = [0.01, 0.034, 0.04] as const; // 선형, 밤에 내려다본 물빛. 반사는 수직에서 모두 꺼져 이것이 없으면 화면이 통째로 검다
const FOAM = 0.3; // 물거품이 하늘빛을 되돌리는 비율
const SUN_KNEE = 0.6; // 선형, 낮 햇빛 반사가 다가가는 상한. 이보다 크면 블룸이 강을 덮는다

// 반사 광선이 닿는 다리(uBridge: 북쪽 끝 xz, 남쪽 끝 xz, uBridgeDim: 상판 높이, 구조물 꼭대기, 반폭, 경간 수, 모두 수면 위 m)와
// 강변 건물(uBank)을 실제 배치에서 찾아 낮에는 그늘로, 밤에는 불빛으로 비춘다.
// 강변 자리는 vShore(강을 가로지르는 0..1)의 월드 기울기로 구한다. 섬 둘레 물은 기울기가 0이라 꺼진다.
// 한 픽셀에 강변이 여러 m 들어오면(blur) 불빛이 점으로 튀므로 평균 밝기로 바꾼다.
const RIVER_MIRROR = /* glsl */ `
  float shade = 0.0;
  vec3 lights = vec3(0.0);
  if (vLake < 0.5) {
    vec2 wx = dFdx(vWaterXZ);
    vec2 wy = dFdy(vWaterXZ);
    float sx = dFdx(vShore);
    float sy = dFdy(vShore);
    float det = wx.x * wy.y - wx.y * wy.x;
    vec2 grad = vec2(sx * wy.y - sy * wx.y, sy * wx.x - sx * wy.x) / (abs(det) < 1e-8 ? 1e-8 : det);
    vec2 fwd = -viewW.xz / max(length(viewW.xz), 1e-3);
    vec2 side = vec2(-fwd.y, fwd.x);
    vec2 g = fwd * dot(gSlope, fwd) + side * dot(gSlope, side) * 0.35; // 옆 흔들림을 줄여 세로로 늘어지게
    vec3 rr = reflect(-viewW, normalize(vec3(-g.x, 1.0, -g.y)));
    float rl = max(length(rr.xz), 1e-3);
    vec2 dir = rr.xz / rl;
    float rise = max(rr.y, 0.0) / rl;
    float loose = 2.0 * sqrt(gVar);
    float rate = dot(grad, dir);
    float reach = (rate > 0.0 ? 1.0 - vShore : vShore) / max(abs(rate), 1e-5);
    vec2 hit = vWaterXZ + dir * reach;
    float blur = max(length(dFdx(hit)), length(dFdy(hit)));
    vec2 bank = texture2D(uBank, vec2(hit.x / ${(-2 * RIVER_MAP.x0).toFixed(1)} + 0.5, rate > 0.0 ? 0.75 : 0.25)).rg * ${(255 * BANK_UNIT).toFixed(1)};
    bank.x = max(bank.x, 11.0); // 건물이 없어도 둑과 나무가 있다
    float far = reach + max(bank.y, 20.0);
    float softB = 3.0 + far * loose;
    shade = 0.75 * (1.0 - smoothstep(900.0, 1500.0, reach)) * (1.0 - smoothstep(bank.x - softB, bank.x + softB, far * rise));
    if (uNight > 0.0) {
      float lamp = mix(smoothstep(0.55, 0.85, vnoise(hit * 0.17)), 0.2, smoothstep(2.0, 9.0, blur));
      vec3 tint = mix(${vec3(BANK_WARM)}, ${vec3(BANK_COOL)}, smoothstep(0.42, 0.62, vnoise(hit * 0.02 + 9.0)));
      lights = tint * lamp * exp(-reach * rise / 30.0) * 1.4 * smoothstep(8.0, 90.0, reach);
    }
    vec2 ids = texelFetch(uRiverMap, clamp(ivec2((vWaterXZ - vec2(${RIVER_MAP.x0.toFixed(1)}, ${RIVER_MAP.z0.toFixed(1)})) / ${RIVER_MAP.cell.toFixed(1)}), ivec2(0), ivec2(${RIVER_MAP.w - 1}, ${RIVER_MAP.h - 1})), 0).ba;
    int id = int((dir.x > 0.0 ? ids.x : ids.y) * 255.0 + 0.5) - 1;
    if (id >= 0) {
      vec4 ends = uBridge[id];
      vec4 dim = uBridgeDim[id];
      vec2 w = ends.xy - vWaterXZ;
      vec2 e = ends.zw - ends.xy;
      float den = dir.x * e.y - dir.y * e.x;
      if (abs(den) < 1e-3) den = 1e-3;
      float s = (w.x * e.y - w.y * e.x) / den;
      float u = (w.x * dir.y - w.y * dir.x) / den;
      float len = length(e);
      float half_ = dim.z * len / max(abs(den), 0.3 * len);
      float y0 = max(s - half_, 0.0) * rise;
      float y1 = max(s + half_, 0.0) * rise;
      float soft_ = 0.5 + max(s, 0.0) * loose;
      float deck = smoothstep(dim.x - 3.0 - soft_, dim.x - 3.0 + soft_, y1) * (1.0 - smoothstep(dim.x + 1.0 - soft_, dim.x + 1.0 + soft_, y0));
      float top = 0.3 * smoothstep(dim.x - soft_, dim.x + soft_, y1) * (1.0 - smoothstep(dim.y - soft_, dim.y + soft_, y0));
      float cell = u * dim.w;
      float post = (0.5 - abs(fract(cell) - 0.5)) * len / dim.w;
      float legs = step(0.5, cell) * step(cell, dim.w - 0.5) * (1.0 - smoothstep(1.5, 2.5 + soft_, post)) * (1.0 - smoothstep(dim.x - soft_, dim.x + soft_, y0));
      float fade = step(-half_, s) * (1.0 - smoothstep(500.0, 1000.0, s)) * smoothstep(0.0, 0.06, u) * (1.0 - smoothstep(0.94, 1.0, u));
      shade = max(shade, fade * max(max(deck, legs) * 0.85, top));
      float hl = (max(s, 0.0) * rise - dim.x - 4.0) / (3.0 + soft_);
      float bulbs = mix(pow(max(0.5 + 0.5 * cos(u * len * 0.2094), 0.0), 6.0), 0.31, smoothstep(5.0, 14.0, gPx + max(s, 0.0) * 0.01));
      lights += ${vec3(BANK_WARM)} * bulbs * exp(-hl * hl) * fade * 1.1 * step(0.0, s);
    }
  }`;

// 밤에는 달 하이라이트가 흰 반짝임으로 깨져 줄인다. 색조를 지키려 가장 밝은 채널 기준으로 자른다.
const waterLight = (rich: boolean): string => /* glsl */ `
#include <lights_fragment_end>
{
  vec3 ds = reflectedLight.directSpecular * mix(1.0, 0.2, uNight);
  float peak = max(max(ds.r, ds.g), max(ds.b, 1e-4));
  float sunKnee = ${SUN_KNEE.toFixed(2)} / (${SUN_KNEE.toFixed(2)} + peak); // 햇빛이 한 덩어리로 날아가지 않게 누른다
  reflectedLight.directSpecular = ds * mix(sunKnee, min(1.0, 0.03 / peak), uNight);
  reflectedLight.indirectSpecular *= mix(1.0, mix(${rich ? '0.5' : '2.0'}, 0.6, vLake), uNight); // 환경맵 네온은 광원 자리와 맞지 않아 얼룩진 판처럼 번진다
  vec3 viewW = transformDirectionByInverseViewMatrix(geometryViewDir, viewMatrix);
  vec3 normalW = transformDirectionByInverseViewMatrix(geometryNormal, viewMatrix);
  float day = 1.0 - uNight;
  float nv = clamp(dot(normalW, viewW), 0.0, 1.0);
  vec3 rd = reflect(-viewW, normalW);
  ${
    rich
      ? `float sig = sqrt(gVar);
  float fr = 0.02 + 0.98 * pow(max(1.0 - nv, 0.0), 5.0 * exp(-2.69 * sig)) / (1.0 + 22.7 * pow(max(sig, 0.0), 1.5)); // 거친 수면은 낮은 각에서도 다 비추지 않는다
  float up = abs(rd.y) + 0.5 * sig;
  float sunSide = 0.5 + 0.5 * dot(rd.xz, uWaterSun.xz) / max(length(rd.xz) * length(uWaterSun.xz), 1e-3);
  vec3 low = mix(uWaterAnti, uWaterHorizon, smoothstep(0.0, 1.0, sunSide));
  ${RIVER_MIRROR}
  vec3 sky = mix(low, uWaterZenith, 1.0 - exp(-up * 3.2));
  vec3 amb = mix(uWaterHorizon, uWaterZenith, 0.5);
  amb = mix(vec3(dot(amb, vec3(0.2126, 0.7152, 0.0722))), amb, 0.6);
  float edge = mix(0.5, 1.0, smoothstep(0.0, 8.0, gShore));
  vec3 body = amb * ${vec3(BODY_DAY)} * edge * (1.0 - 0.35 * shade);
  float foam = 0.0;
  float nearFoam = (1.0 - vLake) * (1.0 - smoothstep(0.7, 2.5, gPx));
  if (nearFoam > 0.0 && (gShore < 4.0 || gWake > 0.0)) {
    float ragged = clamp(0.5 + 0.25 * waves(vWaterXZ / 17.0 + vec2(uTime * 0.02, 0.0)).b, 0.0, 1.0);
    float line = 1.0 - smoothstep(0.25, 0.9, abs(gShore - 0.8 - 1.4 * ragged));
    foam = nearFoam * max(line * (0.35 + 0.65 * ragged), gWake * smoothstep(0.5, 0.85, ragged) * 0.7);
  }
  vec3 daySpec = sky * (1.0 - shade) * fr + low * 0.12 * shade * fr + amb * foam * ${FOAM.toFixed(2)};
  reflectedLight.indirectDiffuse += body * (1.0 - fr) * day;
  reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular * (1.0 - 0.7 * shade), daySpec, day) + (lights * fr + amb * foam * 0.1) * uNight;`
      : `float fr = 0.02 + 0.98 * pow(max(1.0 - nv, 0.0), 5.0);
  vec3 sky = mix(uWaterHorizon, uWaterZenith, 1.0 - exp(-max(rd.y, 0.0) * 3.2));
  reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, sky * fr, day);
  reflectedLight.indirectDiffuse += uWaterHorizon * 0.05 * day;`
  }
  reflectedLight.indirectDiffuse += ${vec3(NIGHT_BODY)} * clamp(0.6 + dot(normalW.xz, vec2(3.0, 4.0)), 0.3, 1.8) * mix(0.3, 1.0, smoothstep(0.4, 0.9, viewW.y)) * uNight;
  #ifdef ENVMAP_TYPE_PMREM
  if (uNight > 0.0) {
    // 위에서 본 밤 도시 불빛: 반사 광선을 패널 고도로 눕힌다. 고도를 sin 0.22까지 묶고 방위를 다시 만들어 수직 광선도 처리한다.
    float h = clamp(rd.y, 0.0, 0.22);
    float lh = length(rd.xz);
    vec2 d = lh > 1e-4 ? rd.xz / lh : vec2(1.0, 0.0);
    vec3 flatRay = vec3(d.x * sqrt(1.0 - h * h), h, d.y * sqrt(1.0 - h * h));
    vec3 city = textureLod(envMap, envMapRotation * flatRay, roughnessToMip(0.3)).rgb * envMapIntensity; // 선명하게 읽으면 패널 사이 하늘만 잡힌다
    float steep = smoothstep(0.3, 0.85, viewW.y) * smoothstep(60.0, 250.0, cameraPosition.y);
    float near = 1.0 - smoothstep(1400.0, 2600.0, length(viewW.xz) * length(vViewPosition)); // 먼 물은 광선이 한 패널에 붙어 줄인다
    float fres = 0.02 + 0.98 * pow(max(1.0 - clamp(viewW.y, 0.0, 1.0), 0.0), 5.0);
    reflectedLight.indirectSpecular += city * steep * near * uNight * (0.15 + 8.0 * fres) * mix(1.0, 0.15, vLake);
  }
  #endif
  // 작은 호수에는 먼 도시 패널 대신 물가 가로등과 성의 따뜻한 빛이 옅게 비친다
  reflectedLight.indirectSpecular += ${vec3(LAKE_WARM)} * vLake * uNight * (0.3 + 4.0 * fr);
  ${rich ? LAKE_LIGHTS : ''}
}
`;

export type WaterEnv = Pick<
  Env,
  'nightFactor' | 'skyColor' | 'horizonColor' | 'horizonAntiColor' | 'sunDirection' | 'rain'
>;

export interface Water {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  update(elapsed: number, env: WaterEnv): void;
  dispose(): void;
}

const MAPS_AFTER = 1; // 초, 첫 프레임을 막지 않게 가장자리와 강변 지도를 늦게 그린다

function texel(...rgba: number[]): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array(rgba), 1, 1);
  t.needsUpdate = true;
  return t;
}

export function createWater(ripples = true, rim?: Rim): Water {
  const geometry = buildWaterGeometry();

  const uTime: THREE.IUniform<number> = { value: 0 };
  const rich = {
    uTime,
    uRain: { value: 0 },
    uRiverMap: { value: texel(255, 0, 0, 0) },
    uBank: { value: texel(0, 0, 0, 0) },
    uWaves: { value: texel(128, 128, 128, 255) },
    uDrops: { value: texel(0, 0, 0, 0) },
    uBridge: { value: LAYOUT.bridges.map((b) => new THREE.Vector4(b.a.x, b.a.z, b.b.x, b.b.z)) },
    uBridgeDim: {
      value: LAYOUT.bridges.map((b) => {
        const deck = b.deckY - RIVER.waterY;
        return new THREE.Vector4(deck, deck + b.structureH, b.width / 2, b.spans);
      }),
    },
    uWaterAnti: { value: new THREE.Color() },
    uWaterSun: { value: new THREE.Vector3(1, 0, 0) },
  };
  const uNight: THREE.IUniform<number> = { value: 1 };
  const uZenith = { value: new THREE.Color() };
  const uHorizon = { value: new THREE.Color() };
  const castleLake = LAYOUT.lakes.find((l) => l.island && l.island.length >= 3);
  const isl = castleLake?.island ?? [];
  const cx = isl.reduce((a, p) => a + p.x, 0) / Math.max(1, isl.length);
  const cz = isl.reduce((a, p) => a + p.z, 0) / Math.max(1, isl.length);
  const uLakeCastle = {
    value: castleLake
      ? new THREE.Vector4(cx, terrainHeight(cx, cz) + LAKE_ISLAND_LIFT, cz, 1)
      : new THREE.Vector4(0, -1e4, 0, 0),
  };
  const uLakeWaterY = { value: castleLake?.waterY ?? 0 };
  const material = new THREE.MeshStandardMaterial({
    name: 'RiverWater',
    color: new THREE.Color().setHex(TERRAIN_COLORS.water),
    roughness: 0.08,
    metalness: 0,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = uNight;
    shader.uniforms.uWaterZenith = uZenith;
    shader.uniforms.uWaterHorizon = uHorizon;
    shader.uniforms.uLakeCastle = uLakeCastle;
    shader.uniforms.uLakeWaterY = uLakeWaterY;
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      '#include <common>\nuniform float uNight;\nuniform vec3 uWaterZenith;\nuniform vec3 uWaterHorizon;\nuniform vec4 uLakeCastle;\nuniform float uLakeWaterY;\nvarying float vLake;\nvarying float vShore;',
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <lights_fragment_end>',
      waterLight(ripples),
    );
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute float aLake;\nattribute float aShore;\nvarying float vLake;\nvarying float vShore;',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvLake = aLake;\nvShore = aShore;',
      );
    rim?.patchShader(shader);
    if (ripples) {
      Object.assign(shader.uniforms, rich);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vWaterXZ;')
        .replace(
          '#include <project_vertex>',
          '#include <project_vertex>\nvWaterXZ = (modelMatrix * vec4(transformed, 1.0)).xz;',
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${waterPars(LAYOUT.bridges.length)}`)
        .replace('#include <normal_fragment_maps>', WATER_NORMAL);
    }
  };
  let mapsAt = 0;
  let disposed = false;
  const loadMaps = async (): Promise<void> => {
    const m = await import('./riverMap');
    const t = await m.riverTextures();
    if (disposed) {
      for (const x of [t.map, t.bank, t.waves, t.drops]) x?.dispose();
      return;
    }
    const put = (u: { value: THREE.DataTexture }, next: THREE.DataTexture | null): void => {
      if (!next) return;
      u.value.dispose();
      u.value = next;
    };
    put(rich.uRiverMap, t.map);
    put(rich.uBank, t.bank);
    put(rich.uWaves, t.waves);
    put(rich.uDrops, t.drops);
  };
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'river-water';
  mesh.receiveShadow = true;
  return {
    mesh,
    update(elapsed, env) {
      uNight.value = env.nightFactor;
      uZenith.value.copy(env.skyColor);
      uHorizon.value.copy(env.horizonColor);
      if (!ripples) return;
      uTime.value = elapsed;
      rich.uRain.value = env.rain;
      rich.uWaterAnti.value.copy(env.horizonAntiColor ?? env.horizonColor);
      rich.uWaterSun.value.copy(env.sunDirection);
      if (mapsAt === 0) mapsAt = elapsed + MAPS_AFTER;
      else if (mapsAt > 0 && elapsed > mapsAt) {
        mapsAt = -1;
        loadMaps().catch(() => undefined); // 없으면 물가 거품과 건물 반사만 빠진다
      }
    },
    dispose() {
      disposed = true;
      rich.uRiverMap.value.dispose();
      rich.uBank.value.dispose();
      rich.uWaves.value.dispose();
      rich.uDrops.value.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}
