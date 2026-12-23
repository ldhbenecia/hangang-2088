import { VALUE_NOISE_GLSL } from '../core/shaders/glsl';
import * as THREE from 'three';
import { TERRAIN_COLORS } from '../core/palette';
import { LAYOUT, terrainHeight } from '../city/layout';
import { LAKE_ISLAND_LIFT } from './lake';
import type { Rim } from './rim';
import { buildWaterGeometry } from './waterGeometry';

const WATER_PARS = /* glsl */ `
uniform float uTime;
varying vec2 vWaterXZ;
${VALUE_NOISE_GLSL}
vec2 wGrad(vec2 p) {
  float e = 0.15;
  float c = vnoise(p);
  return vec2(vnoise(p + vec2(e, 0.0)) - c, vnoise(p + vec2(0.0, e)) - c) / e;
}
`;

const WATER_NORMAL = /* glsl */ `
#include <normal_fragment_maps>
{
  vec2 p = vWaterXZ * mix(vec2(0.6, 1.0), vec2(2.4), vLake); // 호수는 잔물결을 잘게
  float t = uTime;
  vec2 g = wGrad(p * 0.045 + vec2(t * 0.020, t * 0.006))
         + wGrad(p * 0.13 - vec2(t * 0.031, -t * 0.012)) * 0.55
         + wGrad(p * 0.41 + vec2(t * 0.050, t * 0.035)) * 0.3;
  g *= vec2(0.6, 1.0);
  vec2 toCam = vWaterXZ - cameraPosition.xz;
  float dist = length(toCam);
  // 반사광을 세로 줄로 늘인다. 카메라 바로 아래나 수직으로 내려다볼 때는 방향이 돌아 끈다.
  vec2 fwd = toCam / max(dist, 1e-3);
  vec2 across = vec2(-fwd.y, fwd.x);
  vec2 look = -vec2(viewMatrix[0][2], viewMatrix[2][2]);
  float aniso = smoothstep(20.0, 120.0, dist) * smoothstep(0.15, 0.45, length(look));
  g = mix(g, fwd * dot(g, fwd) * 1.6 + across * dot(g, across) * 0.3, aniso);
  float strength = 0.22 / (1.0 + dist / 450.0) * mix(1.0, 0.45, vLake);
  vec3 nW = normalize(vec3(-g.x * strength, 1.0, -g.y * strength));
  normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz);
}
`;

const vec3 = (c: readonly number[]): string => `vec3(${c.map((v) => v.toFixed(4)).join(', ')})`;
const LAKE_WARM = [0.024, 0.015, 0.008] as const; // 선형, 블룸 문턱보다 훨씬 아래
const LAKE_LAMP = [1.0, 0.56, 0.24] as const; // 선형, 물가 가로등과 성 조명 반사색

// 물결이 있을 때만: 물가 띠의 가로등 반사는 카메라 쪽으로 늘어진 줄무늬, 성은 반사 광선이 성 기둥에 닿는 높이의 조명.
// 성 치수는 buildings/lakeside.ts castle()과 맞춘다(몸체 반폭 6.5 m, 높이 12, 가운데 탑 20, 첨탑 29)
const LAKE_LIGHTS = /* glsl */ `
if (vLake > 0.5 && uNight > 0.01) {
  vec2 toCamL = vWaterXZ - cameraPosition.xz;
  vec2 fwdL = toCamL / max(length(toCamL), 1e-3);
  vec2 acrossL = vec2(-fwdL.y, fwdL.x);
  vec3 nWL = transformDirectionByInverseViewMatrix(geometryNormal, viewMatrix);
  float a = dot(vWaterXZ, acrossL) + dot(nWL.xz, acrossL) * 40.0; // 잔물결 기울기만큼 줄을 옆으로 흔든다
  float b = dot(vWaterXZ, fwdL);
  float n = vnoise(vec2(a * 0.07, b * 0.025 + uTime * 0.05)) * 0.65 + vnoise(vec2(a * 0.16, b * 0.05 - uTime * 0.08)) * 0.35;
  float band = 1.0 - smoothstep(0.0, 0.7, vShore);
  float lamps = band * (0.12 + 1.3 * smoothstep(0.35, 0.95, n)); // 가로 주파수를 낮추고 문턱을 넓혀 빗살 대신 물결 따라 늘어진 띠
  vec3 rdL = transformDirectionByInverseViewMatrix(reflect(-geometryViewDir, geometryNormal), viewMatrix);
  vec2 d2 = rdL.xz;
  vec2 rel = uLakeCastle.xz - vWaterXZ;
  float s = dot(rel, d2) / max(dot(d2, d2), 1e-5);
  float hy = s * rdL.y - (uLakeCastle.y - uLakeWaterY);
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
// 밤 강물: 반사 광선이 건너편 강변에 닿는 자리(hit)와 높이(hy, m)를 구해 그 자리의 불빛을 비춘다. 강변에 고정돼 카메라가 돌아도
// 미끄러지지 않는다. grad는 vShore(강을 가로지르는 0..1)의 월드 기울기. 섬 둘레 물은 기울기가 0이라 저절로 꺼진다.
// 한 픽셀에 강변이 여러 m 들어오면(blur) 점으로 튀므로 평균 밝기로 바꾼다.
// 물가 바로 앞(reach가 짧은 곳)은 줄기가 넓은 판으로 번져 줄인다
const RIVER_LIGHTS = /* glsl */ `{
  vec2 wx = dFdx(vWaterXZ);
  vec2 wy = dFdy(vWaterXZ);
  float sx = dFdx(vShore);
  float sy = dFdy(vShore);
  float det = wx.x * wy.y - wx.y * wy.x;
  vec2 grad = vec2(sx * wy.y - sy * wx.y, sy * wx.x - sx * wy.x) / (abs(det) < 1e-8 ? 1e-8 : det);
  vec3 rr = transformDirectionByInverseViewMatrix(reflect(-geometryViewDir, geometryNormal), viewMatrix);
  float rl = max(length(rr.xz), 1e-3);
  vec2 dir = rr.xz / rl;
  float rate = dot(grad, dir);
  float reach = (rate > 0.0 ? 1.0 - vShore : vShore) / max(abs(rate), 1e-5);
  vec2 hit = vWaterXZ + dir * reach;
  float hy = max(reach * rr.y / rl, 0.0);
  float blur = max(length(dFdx(hit)), length(dFdy(hit)));
  float lamp = mix(smoothstep(0.55, 0.85, vnoise(hit * 0.17)), 0.2, smoothstep(2.0, 9.0, blur));
  vec3 tint = mix(${vec3(BANK_WARM)}, ${vec3(BANK_COOL)}, smoothstep(0.5, 0.7, vnoise(hit * 0.02 + 9.0)));
  float nvR = clamp(dot(geometryNormal, geometryViewDir), 0.0, 1.0);
  reflectedLight.indirectSpecular += tint * lamp * exp(-hy / 30.0) * 1.4 * smoothstep(8.0, 90.0, reach) * (0.02 + 0.98 * pow(max(1.0 - nvR, 0.0), 5.0)) * uNight * (1.0 - vLake);
}`;
const SUN_KNEE = 1.1; // 선형, 낮 햇빛 반사가 다가가는 상한. 이보다 크면 블룸이 강을 덮는다
// 픽셀보다 잘아지는 거리에서는 평균값으로 흐려 깜빡이지 않는다
const SUN_SPARKLE = /* glsl */ `{
    vec2 sp = vWaterXZ;
    float n1 = vnoise(sp * vec2(0.22, 0.4) + vec2(uTime * 0.25, uTime * 0.1));
    float n2 = vnoise(sp * vec2(0.6, 1.1) - vec2(uTime * 0.4, -uTime * 0.3));
    float chop = smoothstep(0.42, 0.72, n1 * 0.55 + n2 * 0.45);
    float px = max(length(dFdx(sp)), length(dFdy(sp)));
    sunKnee *= mix(0.12 + 1.1 * chop, 0.4, smoothstep(1.0, 4.0, px));
  }`;
const WATER_DAY_BODY = 0.05; // 낮 강물이 내는 지평선색 비율(선형)
const WATER_NIGHT_BODY = [0.01, 0.034, 0.04] as const; // 선형, 밤에 내려다본 물빛. 반사는 수직에서 모두 꺼져 이것이 없으면 화면이 통째로 검다

// 밤에는 달 하이라이트가 흰 반짝임으로 깨져 줄인다. 색조를 지키려 가장 밝은 채널 기준으로 자른다.
const waterLight = (
  nightLights: string,
  sparkle: string,
  cityMirror: string,
): string => /* glsl */ `
#include <lights_fragment_end>
{
  vec3 ds = reflectedLight.directSpecular * mix(1.0, 0.2, uNight);
  float peak = max(max(ds.r, ds.g), max(ds.b, 1e-4));
  // 낮 햇빛은 무릎 곡선으로 눌러 한 덩어리로 날아가지 않게 하고, 물결 조각으로 깨뜨린다.
  float sunKnee = ${SUN_KNEE.toFixed(2)} / (${SUN_KNEE.toFixed(2)} + peak);
  ${sparkle}
  reflectedLight.directSpecular = ds * mix(sunKnee, min(1.0, 0.03 / peak), uNight);
  reflectedLight.indirectSpecular *= mix(1.0, mix(${cityMirror}, 0.6, vLake), uNight); // 환경맵 네온은 광원 자리와 맞지 않아 얼룩진 판처럼 번진다
  {
    // 낮에는 환경맵의 네온 대신 하늘을 비춘다.
    float day = 1.0 - uNight;
    vec3 rd = transformDirectionByInverseViewMatrix(reflect(-geometryViewDir, geometryNormal), viewMatrix);
    vec3 skyR = mix(uWaterHorizon, uWaterZenith, 1.0 - exp(-max(rd.y, 0.0) * 3.2));
    float nv = clamp(dot(geometryNormal, geometryViewDir), 0.0, 1.0);
    float fr = 0.02 + 0.98 * pow(max(1.0 - nv, 0.0), 5.0);
    reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, skyR * fr, day);
    reflectedLight.indirectDiffuse += uWaterHorizon * ${WATER_DAY_BODY.toFixed(3)} * day;
  }
  {
    vec3 up = transformDirectionByInverseViewMatrix(geometryNormal, viewMatrix);
    float down = smoothstep(0.4, 0.9, transformDirectionByInverseViewMatrix(geometryViewDir, viewMatrix).y);
    float wave = clamp(0.6 + dot(up.xz, vec2(3.0, 4.0)), 0.3, 1.8); // 물결의 기울기로 음영을 준다
    reflectedLight.indirectDiffuse += ${vec3(WATER_NIGHT_BODY)} * wave * down * uNight;
  }
  #ifdef ENVMAP_TYPE_PMREM
  {
    // 위에서 본 밤 도시 불빛: 반사 광선을 패널 고도로 눕힌다.
    vec3 rv = transformDirectionByInverseViewMatrix(reflect(-geometryViewDir, geometryNormal), viewMatrix);
    vec3 look = transformDirectionByInverseViewMatrix(-geometryViewDir, viewMatrix);
    // 고도를 sin 0.22까지 묶고 방위를 다시 만들어 수직 광선도 처리한다.
    float h = clamp(rv.y, 0.0, 0.22);
    float lh = length(rv.xz);
    vec2 d = lh > 1e-4 ? rv.xz / lh : vec2(1.0, 0.0);
    vec3 flatRay = vec3(d.x * sqrt(1.0 - h * h), h, d.y * sqrt(1.0 - h * h));
    // 선명하게 읽으면 패널 사이 하늘만 잡혀 흐리게 읽는다.
    vec3 city = textureLod(envMap, envMapRotation * flatRay, roughnessToMip(0.3)).rgb * envMapIntensity;
    float steep = smoothstep(0.3, 0.85, -look.y) * smoothstep(60.0, 250.0, cameraPosition.y);
    // 멀리서는 잔잔한 물결이 광선을 한 패널에 고정시켜 줄인다.
    float near = 1.0 - smoothstep(1400.0, 2600.0, length(look.xz) * length(vViewPosition));
    float fres = 0.02 + 0.98 * pow(max(1.0 - clamp(-look.y, 0.0, 1.0), 0.0), 5.0);
    reflectedLight.indirectSpecular += city * steep * near * uNight * (0.6 + 8.0 * fres) * mix(1.0, 0.15, vLake);
  }
  #endif
  {
    // 작은 호수에는 먼 도시 패널 대신 물가 가로등과 성의 따뜻한 빛이 옅게 비친다
    float nvL = clamp(dot(geometryNormal, geometryViewDir), 0.0, 1.0);
    float frL = 0.02 + 0.98 * pow(max(1.0 - nvL, 0.0), 5.0);
    reflectedLight.indirectSpecular += ${vec3(LAKE_WARM)} * vLake * uNight * (0.3 + 4.0 * frL);
    ${nightLights}
  }
}
`;

export interface Water {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  update(elapsed: number, night: number, zenith: THREE.Color, horizon: THREE.Color): void;
  dispose(): void;
}

export function createWater(ripples = true, rim?: Rim): Water {
  const geometry = buildWaterGeometry();

  const uTime: THREE.IUniform<number> = { value: 0 };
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
      ripples
        ? waterLight(LAKE_LIGHTS + RIVER_LIGHTS, SUN_SPARKLE, '0.5')
        : waterLight('', '', '2.0'),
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
      shader.uniforms.uTime = uTime;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vWaterXZ;')
        .replace(
          '#include <project_vertex>',
          '#include <project_vertex>\nvWaterXZ = (modelMatrix * vec4(transformed, 1.0)).xz;',
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${WATER_PARS}`)
        .replace('#include <normal_fragment_maps>', WATER_NORMAL);
    }
  };
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'river-water';
  mesh.receiveShadow = true;
  return {
    mesh,
    update(elapsed, night, zenith, horizon) {
      uNight.value = night;
      uZenith.value.copy(zenith);
      uHorizon.value.copy(horizon);
      if (ripples) uTime.value = elapsed;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
