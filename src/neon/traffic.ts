import * as THREE from 'three';
import { clamp } from '../city/math';
import { CAR_PAINT, MATERIAL, NEON, VEHICLE_SHELL } from '../core/palette';
import { PATH_PARS, SCHED_W, type NeonUniforms } from './glsl';
import { GlowMode, glowMaterial } from './glow';
import { toInstanced } from './geom';
import { packPaths, pathLoop, type Fleet, type Path, type Vehicle } from './lanes';
import { LOD_BAND, NEAR_MARGIN, NEAR_MAX, NEAR_R, nearCars } from './vehicleLod';
import {
  CAR_MODELS,
  FLYER_HULLS,
  LITE,
  carModel,
  carGeometry,
  farBoxGeometry,
  hullGeometry,
  modelSize,
  type CarModel,
} from './vehicleModels';

export const PATH_TEX_WIDTH = 512;

function pathTexture(paths: readonly Path[]): THREE.DataTexture {
  const data = packPaths(paths, PATH_TEX_WIDTH);
  const tex = new THREE.DataTexture(
    data,
    PATH_TEX_WIDTH,
    Math.max(1, paths.length),
    THREE.RGBAFormat,
    THREE.FloatType,
  );
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function schedTexture(data: Float32Array): THREE.DataTexture {
  const tex = new THREE.DataTexture(
    data,
    SCHED_W,
    Math.max(1, data.length / 4 / SCHED_W),
    THREE.RGBAFormat,
    THREE.FloatType,
  );
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

const PAINT_TOTAL = CAR_PAINT.reduce((a, [, w]) => a + w, 0);

export function carPaint(seed: number): number {
  let r = (((Math.abs(Math.floor(seed)) * 2654435761) % 4294967296) / 4294967296) * PAINT_TOTAL;
  for (const [color, w] of CAR_PAINT) {
    if (r < w) return color;
    r -= w;
  }
  return (CAR_PAINT[0] as readonly [number, number])[0];
}

const SIZES = { iPath: 4, iMotion: 4, iExtra: 4, iPaint: 3, iDim: 3 } as const;
type Packed = Record<keyof typeof SIZES, Float32Array>;
type Dim = readonly [number, number, number];
const ONE: Dim = [1, 1, 1];

function emptyPacked(n: number): Packed {
  return {
    iPath: new Float32Array(n * 4),
    iMotion: new Float32Array(n * 4),
    iExtra: new Float32Array(n * 4),
    iPaint: new Float32Array(n * 3),
    iDim: new Float32Array(n * 3),
  };
}

function pack(
  paths: readonly Path[],
  list: readonly Vehicle[],
  paint: (v: Vehicle) => number,
  dim: (v: Vehicle) => Dim,
): Packed {
  const out = emptyPacked(list.length);
  const c = new THREE.Color();
  list.forEach((v, i) => {
    const p = paths[v.path] as Path;
    out.iPath.set(
      [
        v.path,
        p.closed ? 1 : -pathLoop(p), // 음수: 열린 경로, 크기는 한 바퀴 / 보이는 길이
        Math.min(0.45, p.fade / Math.max(p.length, 1)),
        p.kind === 'flying' ? 1 : 0,
      ],
      i * 4,
    );
    out.iMotion.set([v.sched ? v.sched.phase : v.u0, v.speed, v.dir, v.lane], i * 4);
    out.iExtra.set(
      [v.lift, v.seed % 1000, v.sched ? v.sched.base + 1 : 0, v.sched?.back ?? 0],
      i * 4,
    );
    c.setHex(paint(v)).toArray(out.iPaint, i * 3);
    out.iDim.set(dim(v), i * 3);
  });
  return out;
}

function attach(
  geo: THREE.InstancedBufferGeometry,
  p: Packed,
  count: number,
  dynamic = false,
): void {
  for (const [k, size] of Object.entries(SIZES) as [keyof Packed, number][]) {
    const a = new THREE.InstancedBufferAttribute(p[k], size);
    if (dynamic) a.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute(k, a);
  }
  geo.instanceCount = count;
}

function copySlot(dst: Packed, di: number, src: Packed, si: number): void {
  for (const [k, size] of Object.entries(SIZES) as [keyof Packed, number][])
    dst[k].set(src[k].subarray(si * size, si * size + size), di * size);
}

const modelOf = (v: Vehicle): CarModel => CAR_MODELS[carModel(v.seed)] as CarModel;
const SIZES_BY_MODEL = CAR_MODELS.map(modelSize);
const SHARE_START = CAR_MODELS.map((_, i) =>
  CAR_MODELS.slice(0, i).reduce((a, m) => a + m.share, 0),
);
export const FLEET: Fleet = {
  wid: (seed) => (SIZES_BY_MODEL[carModel(seed)] as ReturnType<typeof modelSize>).wid,
  len: (seed) => (SIZES_BY_MODEL[carModel(seed)] as ReturnType<typeof modelSize>).len,
  widest: Math.max(...SIZES_BY_MODEL.map((s) => s.wid)),
  seedOf: (model, q) => {
    const i = CAR_MODELS.findIndex((m) => m.name === model);
    const m = CAR_MODELS[i] as CarModel;
    return q * 100 + (SHARE_START[i] as number) + (q % m.share); // carModel은 seed % 1000 % 100을 차종 몫에 나눠 읽는다
  },
};
const sizeOf = (v: Vehicle): ReturnType<typeof modelSize> =>
  SIZES_BY_MODEL[carModel(v.seed)] as ReturnType<typeof modelSize>;
const bodyDim = (v: Vehicle): Dim => {
  const s = sizeOf(v);
  return [s.len, s.hgt, s.wid];
};
const lightDim = (v: Vehicle): Dim => {
  const s = sizeOf(v);
  return [s.len, modelOf(v).lightY, s.wid];
};

export function vehiclePaint(seed: number): number {
  const livery = (CAR_MODELS[carModel(seed)] as CarModel).livery;
  return livery ? VEHICLE_SHELL[livery] : carPaint(seed);
}

// 차 불빛은 단위 차(길이·높이·폭 1)에 iDim을 곱하고 aAbs(m)를 더한다. 비행 차량은 iDim 1, aAbs 없음
// 5, 6은 전조등과 후미등 라이트 바: 가로는 월드 길이, 두께는 화면에서 최소 굵기를 지킨다
function lightGeometry(set: 'carFar' | 'carNear' | 'flyer'): THREE.BufferGeometry {
  const pos: number[] = [];
  const abs: number[] = [];
  const corner: number[] = [];
  const kind: number[] = [];
  const index: number[] = [];
  type V = readonly [
    x: number,
    y: number,
    z: number,
    ax: number,
    ay: number,
    az: number,
    cx: number,
    cy: number,
  ];
  const quad = (pts: readonly V[], k: number, flip = false): void => {
    const base = pos.length / 3;
    for (const [x, y, z, ax, ay, az, cx, cy] of pts) {
      pos.push(x, y, z);
      abs.push(ax, ay, az);
      corner.push(cx, cy);
      kind.push(k);
    }
    const o = flip ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3];
    index.push(...o.map((i) => base + i));
  };
  const sprite = (x: number, y: number, z: number, ax: number, k: number): void =>
    quad(
      [
        [x, y, z, ax, 0, 0, -1, -1],
        [x, y, z, ax, 0, 0, 1, -1],
        [x, y, z, ax, 0, 0, 1, 1],
        [x, y, z, ax, 0, 0, -1, 1],
      ],
      k,
    );
  const bar = (x: number, y: number, half: number, ax: number, ay: number, k: number): void =>
    quad(
      [
        [x, y, -half, ax, ay, 0, -1, -1],
        [x, y, half, ax, ay, 0, 1, -1],
        [x, y, half, ax, ay, 0, 1, 1],
        [x, y, -half, ax, ay, 0, -1, 1],
      ],
      k,
    );
  if (set === 'flyer') {
    const h = FLYER_HULLS[0] as (typeof FLYER_HULLS)[number];
    const front = h.len / 2 + 0.04;
    const side = h.wid * 0.36;
    for (const z of [-side, side]) {
      sprite(front, 0.05, z, 0, 0);
      sprite(-front, 0.05, z, 0, 1);
    }
    sprite(0, -0.75, 0, 0, 3);
  } else {
    const pool = (): void =>
      quad(
        [
          [0.5, 0, 0, 0.24, 0.06, -1.4, 0, -1.4 / 2.6],
          [0.5, 0, 0, 9.84, 0.06, -2.6, 1, -1],
          [0.5, 0, 0, 9.84, 0.06, 2.6, 1, 1],
          [0.5, 0, 0, 0.24, 0.06, 1.4, 0, 1.4 / 2.6],
        ],
        2,
        true,
      );
    if (set === 'carFar') {
      for (const z of [-0.34, 0.34]) sprite(0.5, 1, z, 0.04, 0); // 먼 단계는 크기를 셰이더가 키운다
      for (const z of [-0.32, 0.32]) sprite(-0.5, 1, z, -0.04, 1);
    } else {
      for (const z of [-0.36, 0.36]) {
        sprite(0.5, 1, z, 0.04, 0);
        sprite(-0.5, 1, z, -0.04, 1);
      }
      bar(0.5, 1, 0.4, 0.04, 0.05, 5);
      bar(-0.5, 1, 0.42, -0.04, 0.05, 6);
    }
    pool();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aAbs', new THREE.Float32BufferAttribute(abs, 3));
  g.setAttribute('aCorner', new THREE.Float32BufferAttribute(corner, 2));
  g.setAttribute('aKind', new THREE.Float32BufferAttribute(kind, 1));
  g.setIndex(index);
  return g;
}

const TRAIN_CARS = 6;
const CAR_LEN = 20;

// aKind 4 = 창문 띠. 칸마다 경로 위 자기 위치라 열차가 휘어짐
function carLightGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const corner: number[] = [];
  const kind: number[] = [];
  const index: number[] = [];
  const x0 = -CAR_LEN / 2 + 1;
  const x1 = CAR_LEN / 2 - 1;
  for (const z of [-1.62, 1.62]) {
    const base = pos.length / 3;
    for (const [x, y, cx, cy] of [
      [x0, 1.5, 0, 0],
      [x1, 1.5, x1 - x0, 0],
      [x1, 2.6, x1 - x0, 1],
      [x0, 2.6, 0, 1],
    ] as const) {
      pos.push(x, y, z);
      corner.push(cx, cy);
      kind.push(4);
    }
    index.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aCorner', new THREE.Float32BufferAttribute(corner, 2));
  g.setAttribute('aKind', new THREE.Float32BufferAttribute(kind, 1));
  g.setIndex(index);
  return g;
}

function withGlass(g: THREE.BufferGeometry, cabin: boolean): THREE.BufferGeometry {
  const normal = g.getAttribute('normal');
  const glass = new Float32Array(normal.count);
  if (cabin)
    for (let i = 0; i < normal.count; i++) glass[i] = Math.abs(normal.getY(i)) < 0.5 ? 1 : 0;
  g.setAttribute('aGlass', new THREE.Float32BufferAttribute(glass, 1));
  return g;
}

function carBodyGeometry(): THREE.BufferGeometry {
  return withGlass(new THREE.BoxGeometry(CAR_LEN - 0.8, 3.2, 3.1).translate(0, 1.8, 0), false);
}

export function trainCars(trains: readonly Vehicle[], paths: readonly Path[]): Vehicle[] {
  const out: Vehicle[] = [];
  for (const t of trains) {
    const len = paths[t.path]?.length ?? 1;
    for (let k = 0; k < TRAIN_CARS; k++) {
      out.push({ ...t, u0: (t.u0 - (k * CAR_LEN) / len + 1) % 1 });
    }
  }
  return out;
}

function lightMaterial(
  shared: NeonUniforms,
  pathTex: THREE.DataTexture,
  schedTex: THREE.DataTexture,
  nearOnly = 0, // m, 0이면 거리 제한 없음, 음수면 그 거리 밖만
): THREE.ShaderMaterial {
  return glowMaterial(shared, GlowMode.vehicle, {
    uniforms: {
      uPath: { value: pathTex },
      uSched: { value: schedTex },
      uVehNear: { value: nearOnly },
      uHead: { value: new THREE.Color(MATERIAL.headlight).multiplyScalar(3.5) },
      uTail: { value: new THREE.Color(MATERIAL.taillight).multiplyScalar(3.2) },
      uGlowA: { value: new THREE.Color(NEON.neonCyan.hex).multiplyScalar(1.6) },
      uGlowB: { value: new THREE.Color(NEON.neonOrange.hex).multiplyScalar(1.6) },
    },
  });
}

// 가까운 차의 창틀, 문, 번호판, 화물칸 골. base는 바탕색, glass는 유리인 정도, glow는 더할 빛
const DETAIL_PARS = /* glsl */ `
float segBar(vec2 p, vec2 c, vec2 h, float w) {
  vec2 d = abs(p - c) - h;
  return 1.0 - smoothstep(-w, w, max(d.x, d.y));
}
float seg7(vec2 p, int d, float w) {
  int bits = d == 0 ? 63 : d == 1 ? 6 : d == 2 ? 91 : d == 3 ? 79 : d == 4 ? 102 : d == 5 ? 109 : d == 6 ? 125 : d == 7 ? 7 : d == 8 ? 127 : 111;
  const vec2 H = vec2(0.13, 0.035);
  const vec2 V = vec2(0.035, 0.12);
  float a = 0.0;
  if ((bits & 1) > 0) a += segBar(p, vec2(0.2, 0.64), H, w);
  if ((bits & 2) > 0) a += segBar(p, vec2(0.36, 0.48), V, w);
  if ((bits & 4) > 0) a += segBar(p, vec2(0.36, 0.16), V, w);
  if ((bits & 8) > 0) a += segBar(p, vec2(0.2, 0.0), H, w);
  if ((bits & 16) > 0) a += segBar(p, vec2(0.04, 0.16), V, w);
  if ((bits & 32) > 0) a += segBar(p, vec2(0.04, 0.48), V, w);
  if ((bits & 64) > 0) a += segBar(p, vec2(0.2, 0.32), H, w);
  return min(a, 1.0);
}
float cellHash(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
vec3 cabinGlow(float y, float tall) { // 승용차 실내는 버스보다 어둡다
  return uCabin * uNight * (1.0 + 3.0 * smoothstep(0.55, 1.0, y)) * mix(0.35, 1.0, smoothstep(0.7, 0.9, tall));
}
void carDetail(int k, inout vec3 base, inout float glass, inout vec3 glow) {
  vec2 q = vMark.xy;
  vec2 w = max(fwidth(q), vec2(1e-4));
  float seed = floor(vMark.z + 0.5);
  if (k == ${LITE.pane}) {
    float post = abs(fract(q.x) - 0.5);
    float open = (1.0 - smoothstep(0.465 - w.x, 0.465 + w.x, post)) * segBar(q, vec2(q.x, 0.5), vec2(1.0, 0.45), w.y);
    float seat = floor(q.x * 2.0);
    float rider = step(0.45, cellHash(seat + seed * 7.0));
    float head = min(0.44, vGlass * 0.5);
    vec2 s = vec2((fract(q.x * 2.0) - 0.5) * 0.7, q.y * vGlass - head); // m, 머리 가운데가 원점
    float body = 1.0 - smoothstep(0.0, 0.03, min(length(s * vec2(1.0, 0.85)) - 0.1, length((s + vec2(0.0, 0.46)) * vec2(1.0, 0.65)) - 0.21));
    glass = open;
    base = mix(vec3(0.015), uGlass, open);
    glow = cabinGlow(q.y, vGlass) * open * (1.0 - 0.85 * body * rider);
  } else if (k == ${LITE.door}) {
    float leaf = abs(abs(q.x) - 0.5);
    float open = (1.0 - smoothstep(0.42 - w.x, 0.42 + w.x, leaf)) * segBar(q, vec2(q.x, 0.52), vec2(1.0, 0.43), w.y);
    glass = open;
    base = mix(vec3(0.03), uGlass, open);
    glow = cabinGlow(q.y, 1.0) * open;
  } else if (k == ${LITE.sign}) {
    float route = 100.0 + floor(cellHash(seed) * (cellHash(seed + 3.0) > 0.5 ? 899.0 : 7899.0));
    float n = route > 999.5 ? 4.0 : 3.0;
    float x = (q.x - 1.5) / 0.6;
    float at = floor(x);
    float px = max(w.x, w.y);
    float lit = 0.0;
    if (at >= 0.0 && at < n) {
      float digit = mod(floor(route / pow(10.0, n - 1.0 - at) + 1e-3), 10.0);
      lit = seg7(vec2((x - at) * 0.6 - 0.1, q.y - 0.18), int(digit + 0.5), px);
    }
    float band = segBar(q, vec2(0.75, 0.5), vec2(0.5, 0.3), px);
    vec3 line = route > 999.5 ? uLites[6] : cellHash(seed + 9.0) > 0.4 ? uLites[3] : uLites[2];
    glass = 0.0;
    base = vec3(0.01);
    glow = (uLites[4] * lit + line * band * 0.5) * mix(0.55, 0.8, uNight);
  } else if (k == ${LITE.rib}) {
    float groove = smoothstep(0.25, 0.4, abs(fract(q.x / 0.32) - 0.5));
    float fine = 1.0 - smoothstep(0.1, 0.3, w.x);
    float rail = 1.0 - segBar(q, vec2(q.x, 0.5), vec2(1.0, 0.46), w.y);
    base = vPaint * (1.0 - 0.45 * mix(0.35, groove, fine) * (1.0 - rail));
  } else if (k == ${LITE.hazard}) {
    float t = abs(fract((q.x + q.y) * 0.5) - 0.5);
    base = mix(vec3(0.02), uLites[4] * 0.35, smoothstep(0.25 - w.x, 0.25 + w.x, t));
  } else {
    float leaf = min(abs(q.x), 1.0 - abs(q.x));
    float line = min(leaf * 0.6, min(q.y, 1.0 - q.y));
    base = vPaint * mix(0.25, 1.0, smoothstep(0.015, 0.015 + w.y, line));
  }
}
`;

// lod 0: 늘 그림, 1: NEAR_R 안만, 2: NEAR_R 밖만
export function bodyMaterial(
  shared: NeonUniforms,
  pathTex: THREE.DataTexture,
  schedTex: THREE.DataTexture,
  lod: 0 | 1 | 2 = 0,
): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ metalness: 0.25, roughness: 0.6 }); // 0.4면 맑은 정오에 해를 받는 비스듬한 면이 블룸으로 번진다
  const glass = new THREE.Color(VEHICLE_SHELL.glass);
  const cabin = new THREE.Color(VEHICLE_SHELL.cabin).multiplyScalar(0.12);
  const lites = [
    new THREE.Color(MATERIAL.headlight).multiplyScalar(1.6),
    new THREE.Color(MATERIAL.taillight).multiplyScalar(1.6),
    new THREE.Color(NEON.neonRed.hex).multiplyScalar(2.2),
    new THREE.Color(VEHICLE_SHELL.patrolBlue).multiplyScalar(2.6),
    new THREE.Color(NEON.neonAmber.hex).multiplyScalar(2),
    new THREE.Color(NEON.neonCyan.hex).multiplyScalar(1.3),
    new THREE.Color(NEON.neonTeal.hex).multiplyScalar(1.1),
  ];
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uPath = { value: pathTex };
    shader.uniforms.uSched = { value: schedTex };
    shader.uniforms.uTime = shared.uTime;
    shader.uniforms.uGlass = { value: glass };
    shader.uniforms.uCabin = { value: cabin };
    shader.uniforms.uNight = shared.uNight;
    shader.uniforms.uLod = { value: new THREE.Vector2(lod, NEAR_R) };
    shader.uniforms.uLites = { value: lites };
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\nuniform vec3 uGlass;\nuniform vec3 uCabin;\nuniform float uNight;\nuniform vec2 uLod;\nuniform vec3 uLites[${lites.length}];\nvarying vec3 vPaint;\nvarying float vGlass;\nvarying float vKeep;\nvarying float vLite;\nvarying float vFlash;\nvarying float vBlink;\nvarying vec3 vMark;\n${DETAIL_PARS}`,
      )
      .replace(
        '#include <clipping_planes_fragment>',
        // 경계 띠에서 두 단계가 서로 겹치지 않는 픽셀 디더로 바뀐다(먼 단계는 잡음을 뒤집어 남은 픽셀을 채움)
        `#include <clipping_planes_fragment>
        int liteK = int(vLite + 0.5);
        float keep = liteK == ${LITE.shadow} ? vKeep * vGlass * 0.8 : vKeep;
        if (keep < 1.0) {
          float lodN = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          if ((uLod.x > 1.5 ? 1.0 - lodN : lodN) >= keep) discard;
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `float paneK = vGlass;
        vec3 panelGlow = vec3(0.0);
        diffuseColor.rgb = mix(vPaint, uGlass, vGlass);
        if (liteK > 0) diffuseColor.rgb = liteK == ${LITE.hub} ? vec3(0.13) : liteK == ${LITE.shadow} ? vec3(0.0) : vec3(0.04);
        if (liteK > ${LITE.shadow}) carDetail(liteK, diffuseColor.rgb, paneK, panelGlow);`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 0.0, liteK == 0 ? vGlass : liteK > ${LITE.shadow} ? paneK : 1.0);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, liteK == ${LITE.shadow} ? 1.0 : 0.08, liteK == ${LITE.shadow} ? 1.0 : paneK);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        if (liteK < ${LITE.shadow}) totalEmissiveRadiance += uCabin * vGlass * uNight; // 밤의 옅은 실내등
        totalEmissiveRadiance += panelGlow;
        if (liteK > 0 && liteK < ${LITE.tire}) totalEmissiveRadiance += (liteK < 3 && vBlink > 0.15 ? uLites[4] : uLites[liteK - 1]) * vFlash * mix(0.35, 1.0, uNight); // 낮에는 낮춰 블룸을 넘지 않게`,
      );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `if (liteK == ${LITE.shadow}) outgoingLight = vec3(0.0); // 반사가 남으면 어두운 노면보다 밝다\n#include <opaque_fragment>`,
    );
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\nuniform float uTime;\nuniform vec2 uLod;\nattribute vec3 iPaint;\nattribute vec3 iDim;\nattribute float aGlass;\nattribute float aLite;\nattribute vec3 aWheel;\nattribute vec3 aAlt;\nvarying vec3 vPaint;\nvarying float vGlass;\nvarying float vKeep;\nvarying float vLite;\nvarying float vFlash;\nvarying float vBlink;\nvarying vec3 vMark;\n#define LOD_BAND ${LOD_BAND.toFixed(1)}\n${PATH_PARS}`,
      )
      .replace(
        '#include <beginnormal_vertex>', // begin_vertex보다 먼저 실행됨
        `vec3 vP = vec3(0.0); vec3 vF = vec3(1.0, 0.0, 0.0); vec3 vR = vec3(0.0, 0.0, 1.0); float vFade = 0.0;
        vehicleFrame(vP, vF, vR, vFade);
        vec3 hullP = position;
        vec3 hullN = normal;
        if (aWheel.z > 0.0) {
          float roll = mod(vehDist / aWheel.z, 6.2831853);
          mat2 spin = mat2(cos(roll), -sin(roll), sin(roll), cos(roll));
          hullP.xy = aWheel.xy + spin * (position.xy - aWheel.xy);
          hullN.xy = spin * normal.xy;
        }
        vKeep = 1.0;
        vLite = aLite;
        vBlink = vehBlink * position.z;
        vMark = vec3(aWheel.xy, iExtra.y);
        float flash = step(0.5, fract(uTime * 1.2 + iExtra.y * 0.37));
        vFlash = aLite > ${(LITE.patrolRed - 0.5).toFixed(1)} && aLite < ${(LITE.patrolRed + 0.5).toFixed(1)} ? flash
          : aLite > ${(LITE.patrolBlue - 0.5).toFixed(1)} && aLite < ${(LITE.patrolBlue + 0.5).toFixed(1)} ? 1.0 - flash
          : aLite > ${(LITE.beacon - 0.5).toFixed(1)} && aLite < ${(LITE.beacon + 0.5).toFixed(1)} ? 0.35 + 0.65 * pow(max(0.5 + 0.5 * sin(uTime * 5.0 + iExtra.y), 0.0), 4.0)
          : abs(aLite - ${LITE.tail.toFixed(1)}) < 0.5 ? 0.8 + 1.1 * vehBrake
          : 1.0;
        if (uLod.x > 0.5) {
          float farT = smoothstep(uLod.y - LOD_BAND, uLod.y + LOD_BAND, distance(cameraPosition, vP));
          vKeep = uLod.x < 1.5 ? 1.0 - farT : farT;
        }
        vKeep *= vFade; // 길 끝에서는 줄어들지 않고 디더로 옅어진다
        vFade = step(1e-3, vKeep); // 0이면 한 점으로 모여 그려지지 않음
        vPaint = iPaint;
        vGlass = aGlass;
        if (uLod.x > 1.5) { // farBoxGeometry: 카메라 쪽 옆면과 끝면으로 뒤집는다
          vec2 toCam = cameraPosition.xz - vP.xz;
          vec2 flip = vec2(dot(toCam, vF.xz) < 0.0 ? -1.0 : 1.0, dot(toCam, vR.xz) < 0.0 ? -1.0 : 1.0);
          if (flip.x * flip.y < 0.0) hullP = aAlt;
          hullP.xz *= flip;
          hullN.xz *= flip;
        }
        vec3 objectNormal = vF * hullN.x + vec3(0.0, hullN.y, 0.0) + vR * hullN.z;
        #ifdef USE_TANGENT
          vec3 objectTangent = vec3(tangent.xyz);
        #endif`,
      )
      .replace(
        '#include <begin_vertex>',
        `vec3 p = hullP * iDim;\nvec3 transformed = vP + (vF * p.x + vec3(0.0, p.y, 0.0) + vR * p.z) * vFade;`,
      );
  };
  m.customProgramCacheKey = () => 'neon-vehicle-body';
  return m;
}

export interface Traffic {
  group: THREE.Group;
  vehicles: number;
  flying: number;
  trains: number;
  setShare(share: number): void;
  drawn(): { vehicles: number; flying: number };
  update(dt: number): void;
  dispose(): void;
}

const SHARE_FADE_S = 1.5;

// 경로마다 첫 차가 모든 둘째 차보다 앞: 앞부분만 그려도 빈 경로가 없음
export function shareOrder(list: readonly Vehicle[]): Vehicle[] {
  const byPath = new Map<number, Vehicle[]>();
  for (const v of list) {
    const g = byPath.get(v.path);
    if (g) g.push(v);
    else byPath.set(v.path, [v]);
  }
  const keyed: { v: Vehicle; k: number }[] = [];
  for (const g of byPath.values()) {
    g.sort((a, z) => a.seed - z.seed);
    g.forEach((v, r) => keyed.push({ v, k: r / g.length }));
  }
  keyed.sort((a, z) => a.k - z.k || a.v.seed - z.v.seed);
  return keyed.map((e) => e.v);
}

export function buildTraffic(
  shared: NeonUniforms,
  paths: readonly Path[],
  vehicles: readonly Vehicle[],
  camera?: THREE.Camera,
  sched: Float32Array = new Float32Array(SCHED_W * 4),
): Traffic {
  const group = new THREE.Group();
  group.name = 'neon-traffic';
  const tex = pathTexture(paths);
  const stex = schedTexture(sched);
  const disposables: { dispose(): void }[] = [tex, stex];
  const kindOf = (v: Vehicle): 'car' | 'fly' | 'train' => {
    const k = paths[v.path]?.kind;
    return k === 'flying' ? 'fly' : k === 'rail' ? 'train' : 'car';
  };
  const cars = shareOrder(vehicles.filter((v) => kindOf(v) === 'car'));
  const flyers = shareOrder(vehicles.filter((v) => kindOf(v) === 'fly'));
  const trains = trainCars(
    vehicles.filter((v) => kindOf(v) === 'train'),
    paths,
  );
  const scaled: { geo: THREE.InstancedBufferGeometry; n: number }[] = [];
  const bm = bodyMaterial(shared, tex, stex);
  const bmNear = bodyMaterial(shared, tex, stex, 1);
  const bmFar = bodyMaterial(shared, tex, stex, 2);
  const lm = lightMaterial(shared, tex, stex);
  const lmNear = lightMaterial(shared, tex, stex, NEAR_R);
  const lmFar = lightMaterial(shared, tex, stex, -NEAR_R);
  disposables.push(bm, bmNear, bmFar, lm, lmNear, lmFar);
  const addMesh = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    name: string,
    lights = false,
  ): THREE.InstancedBufferGeometry => {
    const ig = toInstanced(geo);
    const m = new THREE.Mesh(ig, mat);
    m.name = name;
    m.frustumCulled = false; // 위치는 셰이더가 정함
    m.castShadow = false;
    m.receiveShadow = false;
    if (lights) m.renderOrder = 2;
    group.add(m);
    disposables.push(ig);
    return ig;
  };
  const plain = (
    name: string,
    list: readonly Vehicle[],
    paint: number,
    light: THREE.BufferGeometry,
    body: THREE.BufferGeometry,
    scale: boolean,
  ): void => {
    if (!list.length) return;
    const p = pack(
      paths,
      list,
      () => paint,
      () => ONE,
    );
    const lg = addMesh(light, lm, `${name}-lights`, true);
    attach(lg, p, list.length);
    const bg = addMesh(body, bm, `${name}-bodies`);
    attach(bg, p, list.length);
    if (scale) scaled.push({ geo: lg, n: list.length }, { geo: bg, n: list.length });
  };
  plain(
    'fly',
    flyers,
    VEHICLE_SHELL.flyer,
    lightGeometry('flyer'),
    hullGeometry(FLYER_HULLS),
    true,
  );
  plain('train', trains, VEHICLE_SHELL.train, carLightGeometry(), carBodyGeometry(), false);

  // 지상 차: 멀리는 모든 차를 상자 하나와 불빛 스프라이트로, NEAR_R 안은 고른 차만 새 모델과 라이트 바로
  const nearMeshes: { geo: THREE.InstancedBufferGeometry; data: Packed; model: number }[] = []; // model -1: 불빛, 나머지: CAR_MODELS 번호. 차가 없는 모델은 드로콜도 없다
  let lightsAll: Packed | null = null;
  let bodiesAll: Packed | null = null;
  if (cars.length) {
    const paint = (v: Vehicle): number => vehiclePaint(v.seed);
    lightsAll = pack(paths, cars, paint, lightDim);
    bodiesAll = pack(paths, cars, paint, bodyDim);
    const fl = addMesh(lightGeometry('carFar'), lmFar, 'car-far-lights', true);
    attach(fl, lightsAll, cars.length);
    const fb = addMesh(farBoxGeometry(), bmFar, 'car-far-bodies');
    attach(fb, bodiesAll, cars.length);
    scaled.push({ geo: fl, n: cars.length }, { geo: fb, n: cars.length });
    const nearLights = addMesh(lightGeometry('carNear'), lmNear, 'car-near-lights', true);
    const nearLightData = emptyPacked(NEAR_MAX);
    attach(nearLights, nearLightData, 0, true);
    nearMeshes.push({ geo: nearLights, data: nearLightData, model: -1 });
    CAR_MODELS.forEach((m, model) => {
      const geo = addMesh(carGeometry(m), bmNear, `car-near-${m.name}`);
      const data = emptyPacked(NEAR_MAX);
      attach(geo, data, 0, true);
      nearMeshes.push({ geo, data, model });
    });
  }
  const last = new THREE.Vector3(Infinity, 0, 0);
  const cam = new THREE.Vector3();
  let since = Infinity;
  const refreshNear = (limit: number): void => {
    if (!lightsAll || !bodiesAll) return;
    const pick = nearCars(
      cars,
      paths,
      shared.uTime.value,
      cam,
      NEAR_R + NEAR_MARGIN,
      limit,
      NEAR_MAX,
      sched,
    );
    for (const nm of nearMeshes) {
      let k = 0;
      for (const i of pick) {
        if (nm.model < 0) copySlot(nm.data, k++, lightsAll, i);
        else if (carModel((cars[i] as Vehicle).seed) === nm.model) {
          copySlot(nm.data, k, bodiesAll, i);
          nm.data.iDim.set(ONE, k * 3);
          k++;
        }
      }
      for (const name of Object.keys(SIZES)) {
        const a = nm.geo.getAttribute(name) as THREE.InstancedBufferAttribute;
        a.clearUpdateRanges();
        a.addUpdateRange(0, k * a.itemSize);
        a.needsUpdate = true;
      }
      nm.geo.instanceCount = k;
    }
  };

  let target = 1;
  let current = 1;
  return {
    group,
    vehicles: cars.length,
    flying: flyers.length,
    trains: trains.length / TRAIN_CARS,
    setShare(share) {
      target = Number.isFinite(share) ? clamp(share, 0, 1) : 1;
    },
    drawn() {
      return {
        vehicles: Math.round(cars.length * target),
        flying: Math.round(flyers.length * target),
      };
    },
    update(dt) {
      if (current !== target) {
        const step = dt / SHARE_FADE_S;
        current =
          current < target ? Math.min(target, current + step) : Math.max(target, current - step);
        for (const s of scaled) s.geo.instanceCount = Math.round(s.n * current);
        since = Infinity;
      }
      if (!camera || !nearMeshes.length) return;
      since += dt;
      camera.getWorldPosition(cam);
      if (since < 0.25 && cam.distanceToSquared(last) < 15 * 15) return; // 여유 NEAR_MARGIN 안
      since = 0;
      last.copy(cam);
      refreshNear(Math.round(cars.length * current));
    },
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
}
