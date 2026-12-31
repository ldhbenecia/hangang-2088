import * as THREE from 'three';
import { fillColorOrNight, linearRgb } from '../../core/color';
import { applyEmissiveFog, FAR_EMISSIVE_GLSL } from '../../core/shaders/emissiveFog';
import { HASH12_GLSL } from '../../core/shaders/glsl';
import type { Env } from '../../core/types';
import { materialGlsl } from '../../materials/glsl';
import { WALL } from '../../materials/layers';
import { bindMaterial, type MaterialUniforms } from '../../materials/uniforms';
import type { FutureMesh } from './mesh';
import { HUE, hueHex, NIGHT_ONLY, SKIN } from './skin';

const VERT = /* glsl */ `
attribute vec2 aFace;
attribute vec4 aSkin;
uniform float uNight;
uniform float uEdge;
varying vec2 vFace;
flat varying vec4 vSkin;
varying float vUp;
vec3 futureLinear(vec3 c) {
  return mix(c / 12.92, pow(max((c + 0.055) / 1.055, vec3(0.0)), vec3(2.4)), step(0.04045, c));
}
`;

const FRAG = /* glsl */ `
varying vec2 vFace;
flat varying vec4 vSkin;
varying float vUp;
uniform float uLit;
uniform float uNight;
uniform float uNeon;
uniform float uPower;
uniform float uTime;
uniform vec3 uFill;
uniform vec3 uSky;
uniform vec3 uHue[7];
${HASH12_GLSL}
${FAR_EMISSIVE_GLSL}
float pulseI(float x, float a, float b) { return floor(x) * (b - a) + clamp(fract(x), a, b) - a; }
float fpulse(float x, float a, float b, float w) {
  w = clamp(w, 1e-4, 64.0);
  return (pulseI(x + 0.5 * w, a, b) - pulseI(x - 0.5 * w, a, b)) / w;
}
// 네모 칸이 보이지 않는 얼룩. 0..1
float blotch(vec2 p) {
  vec2 i = floor(p);
  vec2 t = fract(p);
  t *= t * (3.0 - 2.0 * t);
  return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), t.x), mix(hash12(i + vec2(0.0, 1.0)), hash12(i + 1.0), t.x), t.y);
}
vec3 roomTint(float h, vec3 hue) {
  return h < 0.52 ? vec3(0.95, 0.59, 0.29) : h < 0.8 ? vec3(0.4, 0.56, 0.66) : hue * 0.75;
}

void futureSkin(inout vec3 col, inout float rough, inout float metal, inout vec3 emit) {
  int kind = int(vSkin.x + 0.5);
  float seed = vSkin.y / 255.0;
  vec3 hue = uHue[int(vSkin.z + 0.5)];
  float param = vSkin.w / 255.0;
  vec2 f = vFace;
  vec2 w = fwidth(f);
  float dim = mix(0.12, 1.0, uNight);
  bool flatFace = abs(vUp) > 0.75;

  if (kind == 3) {
    float run = 1.0 + 1.6 * smoothstep(0.92, 1.0, sin(f.y * 0.035 - uTime * 1.4 + seed * 40.0)) * step(0.4, seed);
    float beat = seed < 0.008 ? 0.35 + 0.65 * smoothstep(0.2, 0.8, sin(uTime * 1.9) * 0.5 + 0.5) : 1.0;
    emit = hue * param * (vSkin.z > 3.5 && vSkin.z < 4.5 ? 1.5 : 3.4) * uNeon * run * beat; // 흰빛은 휘도가 높아 따로 낮춘다
    col *= 0.3;
    rough = 0.4;
    return;
  }
  if (kind == 9) {
    float rib = 1.0 - fpulse(f.x / 12.0, 0.03, 0.97, w.x / 12.0);
    float way = f.y < 10.0 ? 1.0 : -1.0;
    float at = f.x * way - uTime * 46.0 + seed * 700.0;
    float train = smoothstep(0.0, 3.0, mod(at, 640.0)) * smoothstep(84.0, 81.0, mod(at, 640.0));
    float band = smoothstep(2.6, 3.4, abs(f.y - 10.0)) * smoothstep(7.4, 6.6, abs(f.y - 10.0));
    float pane = fpulse(f.x / 3.0, 0.1, 0.9, w.x / 3.0);
    col = mix(vec3(0.02, 0.028, 0.032), vec3(0.12, 0.13, 0.13), rib);
    emit = (vec3(1.0, 0.86, 0.62) * train * band * pane * 1.1 + hue * rib * band * 0.35) * dim;
    rough = mix(0.12, 0.5, rib);
    metal = 0.4;
    return;
  }
  if (kind == 8 && flatFace) {
    // 어두운 세라믹 판 위에 화단, 보행 유도선, 조명 점을 얹는다
    vec2 q = f / 5.0;
    float bed = hash12(floor(q / vec2(2.0, 1.0)) + seed * 91.0);
    float fine = smoothstep(0.35, 0.08, max(w.x, w.y));
    float leaf = 0.6 * blotch(f * 0.55 + seed * 17.0) + 0.4 * mix(0.5, blotch(f * 5.0), fine);
    vec3 green = mix(vec3(0.006, 0.02, 0.008), vec3(0.018, 0.042, 0.014), leaf);
    float planted = fpulse(q.x * 0.5, 0.06, 0.94, w.x / 10.0) * fpulse(q.y, 0.1, 0.9, w.y / 5.0) * step(bed, 0.42);
    float joint = fpulse(f.x / 2.5, 0.015, 0.985, w.x / 2.5) * fpulse(f.y / 2.5, 0.015, 0.985, w.y / 2.5);
    vec3 plate = vec3(0.024, 0.028, 0.03) * (0.8 + 0.4 * hash12(floor(f / 2.5) + seed)) * mix(0.45, 1.0, joint);
    col = mix(plate, green, planted);
    float guide = fpulse(f.y / 20.0, 0.496, 0.504, w.y / 20.0) * fpulse(f.x / 3.0, 0.1, 0.8, w.x / 3.0) * (1.0 - planted);
    col += vec3(0.16, 0.13, 0.05) * guide;
    vec2 lampAt = abs(fract(f / 10.0) - 0.5) * 10.0;
    float lamp = smoothstep(0.7, 0.2, length(lampAt)) * smoothstep(3.0, 0.4, max(w.x, w.y));
    emit = (hue * 0.5 + vec3(0.5, 0.32, 0.14)) * lamp * 1.4 * dim * step(0.4, hash12(floor(f / 10.0) + seed));
    emit += hue * guide * 0.5 * uNeon;
    rough = 0.95;
    return;
  }
  if (kind == 5) {
    vec2 q = f / vec2(12.0, 6.0);
    vec2 qw = w / vec2(12.0, 6.0);
    float rib = 1.0 - fpulse(q.x, 0.06, 0.94, qw.x) * fpulse(q.y, 0.08, 0.92, qw.y);
    float h = hash12(floor(q) + seed * 57.0);
    float strip = fpulse(q.y, 0.46, 0.54, qw.y) * fpulse(q.x, 0.12, 0.88, qw.x) * step(h, 0.42);
    float pipes = fpulse(f.y / 1.5, 0.2, 0.55, w.y / 1.5) * step(0.7, h);
    col *= 0.7 + 0.5 * rib + 0.35 * pipes;
    emit = mix(vec3(0.75, 0.9, 1.0), hue, step(0.24, h)) * strip * 0.85 * dim * (0.4 + param);
    rough = 0.7;
    metal = 0.3;
    return;
  }
  if (flatFace) {
    float seam = fpulse(f.x / 8.0, 0.02, 0.98, w.x / 8.0) * fpulse(f.y / 8.0, 0.02, 0.98, w.y / 8.0);
    col *= (0.55 + 0.25 * hash12(floor(f / 8.0) + seed * 13.0)) * (0.6 + 0.4 * seam);
    rough = 0.8;
    return;
  }

  float row = floor(f.y / 4.2);
  float fy = f.y / 4.2;
  float wy = w.y / 4.2;
  if (kind == 1) {
    float bank = floor(row / 11.0);
    float hBank = hash12(vec2(bank, seed * 71.0));
    float tech = step(hash12(vec2(row, seed * 31.0)), 0.07);
    float len = 7.0 + 22.0 * hash12(vec2(row, seed * 17.0));
    float seg = floor(f.x / len + hash12(vec2(row, 3.0)));
    float h = hash12(vec2(seg, row) + seed * 97.0);
    float on = step(h, uLit * (0.35 + 1.3 * hBank) * (0.5 + param));
    float bar = fpulse(fy, 0.3, 0.62, wy);
    float cut = fpulse(f.x / 1.4, 0.05, 0.95, w.x / 1.4);
    float edge = fpulse(fy, 0.0, 0.07, wy);
    col = mix(col, vec3(0.012, 0.018, 0.022), 0.6) + edge * 0.05;
    col = mix(col, vec3(0.045, 0.05, 0.052) * (0.5 + 0.5 * fpulse(fy * 5.0, 0.0, 0.5, wy * 5.0)), tech);
    vec3 tint = roomTint(hash12(vec2(seg, row * 3.0) + seed), hue);
    // 가까이서는 방마다 밝기가 다르고 천장 쪽이 밝다
    float room = 0.3 + 0.95 * hash12(vec2(floor(f.x / 2.8), row) + seed * 11.0);
    float lampY = 0.55 + 0.7 * smoothstep(0.3, 0.62, fract(fy));
    float close = smoothstep(1.2, 0.2, w.x);
    emit = tint * on * bar * mix(0.8, cut * room * lampY, close) * (1.0 - tech) * (0.55 + 0.5 * h) * dim;
    float halo = step(hash12(vec2(row, seed * 43.0)), 0.035);
    emit += hue * halo * fpulse(fy, 0.0, 0.1, wy) * 2.2 * uNeon;
    rough = mix(0.13, 0.6, tech);
    metal = 0.35;
    return;
  }
  if (kind == 7) {
    vec2 q = vec2(f.x / 5.6 + 0.5 * mod(row, 2.0) * step(0.5, seed), fy);
    vec2 qw = vec2(w.x / 5.6, wy);
    float h = hash12(floor(q) + seed * 83.0);
    float hole = fpulse(q.x, 0.13, 0.87, qw.x) * fpulse(q.y, 0.16, 0.84, qw.y);
    float shade = mix(0.35, 1.0, smoothstep(0.84, 0.45, fract(q.y)));
    vec3 frame = col * (0.8 + 0.35 * hash12(floor(q) + 9.0));
    col = mix(frame, vec3(0.02, 0.024, 0.026), hole * 0.85);
    emit = roomTint(fract(h * 7.3), hue) * hole * shade * step(h, uLit * 0.85) * (0.4 + 0.7 * fract(h * 31.0)) * dim;
    rough = mix(0.6, 0.2, hole);
    return;
  }
  if (kind == 6) {
    float lane = floor(f.x / 5.0);
    float h = hash12(vec2(lane, seed * 37.0));
    float at = (0.5 + 0.5 * sin(uTime * (0.05 + 0.08 * h) + h * 50.0)) * 420.0;
    float car = smoothstep(5.0, 1.5, abs(mod(f.y, 420.0) - at)) * fpulse(f.x / 5.0, 0.2, 0.8, w.x / 5.0);
    float rail = fpulse(f.x / 5.0, 0.47, 0.53, w.x / 5.0);
    col = mix(vec3(0.02, 0.028, 0.032), vec3(0.12), 1.0 - fpulse(fy, 0.05, 0.95, wy));
    emit = (vec3(1.0, 0.8, 0.5) * car * 0.85 + hue * rail * 0.8) * dim;
    float deck = fpulse(f.y / 8.4, 0.0, 0.05, w.y / 8.4);
    emit += vec3(0.8, 0.9, 1.0) * deck * 0.5 * dim;
    rough = 0.15;
    metal = 0.3;
    return;
  }
  if (kind == 4) {
    float shelf = fpulse(f.y / 2.6, 0.55, 0.8, w.y / 2.6);
    float leaf = 0.55 * blotch(f * vec2(1.1, 1.7) + seed * 31.0) + 0.45 * blotch(f * 4.3) * smoothstep(0.7, 0.15, w.x);
    float frame = fpulse(f.x / 3.2, 0.05, 0.95, w.x / 3.2);
    col = mix(vec3(0.1), vec3(0.012, 0.036, 0.013) * (0.35 + 1.3 * leaf), frame);
    emit = mix(vec3(1.0, 0.16, 0.62), vec3(0.55, 0.2, 1.0), step(0.5, seed)) * (shelf * 1.1 + 0.16) * frame * (0.7 + 0.3 * leaf) * dim;
    rough = 0.3;
    return;
  }
  // 금속판과 세라믹 판. 창 대신 가는 틈으로만 빛이 샌다
  bool pale = kind == 2;
  vec2 size = pale ? vec2(9.0, 12.6) : vec2(6.0, 8.4);
  vec2 q = f / size;
  q.x += 0.5 * mod(floor(q.y), 2.0);
  vec2 qw = w / size;
  vec2 id = floor(q);
  float h = hash12(id + seed * 61.0);
  float joint = fpulse(q.x, 0.015, 0.985, qw.x) * fpulse(q.y, 0.012, 0.988, qw.y);
  col *= (0.82 + 0.3 * h) * mix(0.35, 1.0, joint);
  col *= 0.9 + 0.12 * hash12(floor(f * vec2(0.9, 0.12)) + seed * 7.0); // 흘러내린 물때
  float slit = fpulse(fy, 0.44, 0.6, wy) * fpulse(q.x, 0.14, 0.86, qw.x) * step(0.42, h);
  float hs = hash12(vec2(id.x, row) + seed * 29.0);
  float open = step(0.004, param); // param이 0이면 창이 없는 부재
  slit *= open;
  col = mix(col, vec3(0.015, 0.02, 0.024), slit * 0.9);
  emit = roomTint(fract(hs * 5.7), hue) * slit * step(hs, uLit * 0.95) * (0.5 + 0.5 * h) * dim;
  float vein = (1.0 - fpulse(q.x, 0.02, 0.98, qw.x)) * step(hash12(vec2(id.x, seed * 23.0)), 0.12);
  emit += hue * vein * open * 1.5 * uNeon;
  rough = pale ? 0.42 : 0.5;
  metal = pale ? 0.02 : 0.55;
}
`;

// 사진 질감. 바탕색에 곱하므로 받기 전이나 low에서는 바탕색 그대로다
const PHOTO = /* glsl */ `
vec2 wallP = vec2(vFace.x, -vFace.y);
vec2 wallDx = dFdx(wallP);
vec2 wallDy = dFdy(wallP);
WallSurface wallS = WallSurface(vec3(1.0), vec2(0.0), 0.0);
int wallKind = int(vSkin.x + 0.5);
int wallLayer = -1;
if (wallKind == ${SKIN.panel}) wallLayer = vColor.r > vColor.g * 1.7 ? ${WALL.rust} : ${WALL.metalPanel};
else if (wallKind == ${SKIN.ceramic} || wallKind == ${SKIN.hive}) wallLayer = ${WALL.composite};
else if (wallKind == ${SKIN.glass} || wallKind == ${SKIN.lift} || wallKind == ${SKIN.tube}) wallLayer = ${WALL.blackGlass};
else if (wallKind == ${SKIN.under}) wallLayer = ${WALL.machinery};
if (wallLayer >= 0) {
  wallS = wallSurface(wallLayer, wallP, wallDx, wallDy);
  if (wallLayer == ${WALL.rust}) wallS.tint = mix(vec3(dot(wallS.tint, vec3(0.3, 0.6, 0.1))), wallS.tint, 0.35); // 바탕색이 이미 녹빛이다
  float bay = hash12(floor(vFace / vec2(16.0, 12.6)) + vSkin.y); // 4 m 반복을 깬다
  fCol *= wallS.tint * mix(1.0, 0.8 + 0.4 * bay, uWallMix);
  fRough = clamp(fRough + wallS.rough, 0.05, 1.0);
}
`;

const PHOTO_NORMAL = /* glsl */ `
if (wallLayer >= 0) {
  vec3 wallUp = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
  vec3 wallAlong = cross(wallUp, normal);
  if (dot(wallAlong, wallAlong) > 0.05)
    normal = normalize(normal + normalize(wallAlong) * wallS.slope.x - wallUp * wallS.slope.y);
}
`;

// 땅이 그려지지 않는 먼 곳에서 안개색으로 녹아 허공에 떠 보이지 않게 한다
const DISSOLVE = /* glsl */ `
#include <fog_fragment>
#ifdef USE_FOG
{
  float away = length((vec4(-vViewPosition, 0.0) * viewMatrix).xz);
  float gone = smoothstep(uEdge * 0.92, uEdge * 1.05, away);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, gone);
}
#endif
`;

// 거울 반사 대신 둘레의 평균 빛을 쓴다. 1 km 밖에서는 차이가 보이지 않는다
const FAR_LIGHT = /* glsl */ `
#if defined( RE_IndirectDiffuse ) && defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_PMREM )
iblIrradiance += getIBLIrradiance( geometryNormal );
radiance += iblIrradiance * RECIPROCAL_PI;
#endif
`;

export interface FutureMaterial {
  material: THREE.MeshStandardMaterial;
  far: THREE.MeshStandardMaterial; // 먼 묶음. 사진 질감, 그림자, 거울 반사가 없다
  geometry(m: FutureMesh): THREE.BufferGeometry;
  update(env: Env, elapsed: number, edge: number): void;
  dispose(): void;
}

export function createFutureMaterial(walls: MaterialUniforms): FutureMaterial {
  const uniforms = {
    uLit: { value: 0.3 },
    uNight: { value: 1 },
    uNeon: { value: 1 },
    uPower: { value: 1 },
    uTime: { value: 0 },
    uEdge: { value: 1e6 }, // m, 땅이 그려지는 수평 거리
    uFill: { value: new THREE.Color(0, 0, 0) },
    uSky: { value: new THREE.Color(0, 0, 0) },
    uHue: {
      value: Object.values(HUE).map((h) => new THREE.Color().fromArray(linearRgb(hueHex(h)))),
    },
  };
  const build = (lite: boolean): THREE.MeshStandardMaterial => {
    const material = new THREE.MeshStandardMaterial({ vertexColors: true });
    material.name = lite ? 'world.future.far' : 'world.future';
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      if (!lite) bindMaterial('wall', walls, shader.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${VERT}`)
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvFace = aFace;\nvSkin = aSkin;\nvUp = normal.y;',
        )
        .replace(
          '#include <project_vertex>',
          `float awayV = length((vec4((modelViewMatrix * vec4(transformed, 1.0)).xyz, 0.0) * viewMatrix).xz);
transformed.y *= 1.0 - smoothstep(uEdge * 1.05, uEdge * 1.15, awayV); // 안개색이 된 뒤에 지평선 아래로 가라앉는다
#include <project_vertex>
if (aSkin.x == ${SKIN.glow}.0 && aSkin.y == ${NIGHT_ONLY}.0 && uNight < 0.3) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);`,
        )
        .replace(
          '#include <color_vertex>',
          '#include <color_vertex>\nvColor.rgb = futureLinear(vColor.rgb);',
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>\n${FRAG}\n${lite ? '' : materialGlsl('wall')}`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
vec3 fCol = diffuseColor.rgb;
float fRough = 0.6;
float fMetal = 0.1;
vec3 fEmit = vec3(0.0);
futureSkin(fCol, fRough, fMetal, fEmit);
${lite ? '' : PHOTO}
diffuseColor.rgb = fCol;`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          '#include <roughnessmap_fragment>\nroughnessFactor = fRough;',
        )
        .replace(
          '#include <metalnessmap_fragment>',
          '#include <metalnessmap_fragment>\nmetalnessFactor = fMetal;',
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>\n${lite ? '' : PHOTO_NORMAL}`,
        )
        .replace(
          '#include <lights_fragment_maps>',
          lite
            ? FAR_LIGHT
            : '#include <lights_fragment_maps>\nif (abs(vUp) < 0.75) radiance *= mix(0.22, 1.0, smoothstep(50.0, 240.0, vFace.y)); // 협곡 안의 유리에는 하늘 대신 앞 건물이 비친다',
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
totalEmissiveRadiance += farEmissive(fEmit * uPower, length(vViewPosition)) + fCol * uSky + uFill * 0.6;`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('void main() {', 'uniform float uEdge;\nvoid main() {')
        .replace('#include <fog_fragment>', DISSOLVE);
      applyEmissiveFog(shader);
    };
    material.customProgramCacheKey = () => `hangang-world-future-v10${lite ? '-far' : ''}`;
    return material;
  };
  const material = build(false);
  const far = build(true);
  return {
    material,
    far,
    geometry(m) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(m.position, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(m.normal, 3, true));
      g.setAttribute('color', new THREE.BufferAttribute(m.color, 3, true));
      g.setAttribute('aFace', new THREE.BufferAttribute(m.face, 2));
      g.setAttribute('aSkin', new THREE.BufferAttribute(m.skin, 4));
      g.setIndex(new THREE.BufferAttribute(m.index, 1));
      const box = new THREE.Box3(new THREE.Vector3(...m.min), new THREE.Vector3(...m.max));
      g.boundingBox = box;
      g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
      return g;
    },
    update(env, elapsed, edge) {
      uniforms.uEdge.value = edge;
      uniforms.uLit.value = env.windowLitRatio;
      uniforms.uNight.value = env.nightFactor;
      uniforms.uNeon.value = env.neonGain;
      uniforms.uPower.value = env.powerOn;
      uniforms.uTime.value = elapsed % 3600;
      fillColorOrNight(env, uniforms.uFill.value);
      if (env.surfaceFill) uniforms.uSky.value.copy(env.surfaceFill);
      else uniforms.uSky.value.setRGB(0, 0, 0);
    },
    dispose() {
      material.dispose();
      far.dispose();
    },
  };
}
