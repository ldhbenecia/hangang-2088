import * as THREE from 'three';
import { NEON } from '../core/palette';
import type { Env } from '../core/types';
import type { CrossingWindow } from './signals';
import type { NeonUniforms } from './glsl';
import { RobotKind, RobotMode, type Robot } from './robots';
import { TRACK_GLSL } from './sidewalks';
import { WAIT, WalkerIndex, crossingPlan } from './walkers';

export const ROBOT_MAX = 180;
const ROBOT_LOW = 70;
const RADIUS = 140; // m
const CELL = 40; // m
const MAX_CAM_Y = 160; // m
const LOOK_MAX = 900; // m, 높은 카메라가 보는 지면까지 수평 거리 상한

export const Part = { shell: 0, dark: 1, accent: 2, beacon: 3, screen: 4, ring: 5 } as const;

export type Face = 'px' | 'nx' | 'py' | 'ny' | 'pz' | 'nz';
export const SIDES: readonly Face[] = ['px', 'nx', 'pz', 'nz'];
const NO_BOTTOM: readonly Face[] = ['px', 'nx', 'py', 'pz', 'nz'];

export type P3 = readonly [number, number, number];

export class Builder {
  pos: number[] = [];
  nrm: number[] = [];
  kind: number[] = [];
  part: number[] = [];
  pivot: number[] = [];
  k = 0;
  piv: readonly [number, number, number, number] = [0, 0, 0, -1];

  private vert(q: P3, n: P3, p: number): void {
    this.pos.push(...q);
    this.nrm.push(...n);
    this.kind.push(this.k);
    this.part.push(p);
    this.pivot.push(...this.piv);
  }

  quad(a: P3, b: P3, c: P3, d: P3, p: number): void {
    const u = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const v = new THREE.Vector3(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
    const n = u.cross(v).normalize();
    const nn: P3 = [n.x, n.y, n.z];
    for (const q of [a, b, c, a, c, d]) this.vert(q, nn, p);
  }

  box(
    x0: number,
    x1: number,
    y0: number,
    y1: number,
    z0: number,
    z1: number,
    p: number,
    faces: readonly Face[] = NO_BOTTOM,
  ): void {
    const has = (f: Face): boolean => faces.includes(f);
    if (has('px')) this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], p);
    if (has('nx')) this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], p);
    if (has('py')) this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], p);
    if (has('ny')) this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], p);
    if (has('pz')) this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], p);
    if (has('nz')) this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], p);
  }

  prism(
    n: number,
    r0: number,
    r1: number,
    y0: number,
    y1: number,
    p: number,
    cap = -1,
    sx = 1,
    sz = 1,
  ): void {
    const at = (i: number, r: number, y: number): P3 => {
      const a = (i / n) * Math.PI * 2 + Math.PI / n;
      return [Math.sin(a) * r * sx, y, Math.cos(a) * r * sz];
    };
    for (let i = 0; i < n; i++) {
      this.quad(at(i, r0, y0), at(i + 1, r0, y0), at(i + 1, r1, y1), at(i, r1, y1), p);
    }
    if (cap < 0) return;
    for (let i = 0; i < n; i++) {
      const a = at(i, r1, y1);
      const b = at(i + 1, r1, y1);
      for (const q of [[0, y1, 0] as const, a, b]) this.vert(q, [0, 1, 0], cap);
    }
  }

  ring(n: number, r0: number, r1: number, y: number, p: number): void {
    const at = (i: number, r: number): P3 => {
      const a = (i / n) * Math.PI * 2;
      return [Math.sin(a) * r, y, Math.cos(a) * r];
    };
    for (let i = 0; i < n; i++) this.quad(at(i, r1), at(i + 1, r1), at(i + 1, r0), at(i, r0), p);
  }
}

export function robotBuffers(B: Builder): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(B.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(B.nrm, 3));
  g.setAttribute('aKind', new THREE.Float32BufferAttribute(B.kind, 1));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(B.part, 1));
  g.setAttribute('aPivot', new THREE.Float32BufferAttribute(B.pivot, 4));
  return g;
}

// 종류마다 몸을 한 지오메트리에 모은다. 셰이더가 인스턴스 종류가 아닌 부분을 접어서 드로콜 하나로 그린다
export function robotGeometry(): THREE.BufferGeometry {
  const B = new Builder();
  const { shell, dark, accent, beacon, screen, ring } = Part;

  B.k = RobotKind.delivery;
  B.box(-0.27, 0.27, 0.16, 0.6, -0.36, 0.36, shell);
  B.box(-0.275, 0.275, 0.54, 0.6, -0.365, 0.365, accent, SIDES);
  for (const sx of [-1, 1]) {
    for (const z of [-0.26, 0, 0.26]) {
      const [x0, x1] = sx > 0 ? [0.27, 0.32] : [-0.32, -0.27];
      B.box(x0, x1, 0, 0.19, z - 0.09, z + 0.09, dark, [sx > 0 ? 'px' : 'nx', 'py', 'pz', 'nz']);
    }
  }
  B.box(0.19, 0.22, 0.6, 1.05, -0.33, -0.3, accent, SIDES);

  B.k = RobotKind.cleaner;
  B.box(-0.28, 0.28, 0.07, 0.34, -0.42, 0.42, shell);
  B.box(-0.3, 0.3, 0, 0.08, -0.44, 0.44, dark, SIDES);
  B.box(-0.18, 0.18, 0.34, 0.35, -0.3, 0.3, accent, ['py']);
  B.box(-0.06, 0.06, 0.34, 0.45, -0.38, -0.26, beacon);

  B.k = RobotKind.patrol;
  B.box(-0.3, 0.3, 0.04, 0.3, -0.34, 0.34, dark);
  B.prism(6, 0.27, 0.2, 0.3, 1.15, shell);
  B.prism(6, 0.2, 0.16, 1.15, 1.4, shell, shell);
  B.prism(6, 0.205, 0.195, 1.22, 1.3, screen);
  B.prism(6, 0.09, 0.08, 1.4, 1.52, beacon, beacon);

  B.k = RobotKind.guide;
  B.prism(8, 0.32, 0.3, 0, 0.06, accent);
  B.prism(6, 0.24, 0.14, 0.06, 1.0, shell);
  B.box(-0.24, 0.24, 1.0, 1.36, -0.08, 0.08, shell);
  B.box(-0.21, 0.21, 1.04, 1.32, 0.081, 0.081, screen, ['pz']);

  B.k = RobotKind.quad;
  B.box(-0.17, 0.17, 0.42, 0.62, -0.4, 0.4, shell);
  B.box(-0.1, 0.1, 0.5, 0.65, 0.4, 0.56, dark);
  B.box(-0.08, 0.08, 0.55, 0.6, 0.561, 0.561, screen, ['pz']);
  B.box(-0.171, 0.171, 0.5, 0.54, -0.3, 0.3, accent, ['px', 'nx']);
  for (const [x, z, ph] of [
    [-0.13, 0.3, 0],
    [0.13, 0.3, 1],
    [-0.13, -0.3, 1],
    [0.13, -0.3, 0],
  ] as const) {
    B.piv = [x, 0.44, z, ph];
    B.box(x - 0.04, x + 0.04, 0, 0.44, z - 0.04, z + 0.04, dark, SIDES);
  }
  B.piv = [0, 0, 0, -1];

  B.k = RobotKind.biped;
  for (const [sx, ph] of [
    [-1, 0],
    [1, 1],
  ] as const) {
    B.piv = [sx * 0.085, 0.82, 0, ph];
    B.box(sx * 0.085 - 0.045, sx * 0.085 + 0.045, 0, 0.82, -0.06, 0.06, dark, SIDES);
    B.piv = [sx * 0.235, 1.34, 0, 1 - ph];
    B.box(sx * 0.235 - 0.035, sx * 0.235 + 0.035, 0.92, 1.36, -0.05, 0.05, dark, SIDES);
  }
  B.piv = [0, 0, 0, -1];
  B.box(-0.15, 0.15, 0.78, 0.9, -0.09, 0.09, dark, SIDES);
  B.box(-0.19, 0.19, 0.9, 1.38, -0.11, 0.11, shell);
  B.box(-0.195, 0.195, 1.12, 1.17, -0.115, 0.115, accent, SIDES);
  B.box(-0.11, 0.11, 1.42, 1.66, -0.12, 0.12, shell);
  B.box(-0.09, 0.09, 1.5, 1.56, 0.121, 0.121, screen, ['pz']);

  B.k = RobotKind.dock;
  B.ring(10, 0.45, 0.6, 0.03, ring);

  return robotBuffers(B);
}

const VERT_PARS = /* glsl */ `
uniform float uTime;
uniform float uGain;
uniform float uPower;
uniform float uNight;
uniform vec2 uGrow;
uniform vec3 uBeaconA;
uniform vec3 uBeaconB;
uniform vec3 uBeaconC;
attribute float aKind;
attribute float aPart;
attribute vec4 aPivot;
attribute vec4 iA;
attribute vec4 iB;
attribute vec4 iT;
attribute vec4 iX;
attribute vec2 iK;
attribute vec3 iShell;
attribute vec3 iAccent;
varying vec3 vCol;
varying vec3 vGlow;
${TRACK_GLSL}
void robotFrame(out vec3 P, out vec2 F, out float moving) {
  vec3 a = iA.xyz;
  vec3 b = iB.xyz;
  moving = 0.0;
  if (iA.w < 0.5) {
    trackFrame(a, b, iT.x, iT.y, iT.z, iB.w, uTime, P, F);
    moving = 1.0;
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
    F = (b.xz - a.xz) / len * fwd;
  } else {
    float yaw = iK.y;
    if (iK.x == 3.0) yaw += uTime * 0.25 * (iT.w > 0.5 ? 1.0 : -1.0); // 안내 로봇은 천천히 돈다
    if (iK.x == 2.0) yaw += sin(uTime * 0.35 + iT.w * 6.28) * 0.9; // 순찰 로봇은 좌우를 훑는다
    if (iK.x == 7.0) yaw += sin(uTime * 0.22 + iT.w * 6.28) * 1.3; // 로봇 팔은 천천히 좌우로 옮긴다
    if (iK.x == 12.0 || iK.x == 13.0) yaw += uTime * (iK.x == 12.0 ? 0.08 : 0.3);
    P = a;
    if (iK.x == 12.0) P.y += sin(uTime * 1.1 + iT.w * 6.28) * 0.05; // 물결에 뜬다
    if (iK.x == 13.0) {
      P.y += sin(uTime * 0.7 + iT.w * 6.28) * 0.5;
      P.xz += 2.5 * vec2(sin(uTime * 0.31 + iT.w * 6.28), cos(uTime * 0.23 + iT.w * 17.0)); // 설비 위를 훑는다
    }
    F = vec2(sin(yaw), cos(yaw));
  }
}
`;

export interface Robots {
  mesh: THREE.Mesh;
  count: number;
  update(camera: THREE.Camera, env: Env): void;
  dispose(): void;
}

export interface RobotSet {
  name: string;
  geometry: () => THREE.BufferGeometry;
  max: number;
  low: number;
  radius: number; // m
  minY?: number; // m, 카메라가 이보다 낮으면 그리지 않는다
  maxY?: number;
  look?: boolean; // 카메라 자리 대신 바라보는 지면 둘레에서 고른다
  grow?: readonly [number, number]; // 이 거리(m)부터 거리에 비례해 키우고, 배율은 둘째 값까지
}

const STREET: RobotSet = {
  name: 'neon-robots',
  geometry: robotGeometry,
  max: ROBOT_MAX,
  low: ROBOT_LOW,
  radius: RADIUS,
};
const FREE: CrossingWindow = { period: 0, open: [0, 0] }; // 도로가 아닌 왕복(road < 0)

const dir = new THREE.Vector3();
// 화면 가운데가 닿는 지면. 수평선을 보면 LOOK_MAX 앞
export function lookPoint(camera: THREE.Camera, out: THREE.Vector3): THREE.Vector3 {
  camera.getWorldDirection(dir);
  const flat = Math.hypot(dir.x, dir.z);
  const down = Math.max(-dir.y, 1e-3);
  const reach = Math.min((camera.position.y / down) * flat, LOOK_MAX);
  const k = flat > 1e-6 ? reach / flat : 0;
  return out.set(camera.position.x + dir.x * k, 0, camera.position.z + dir.z * k);
}

// 같은 셰이더라 세트를 더해도 프로그램은 하나다(드로콜만 하나씩)
export function buildRobots(
  shared: NeonUniforms,
  robots: readonly Robot[],
  windowAt: (roadId: number, s: number) => CrossingWindow,
  set: RobotSet = STREET,
): Robots {
  const max = set.max;
  const index = new WalkerIndex(robots);
  const plans = robots.map((r) =>
    r.mode === RobotMode.cross
      ? crossingPlan(
          { kind: WAIT, a: r.a, b: r.b, speed: r.speed },
          r.road < 0 ? FREE : windowAt(r.road, r.s),
          r.seed,
        )
      : null,
  );
  const base = set.geometry();
  const geo = new THREE.InstancedBufferGeometry();
  for (const [name, attr] of Object.entries(base.attributes)) geo.setAttribute(name, attr);
  const data = {
    iA: new Float32Array(max * 4),
    iB: new Float32Array(max * 4),
    iT: new Float32Array(max * 4),
    iX: new Float32Array(max * 4),
    iK: new Float32Array(max * 2),
    iShell: new Float32Array(max * 3),
    iAccent: new Float32Array(max * 3),
  };
  const attrs = Object.entries(data).map(([name, arr]) => {
    const a = new THREE.InstancedBufferAttribute(arr, arr.length / max);
    a.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute(name, a);
    return a;
  });
  geo.instanceCount = 0;

  const mat = new THREE.MeshStandardMaterial({ roughness: 0.45, metalness: 0.2 });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uTime: shared.uTime,
      uGain: shared.uGain,
      uPower: shared.uPower,
      uNight: shared.uNight,
      uGrow: { value: new THREE.Vector2(...(set.grow ?? [1e6, 1])) },
      uBeaconA: { value: new THREE.Color(NEON.neonRed.hex) },
      uBeaconB: { value: new THREE.Color(NEON.neonCyan.hex) },
      uBeaconC: { value: new THREE.Color(NEON.neonAmber.hex) },
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_PARS}`)
      .replace(
        '#include <beginnormal_vertex>',
        `vec3 rP; vec2 rF2; float rMove;
        robotFrame(rP, rF2, rMove);
        vec3 rF = vec3(rF2.x, 0.0, rF2.y);
        vec3 rR = vec3(rF2.y, 0.0, -rF2.x);
        float rShow = abs(aKind - iK.x) < 0.5 ? 1.0 : 0.0;
        vec3 local = position;
        vec3 lNormal = normal;
        if (aPivot.w >= 0.0) {
          float rate = iK.x == 5.0 || iK.x == 9.0 ? 7.0 : 10.0;
          float ang = rMove * 0.45 * sin(uTime * rate * iB.w + aPivot.w * 3.14159 + iT.w * 6.28);
          if (aPivot.w > 1.5) ang = 0.35 + 0.45 * sin(uTime * 0.5 + iT.w * 6.28); // 서 있어도 늘 움직이는 관절
          float c = cos(ang);
          float s = sin(ang);
          vec3 v = local - aPivot.xyz;
          local = aPivot.xyz + vec3(v.x, v.y * c - v.z * s, v.y * s + v.z * c);
          lNormal = vec3(lNormal.x, lNormal.y * c - lNormal.z * s, lNormal.y * s + lNormal.z * c);
        }
        if (iK.x == 5.0) rP.y += rMove * abs(sin(uTime * 3.5 * iB.w + iT.w * 6.28)) * 0.03;
        float grow = clamp(distance(cameraPosition, rP) / uGrow.x, 1.0, uGrow.y);
        float lit = uGain * uPower;
        float pulse = 0.85 + 0.15 * sin(uTime * 2.0 + iT.w * 40.0);
        vCol = aPart < 0.5 ? iShell : (aPart < 1.5 || aPart > 2.5 && aPart < 3.5 ? iShell * 0.16 + 0.015 : iAccent * 0.3);
        vGlow = aPart < 0.5 ? iShell * 0.07 * uNight * uPower : vec3(0.0); // 밤에 흰 몸체가 사람 실루엣과 갈리게
        if (aPart > 1.5 && aPart < 2.5) vGlow = iAccent * 1.6 * pulse * lit;
        if (aPart > 3.5 && aPart < 4.5) vGlow = iAccent * 2.2 * lit;
        if (aPart > 4.5) vGlow = iAccent * (0.5 + 0.4 * sin(uTime * 1.3 + iT.w * 9.0)) * lit;
        if (aPart > 2.5 && aPart < 3.5) {
          float blink = step(0.5, fract(uTime * 1.1 + iT.w));
          vGlow = (iK.x == 2.0 ? mix(uBeaconA, uBeaconB, blink) : uBeaconC * (0.4 + 0.6 * blink)) * 1.5 * lit;
        }
        vec3 objectNormal = rR * lNormal.x + vec3(0.0, lNormal.y, 0.0) + rF * lNormal.z;
        #ifdef USE_TANGENT
          vec3 objectTangent = vec3(tangent.xyz);
        #endif`,
      )
      .replace(
        '#include <begin_vertex>',
        'vec3 transformed = rP + (rR * local.x + vec3(0.0, local.y, 0.0) + rF * local.z) * rShow * grow;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCol;\nvarying vec3 vGlow;')
      .replace('#include <color_fragment>', 'diffuseColor.rgb = vCol;')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vGlow;',
      );
  };
  mat.customProgramCacheKey = () => 'neon-robot';

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = set.name;
  mesh.frustumCulled = false;

  const color = new THREE.Color();
  const focus = new THREE.Vector3();
  let cellX = Number.NaN;
  let cellZ = Number.NaN;
  let cap = max;
  const select = (x: number, z: number): void => {
    const ids = index.near(x, z, set.radius, cap);
    ids.forEach((id, i) => {
      const r = robots[id];
      if (!r) return;
      const p = plans[id];
      data.iA.set([r.a[0], r.a[1], r.a[2], r.mode], i * 4);
      data.iB.set([r.b[0], r.b[1], r.b[2], r.speed], i * 4);
      data.iT.set([r.side, r.shift, r.phase, r.seed], i * 4);
      data.iX.set(p ? [p.period, p.t0, p.start, p.speed] : [0, 0, 0, 0], i * 4);
      data.iK.set([r.kind, r.yaw], i * 2);
      color.setHex(r.shell).toArray(data.iShell, i * 3);
      color.setHex(r.accent).toArray(data.iAccent, i * 3);
    });
    for (const a of attrs) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, ids.length * a.itemSize);
      a.needsUpdate = true;
    }
    geo.instanceCount = ids.length;
  };

  return {
    mesh,
    count: robots.length,
    update(camera, env) {
      const eye = camera.position;
      mesh.visible = eye.y < (set.maxY ?? MAX_CAM_Y) && eye.y >= (set.minY ?? -Infinity);
      if (!mesh.visible) return;
      focus.copy(eye);
      if (set.look) lookPoint(camera, focus);
      const cx = Math.floor(focus.x / CELL);
      const cz = Math.floor(focus.z / CELL);
      const want = env.quality === 'low' ? set.low : max;
      if (cx === cellX && cz === cellZ && want === cap) return;
      cap = want;
      cellX = cx;
      cellZ = cz;
      select(focus.x, focus.z);
    },
    dispose() {
      geo.dispose();
      base.dispose();
      mat.dispose();
    },
  };
}
