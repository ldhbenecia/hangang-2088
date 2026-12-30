import * as THREE from 'three';
import { FAR_EMISSIVE_GLSL } from '../core/shaders/emissiveFog';
import { DAY_SKY_FILL, FAR_EMISSIVE, NEON, type NeonName } from '../core/palette';
import type { Cell } from './catalog';
import { COMMON_PARS, EMISSIVE_TAIL, neonMaterial, type NeonUniforms, PANEL_ALBEDO } from './glsl';
import { linearRgb } from '../core/color';
import { mergeParts, setInstanceAttributes, toInstanced, toInstancedUnlit } from './geom';
import { GlowMode, glowMaterial } from './glow';
import type { FlatSign } from './signBase';

export function neonHdr(name: NeonName, t: number): number {
  const [a, b] = NEON[name].hdr;
  return a + (b - a) * t;
}

const NEAR_HDR = 1.1; // 가까이서의 HDR 상한(블룸 직전)
const DAY_PRINT_LIGHT = 0.6; // 한낮 인쇄 판에 닿는 빛(선형). 맑은 정오 햇빛 받은 외벽 밝기쯤

const FAR_FADE_KINDS = new Set(['band', 'blade', 'panel', 'ad', 'tent']);

export type SignQuad = Pick<
  FlatSign,
  | 'kind'
  | 'x'
  | 'y'
  | 'z'
  | 'nx'
  | 'nz'
  | 'w'
  | 'h'
  | 'cell'
  | 'color'
  | 'anim'
  | 'zone'
  | 'seed'
  | 'doubleSided'
  | 'dim'
>;

export function buildFlatSigns(
  shared: NeonUniforms,
  atlas: THREE.Texture,
  cat: {
    cells: readonly (Pick<Cell, 'uv' | 'aspect' | 'chars' | 'text' | 'light'> & {
      picture?: boolean;
    })[];
  },
  flats: readonly SignQuad[],
): THREE.Mesh {
  const n = flats.length;
  const iPos = new Float32Array(n * 3);
  const iDir = new Float32Array(n * 4);
  const iSize = new Float32Array(n * 4);
  const iRect = new Float32Array(n * 4);
  const iAnim = new Float32Array(n * 4);
  const iHue = new Float32Array(n * 4);
  flats.forEach((s, i) => {
    iHue.set([...linearRgb(NEON[s.color].hex, 1), s.dim ?? 1], i * 4);
    const cell = cat.cells[s.cell];
    iPos.set([s.x, s.y, s.z], i * 3);
    iDir.set(
      [
        s.nx,
        s.nz,
        s.doubleSided ? 1 : 0,
        (FAR_FADE_KINDS.has(s.kind) ? 1 : 0) + (cell?.picture ? 4 : cell?.light ? 2 : 0),
      ], // 비트 0 먼 곳 페이드, 1 라이트박스, 2 그림(낮에도 색 그대로)
      i * 4,
    );
    iSize.set(
      [
        s.w,
        s.h,
        cell?.aspect ?? 1,
        Math.max(1, cell?.chars || Array.from(cell?.text ?? 'x').length) * // 글자 수, 음수는 세로 글자
          (s.kind === 'vtext' || s.kind === 'blade' ? -1 : 1),
      ],
      i * 4,
    );
    iRect.set(cell?.uv ?? [0, 0, 0, 0], i * 4);
    const hdr =
      cell?.picture && s.kind === 'ad'
        ? 1.15 // 색 면이 넓어 더 밝으면 하얗게 탄다
        : s.kind === 'ad' || s.kind === 'tent'
          ? 1.6
          : s.kind === 'crown'
            ? 1.5
            : neonHdr(s.color, (s.seed % 97) / 97) * 0.75;
    iAnim.set([s.anim, (s.seed % 9973) / 9973, s.zone, hdr], i * 4);
  });
  const geo = toInstanced(new THREE.PlaneGeometry(1, 1));
  setInstanceAttributes(geo, n, {
    iPos: { size: 3, data: iPos },
    iDir: { size: 4, data: iDir },
    iSize: { size: 4, data: iSize },
    iRect: { size: 4, data: iRect },
    iAnim: { size: 4, data: iAnim },
    iHue: { size: 4, data: iHue },
  });
  const mat = neonMaterial(shared, {
    side: THREE.DoubleSide,
    uniforms: { uAtlas: { value: atlas }, uSkyFill: shared.uSkyFill },
    vertexShader: /* glsl */ `
      ${COMMON_PARS}
      attribute vec3 iPos; attribute vec4 iDir; attribute vec4 iSize; attribute vec4 iRect; attribute vec4 iAnim;
      attribute vec4 iHue;
      varying vec2 vUv; varying vec4 vRect; varying vec4 vSize; varying vec4 vAnim; varying float vDouble;
      varying float vFar; varying float vPower; varying float vNear; varying vec4 vHue; varying float vLight;
      #include <fog_pars_vertex>
      void main() {
        vec3 t = vec3(iDir.y, 0.0, -iDir.x);
        vec3 world = iPos + t * position.x * iSize.x + vec3(0.0, position.y * iSize.y, 0.0);
        vec4 mvPosition = viewMatrix * vec4(world, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        vUv = uv; vRect = iRect; vSize = iSize; vAnim = iAnim; vDouble = iDir.z; vHue = iHue;
        float dist = length(cameraPosition - iPos);
        vLight = step(1.5, iDir.w) + step(3.5, iDir.w);
        vFar = mod(iDir.w, 2.0) > 0.5 ? 1.0 - smoothstep(600.0, 700.0, dist) : 1.0;
        vNear = 1.0 - smoothstep(25.0, 140.0, dist); // 가까이서는 블룸 아래로 눌러 한글 가독성 유지
        vPower = powerOn(iAnim.z, iAnim.y * 50.0);
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      ${COMMON_PARS}
      #define NEAR_HDR ${NEAR_HDR.toFixed(2)}
      #define SIGN_BOARD_ALBEDO ${PANEL_ALBEDO.toFixed(3)}
      #define DAY_LIGHT ${(DAY_PRINT_LIGHT / DAY_SKY_FILL).toFixed(3)}
      uniform sampler2D uAtlas;
      uniform vec3 uSkyFill;
      varying vec2 vUv; varying vec4 vRect; varying vec4 vSize; varying vec4 vAnim; varying float vDouble;
      varying float vFar; varying float vPower; varying float vNear; varying vec4 vHue; varying float vLight;
      #include <fog_pars_fragment>
      void main() {
        if (vFar < 1.0 && nHash2(gl_FragCoord.xy) > vFar) discard;
        vec2 uv = vUv;
        if (!gl_FrontFacing) {
          if (vDouble < 0.5) {
            gl_FragColor = vec4(vec3(0.004, 0.005, 0.006) + uSkyFill * SIGN_BOARD_ALBEDO, 1.0);
            ${EMISSIVE_TAIL}
            return;
          }
          uv.x = 1.0 - uv.x;
        }
        float quadAspect = vSize.x / vSize.y;
        float cellAspect = vSize.z;
        vec2 q = uv;
        float mode = vAnim.x;
        if ((mode > 1.5 && mode < 2.5) || mode > 6.5) {
          float glyphs = max(4.0, cellAspect * 1.4);
          q.x = fract(uv.x * quadAspect / cellAspect + uTime * uScroll * mix(0.5, 1.5, vAnim.y) / glyphs);
        } else if (quadAspect > cellAspect) {
          q.x = (uv.x - 0.5) * quadAspect / cellAspect + 0.5;
        } else {
          q.y = (uv.y - 0.5) * cellAspect / quadAspect + 0.5;
        }
        q = clamp(q, vec2(0.004), vec2(0.996));
        if (mode > 4.5 && mode < 5.5) q.x = (q.x + step(0.5, fract(uTime * uMotion * mix(0.5, 0.9, vAnim.y) + vAnim.y))) * 0.5;
        vec3 col = texture2D(uAtlas, vRect.xy + q * vRect.zw).rgb;
        if (mode > 5.5 && mode < 6.5) {
          float run = fract(dot(vUv, vSize.xy) / 9.0 - uTime * uMotion * 0.35 + vAnim.y);
          col = vHue.rgb * (0.4 + 0.6 * smoothstep(0.55, 1.0, run));
        }
        if (mode > 6.5) {
          vec2 dots = vUv * vSize.xy / 0.045;
          vec2 c = fract(dots) - 0.5;
          col *= mix(0.75, smoothstep(0.55, 0.3, length(c)) * 1.25, 1.0 - smoothstep(0.2, 0.6, max(fwidth(dots.x), fwidth(dots.y))));
        }
        float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
        float on = vPower * vHue.w;
        if (mode > 0.5 && mode < 1.5) on *= flicker(vAnim.y * 100.0);
        if (mode > 2.5 && mode < 3.5 && uMotion > 0.5) {
          float glyphs = abs(vSize.w);
          float glyph = floor((vSize.w < 0.0 ? q.y : q.x) * glyphs);
          float target = floor(vAnim.y * glyphs);
          float rate = mix(0.5, 2.0, fract(vAnim.y * 7.0));
          if (glyph == target) on *= step(0.45, nHash(floor(uTime * rate * 2.0) + vAnim.y * 31.0));
        }
        float hdr = mix(vAnim.w, min(vAnim.w, NEAR_HDR), vNear);
        float boost = mix(1.0, hdr, smoothstep(0.08, 0.55, lum));
        vec3 board = col * mix(0.1, 0.6, vHue.w); // 꺼진 간판은 판만, 반쯤 나간 간판은 글자도 어둡게
        vec3 lit = mix(board, col * boost * uGain, on) + uSkyFill * SIGN_BOARD_ALBEDO;
        // 낮에는 빛나는 판 대신 인쇄된 판: 어두운 바탕은 간판 색의 밝은 판, 빛나던 글자는 진한 같은 색 글자
        float day = smoothstep(0.04, 0.25, max(uSkyFill.r, max(uSkyFill.g, uSkyFill.b)));
        if (day > 0.0) {
          // 휘도로 재면 빨강·파랑 글자가 흰 판에서 사라져 가장 밝은 채널로 잰다. 글자 둘레 번짐까지 잉크로 치면 획 사이가 메워진다
          float peak = max(col.r, max(col.g, col.b)) / clamp(max(vHue.r, max(vHue.g, vHue.b)), 0.3, 1.0);
          float ink = vLight > 0.5 ? 1.0 - smoothstep(0.03, 0.12, peak) : smoothstep(0.36, 0.72, peak);
          bool white = fract(vAnim.y * 7.0) < 0.5; // 반은 흰 판에 색 글자, 반은 색 판에 검은 글자
          vec3 paper = white ? vec3(0.78) : mix(vHue.rgb, vec3(1.0), 0.25) * 0.75;
          float hueMax = max(vHue.r, max(vHue.g, vHue.b));
          float pale = min(vHue.r, min(vHue.g, vHue.b)) / max(hueMax, 0.001); // 흰빛·연한 색 글자는 흰 판에서 검게
          vec3 inkC = white ? mix(vHue.rgb * 0.3 / max(hueMax, 0.3), vec3(0.015), pale) : vec3(0.015);
          vec3 printed = (vLight > 1.5 ? col * 0.8 + 0.05 : mix(paper, inkC, ink)) * uSkyFill * DAY_LIGHT;
          lit = mix(lit, printed + col * boost * uGain * on * 0.3, day);
        }
        gl_FragColor = vec4(lit, 1.0);
        ${EMISSIVE_TAIL}
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'neon-flat-signs';
  mesh.frustumCulled = false;
  return mesh;
}

export interface SolidInstance {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  rotY: number;
  color: [number, number, number];
  anim: number;
  seed: number;
  zone: number;
  minPx?: number;
}

// 얇은 튜브의 화면 폭(px)별 밝기 상한: dot까지 작은 점, bar부터 블룸 직전, fall에서 사라짐
const THIN_TUBE = { dot: 2.5, bar: 3, dotPeak: 1.1, fall: [6, 10] } as const;
const f1 = (v: number): string => v.toFixed(1);

export function emissiveSolidMaterial(shared: NeonUniforms): THREE.ShaderMaterial {
  return neonMaterial(shared, {
    // uFarDim만 바꾼 clone은 같은 프로그램을 공유
    uniforms: { uFarDim: { value: 0 } },
    vertexShader: /* glsl */ `
      ${COMMON_PARS}
      attribute vec4 iPos;
      attribute vec3 iScale;
      attribute vec3 iColor;
      attribute vec4 iAnim;
      uniform float uViewH;
      varying vec3 vCol; varying float vY; varying vec4 vAnim; varying float vPower; varying float vPx;
      #include <fog_pars_vertex>
      void main() {
        float c = cos(iPos.w); float s = sin(iPos.w);
        vec3 p = position * iScale;
        float widen = 1.0;
        if (iAnim.w > 0.5) {
          float dist = length(cameraPosition - iPos.xyz - vec3(0.0, p.y, 0.0));
          widen = max(1.0, dist * 0.0012 / max(iScale.x, 1e-3));
          p.xz *= widen;
        }
        vec3 world = iPos.xyz + vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
        vec4 mvPosition = viewMatrix * vec4(world, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        vPx = iAnim.w > 0.5
          ? iScale.x * widen * projectionMatrix[1][1] * uViewH / max(-mvPosition.z, 1.0)
          : 1e4;
        vCol = iColor; vY = position.y; vAnim = iAnim;
        vPower = powerOn(iAnim.z, iAnim.y * 50.0);
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      ${COMMON_PARS}
      uniform float uFarDim;
      varying vec3 vCol; varying float vY; varying vec4 vAnim; varying float vPower; varying float vPx;
      #include <fog_pars_fragment>
      ${FAR_EMISSIVE_GLSL}
      void main() {
        float on = vPower;
        float mode = vAnim.x;
        if (mode > 0.5 && mode < 1.5) on *= flicker(vAnim.y * 100.0);
        if (mode > 3.5) {
          float rise = mix(1.2, 2.5, vAnim.y);
          float ph = mod(uTime + vAnim.y * 13.0, rise + 0.5);
          float level = uMotion > 0.5 ? min(ph / rise, 1.0) : 1.0;
          on *= mix(0.12, 1.0, step(vY, level));
        }
        vec3 col = vCol * uGain * on;
        float thin = 1.0 - smoothstep(${f1(THIN_TUBE.fall[0])}, ${f1(THIN_TUBE.fall[1])}, vPx);
        float peak = mix(${f1(THIN_TUBE.dotPeak)}, ${f1(FAR_EMISSIVE.peak)}, smoothstep(${f1(THIN_TUBE.dot)}, ${f1(THIN_TUBE.bar)}, vPx));
        col *= mix(1.0, min(1.0, peak / max(dot(col, vec3(0.2126, 0.7152, 0.0722)), 1e-4)), thin);
        #ifdef USE_FOG
          if (uFarDim > 0.5) col = farEmissive(col, vFogDepth);
        #endif
        gl_FragColor = vec4(col, 1.0);
        ${EMISSIVE_TAIL}
      }
    `,
  });
}

export function buildEmissiveSolids(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  list: readonly SolidInstance[],
  name: string,
): THREE.Mesh {
  const n = list.length;
  const iPos = new Float32Array(n * 4);
  const iScale = new Float32Array(n * 3);
  const iColor = new Float32Array(n * 3);
  const iAnim = new Float32Array(n * 4);
  list.forEach((s, i) => {
    iPos.set([s.x, s.y, s.z, s.rotY], i * 4);
    iScale.set([s.sx, s.sy, s.sz], i * 3);
    iColor.set(s.color, i * 3);
    iAnim.set([s.anim, (s.seed % 9973) / 9973, s.zone, s.minPx ?? 0], i * 4);
  });
  const geo = setInstanceAttributes(toInstanced(geometry), n, {
    iPos: { size: 4, data: iPos },
    iScale: { size: 3, data: iScale },
    iColor: { size: 3, data: iColor },
    iAnim: { size: 4, data: iAnim },
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = name;
  mesh.frustumCulled = false;
  return mesh;
}

export function tubeGeometry(): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(1, 1, 1, 6, 1, true).translate(0, 0.5, 0);
}

export const CROSS_REF_H = 6;
export function crossGeometry(): THREE.BufferGeometry {
  const t = 0.35;
  const h = CROSS_REF_H;
  const parts = [
    new THREE.BoxGeometry(t, h, t).translate(0, h / 2, 0),
    new THREE.BoxGeometry(0.55 * h, t, t).translate(0, h * 0.7, 0),
  ];
  return mergeParts(parts);
}

export interface HaloInstance {
  x: number;
  y: number;
  z: number;
  size: number;
  color: [number, number, number];
  zone: number;
}

export function buildHalos(shared: NeonUniforms, list: readonly HaloInstance[]): THREE.Mesh {
  const n = list.length;
  const iPos = new Float32Array(n * 4);
  const iColor = new Float32Array(n * 4);
  list.forEach((h, i) => {
    iPos.set([h.x, h.y, h.z, h.size], i * 4);
    iColor.set([...h.color, h.zone], i * 4);
  });
  const geo = setInstanceAttributes(toInstancedUnlit(new THREE.PlaneGeometry(2, 2)), n, {
    iPos: { size: 4, data: iPos },
    iColor: { size: 4, data: iColor },
  });
  const mat = glowMaterial(shared, GlowMode.halo);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'neon-halos';
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  return mesh;
}

export interface DecalInstance {
  x: number;
  y: number;
  z: number;
  width: number;
  length: number; // 음수면 반지름 width의 원형 웅덩이
  color: [number, number, number];
}

export function buildReflections(shared: NeonUniforms, list: readonly DecalInstance[]): THREE.Mesh {
  const n = list.length;
  const iPos = new Float32Array(n * 4);
  const iSize = new Float32Array(n * 2);
  const iColor = new Float32Array(n * 4);
  list.forEach((d, i) => {
    iPos.set([d.x, d.y, d.z, 0], i * 4);
    iSize.set([d.width, d.length], i * 2);
    iColor.set([...d.color, 0], i * 4);
  });
  const geo = setInstanceAttributes(
    toInstancedUnlit(new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0)),
    n,
    {
      iPos: { size: 4, data: iPos },
      iSize: { size: 2, data: iSize },
      iColor: { size: 4, data: iColor },
    },
  );
  const mat = glowMaterial(shared, GlowMode.decal);
  mat.polygonOffset = true;
  mat.polygonOffsetFactor = -2;
  mat.polygonOffsetUnits = -2;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'neon-reflections';
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  return mesh;
}

export function signColor(name: NeonName, mult: number): [number, number, number] {
  return linearRgb(NEON[name].hex, mult);
}
