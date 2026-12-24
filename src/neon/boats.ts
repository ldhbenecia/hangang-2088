import * as THREE from 'three';
import { RIVER, islandAt, riverFrame, riverOffset, type Bridge, type Layout } from '../city/layout';
import { smoothstep } from '../city/math';
import { riverNearest } from '../city/river';
import { NEON, VEHICLE_SHELL } from '../core/palette';
import { bridgeFrame, pierStations } from '../infra';
import { PATH_PARS, neonMaterial, type NeonUniforms } from './glsl';
import { resample, type Path, type Vehicle } from './lanes';
import { bodyMaterial, pack, pathTexture, schedTexture } from './traffic';
import { LITE, PLAIN, box, hullGeometry, upright, type HullSpec } from './vehicleModels';

export type BoatKind = 'cruise' | 'cargo' | 'taxi';

interface Route {
  id: string;
  x0: number; // m, 강 중심선의 x. 고리의 서쪽 끝과 동쪽 끝
  x1: number;
  k: number; // m, 중심선에서 상행과 하행이 떨어지는 거리
  speed: number; // m/s, 고리마다 하나라 서로 따라잡지 않는다
  boats: readonly BoatKind[];
}

// 잠수교는 수면 위 5 m라 큰 배가 지나지 못한다: 큰 배의 고리는 그 서쪽과 동쪽에 따로 두고 낮은 수상 택시만 밑을 지난다
export const ROUTES: readonly Route[] = [
  {
    id: 'west',
    x0: -1660,
    x1: -230,
    k: 85,
    speed: 5,
    boats: ['cruise', 'cargo', 'cruise', 'cargo'],
  },
  { id: 'banpo', x0: -190, x1: 295, k: 30, speed: 9, boats: ['taxi', 'taxi', 'taxi', 'taxi'] },
  { id: 'east', x0: 345, x1: 1960, k: 54, speed: 5, boats: ['cargo', 'cruise', 'cargo', 'cruise'] },
];

const STEP = 12; // m, 강을 따라 경로 점을 놓는 간격
const EASE = 120; // m, 다리 앞뒤에서 교각 사이로 옮겨 가는 거리

// 다리를 건너는 자리: 교각 사이 빈칸 가운데 중 원하는 물길(k)에 가장 가까운 곳. 섬 위 빈칸은 뺀다
function gate(b: Bridge, k: number): { x: number; k: number } | null {
  const f = bridgeFrame(b);
  const ends = [-f.spanHalf, ...pierStations(b, f), f.spanHalf].sort((p, q) => p - q);
  let best: { x: number; k: number } | null = null;
  for (let i = 1; i < ends.length; i++) {
    const s = ((ends[i - 1] as number) + (ends[i] as number)) / 2;
    const x = f.mid[0] + f.u[0] * s;
    const z = f.mid[2] + f.u[2] * s;
    if (islandAt(x, z)) continue;
    const { cx } = riverNearest(x, z);
    const c = riverFrame(cx);
    const at = (x - c.p.x) * c.south.x + (z - c.p.z) * c.south.z;
    if (!best || Math.abs(at - k) < Math.abs(best.k - k)) best = { x: cx, k: at };
  }
  return best;
}

export function boatPaths(L: Pick<Layout, 'bridges'>): Path[] {
  return ROUTES.map((r) => {
    const lane = (side: -1 | 1): ((x: number) => number) => {
      const gates = L.bridges
        .map((b) => gate(b, side * r.k))
        .filter((g): g is { x: number; k: number } => g !== null && g.x > r.x0 && g.x < r.x1)
        .sort((a, b) => a.x - b.x);
      return (x) => {
        let k = side * r.k;
        let w = 0;
        for (const g of gates) {
          const near = 1 - smoothstep(0, EASE, Math.abs(x - g.x));
          if (near > w) {
            w = near;
            k = side * r.k + (g.k - side * r.k) * near;
          }
        }
        return k;
      };
    };
    const north = lane(-1);
    const south = lane(1);
    const from = r.x0 + r.k;
    const to = r.x1 - r.k;
    const n = Math.ceil((to - from) / STEP);
    const pts: { x: number; z: number }[] = [];
    const turn = (x: number, dir: 1 | -1, ka: number, kb: number): void => {
      const mid = (ka + kb) / 2;
      const half = (ka - kb) / 2;
      for (let i = 1; i < 16; i++) {
        const a = (i / 16) * Math.PI;
        pts.push(riverOffset(x + dir * r.k * Math.sin(a), mid + half * Math.cos(a)));
      }
    };
    for (let i = 0; i <= n; i++) {
      const x = from + ((to - from) * i) / n;
      pts.push(riverOffset(x, south(x)));
    }
    turn(to, 1, south(to), north(to));
    for (let i = n; i >= 0; i--) {
      const x = from + ((to - from) * i) / n;
      pts.push(riverOffset(x, north(x)));
    }
    turn(from, -1, north(from), south(from));
    pts.push(pts[0] as { x: number; z: number });
    const line = resample(
      pts.map((p) => ({ x: p.x, y: RIVER.waterY, z: p.z })),
      512,
    );
    return {
      id: `boat-${r.id}`,
      points: line.points,
      length: line.length,
      closed: true,
      kind: 'bridge',
      fade: 0,
    };
  });
}

export interface Boat extends Vehicle {
  kind: BoatKind;
}

export function planBoats(paths: readonly Path[]): Boat[] {
  return ROUTES.flatMap((r, path) =>
    r.boats.map((kind, i) => ({
      kind,
      path,
      u0: (i + 0.15 * (i % 2)) / r.boats.length, // 고르되 한 치도 어긋나지 않는 간격은 피한다
      speed: r.speed / (paths[path] as Path).length,
      dir: 1 as const,
      lane: 0,
      lift: 0,
      seed: path * 41 + i * 13,
    })),
  );
}

interface Part {
  paint: number;
  hulls: HullSpec[];
}

const DECK = upright(0.1, 0.3, 0.85);
const WHITE = 0xd8dcdc;
const HULL_DARK = 0x24364a;
const BOXES = [0x2f6f78, 0xa8552c, 0xb9b4a6, 0x3f5f8a] as const; // 컨테이너

const hull = (len: number, wid: number, hgt: number, draft: number): HullSpec => ({
  len,
  wid,
  hgt: hgt + draft,
  base: -draft,
  stations: [
    { x: -len / 2, w: 0.86, h: 1, lift: 0 },
    { x: -len / 2 + len * 0.08, w: 1, h: 1, lift: 0 },
    { x: len * 0.22, w: 1, h: 1, lift: 0 },
    { x: len * 0.4, w: 0.66, h: 1, lift: 0.08 },
    { x: len / 2, w: 0.08, h: 1.12, lift: 0.3 },
  ],
  glass: [],
  section: [
    [0.36, 0],
    [0.5, 0.7],
    [0.5, 1],
    [-0.5, 1],
    [-0.5, 0.7],
    [-0.36, 0],
  ],
});

const cabin = (x0: number, x1: number, wid: number, hgt: number, base: number): HullSpec => ({
  ...box(x0, x1, wid, hgt, base, { section: DECK, glass: [2, 6] }),
  pane: 1.8,
});

const slab = (x0: number, x1: number, wid: number, hgt: number, y: number, z = 0): HullSpec =>
  box(x0, x1, wid, hgt, y, { section: PLAIN, z });

const lamp = (
  x0: number,
  x1: number,
  wid: number,
  hgt: number,
  y: number,
  lite: number,
  z = 0,
): HullSpec => box(x0, x1, wid, hgt, y, { section: PLAIN, z, lite });

const both = (f: (z: number) => HullSpec, z: number): HullSpec[] => [f(-z), f(z)];

export function boatParts(kind: BoatKind): Part[] {
  if (kind === 'cruise')
    return [
      { paint: WHITE, hulls: [hull(46, 9.6, 1.8, 0.8)] },
      {
        paint: WHITE,
        hulls: [
          cabin(-20, 12, 8.6, 2.4, 1.7),
          slab(-21, 13.5, 9.4, 0.16, 4.1),
          cabin(-17, 7, 7.4, 2.2, 4.26),
          slab(-19, 8.5, 8.4, 0.16, 6.46),
          ...both((z) => lamp(-21, 13.5, 0.08, 0.14, 4.12, LITE.head, z), 4.72),
          ...both((z) => lamp(-19, 8.5, 0.08, 0.14, 6.48, LITE.head, z), 4.22),
          lamp(-0.2, 0.2, 0.4, 0.4, 7, LITE.head),
          lamp(-21.2, -21, 5, 0.16, 2.2, LITE.tail),
        ],
      },
    ];
  if (kind === 'cargo') {
    const stacks = BOXES.map((paint, c): Part => {
      const hulls: HullSpec[] = [];
      for (let row = 0; row < 5; row++)
        for (const z of [-1, 1])
          for (let h = 0; h < 2; h++)
            if ((row * 3 + (z > 0 ? 1 : 0) + h * 2) % 4 === c && !(h === 1 && row % 3 === 2))
              hulls.push(
                slab(-19 + row * 6.4, -13 + row * 6.4, 2.5, 2.55, 1.3 + h * 2.6, z * 1.35),
              );
      return { paint, hulls };
    });
    return [
      { paint: HULL_DARK, hulls: [hull(48, 8.6, 1.5, 0.9)] },
      ...stacks,
      {
        paint: WHITE,
        hulls: [
          slab(-22.6, -20.4, 5.6, 3.2, 1.4), // 사람이 타지 않아 조타실 대신 센서 기둥이 선다
          slab(14.4, 15, 0.5, 5.4, 1.3),
          lamp(14.3, 15.1, 1.8, 0.3, 6.7, LITE.sensor),
          lamp(-21.8, -21.2, 0.6, 0.3, 4.6, LITE.beacon),
          ...both((z) => lamp(-23, 11, 0.1, 0.16, 1.5, LITE.head, z), 4.2),
          lamp(-22.8, -22.6, 4, 0.16, 2.4, LITE.tail),
        ],
      },
    ];
  }
  return [
    { paint: WHITE, hulls: [hull(11, 3.2, 0.8, 0.4), cabin(-3.8, 2.2, 2.6, 1.5, 0.7)] },
    {
      paint: 0xd29a1e,
      hulls: [
        slab(-4, 2.4, 2.7, 0.12, 2.2),
        lamp(3.4, 3.5, 1.2, 0.1, 0.95, LITE.head),
        lamp(-5.5, -5.4, 1.8, 0.1, 0.6, LITE.tail),
        ...both((z) => lamp(-4, 2.4, 0.05, 0.08, 2.22, LITE.head, z), 1.36),
      ],
    },
  ];
}

export const BOAT_SIZE: Readonly<Record<BoatKind, { len: number; wid: number; top: number }>> = {
  cruise: { len: 46, wid: 9.6, top: 7.5 },
  cargo: { len: 48, wid: 8.6, top: 7 },
  taxi: { len: 11, wid: 3.2, top: 2.4 },
};

const INSTANCE = { iPath: 4, iMotion: 4, iExtra: 4, iPaint: 3, iDim: 3 } as const;

// 배가 열두 척뿐이라 인스턴스 대신 정점마다 배의 값을 적어 종류가 달라도 드로콜 하나로 그린다
function fleetGeometry(paths: readonly Path[], boats: readonly Boat[]): THREE.BufferGeometry {
  const shape = ['position', 'normal', 'aGlass', 'aLite', 'aWheel'] as const;
  const out: Record<string, number[]> = {};
  const size: Record<string, number> = { ...INSTANCE };
  const put = (name: string, v: ArrayLike<number>): void => {
    const to = (out[name] ??= []);
    for (let i = 0; i < v.length; i++) to.push(v[i] as number);
  };
  for (const b of boats)
    for (const part of boatParts(b.kind)) {
      if (!part.hulls.length) continue;
      const g = hullGeometry(part.hulls);
      const n = g.getAttribute('position').count;
      for (const name of shape) {
        const a = g.getAttribute(name);
        size[name] = a.itemSize;
        put(name, a.array);
      }
      const one = pack(
        paths,
        [b],
        () => part.paint,
        () => [1, 1, 1],
      );
      for (const name of Object.keys(INSTANCE) as (keyof typeof INSTANCE)[])
        for (let i = 0; i < n; i++) put(name, one[name]);
      g.dispose();
    }
  const geo = new THREE.BufferGeometry();
  for (const [name, v] of Object.entries(out))
    geo.setAttribute(name, new THREE.Float32BufferAttribute(v, size[name] as number));
  return geo;
}

const WAKE_SEGS = 14;
const WAKE_RISE = 0.12; // m, 수면 위

// 항적: 뒤로 갈수록 벌어지는 얇은 띠. 정점마다 경로에서 자기 자리를 구해 도는 곳에서도 휜다. aWake는 (뒤로 간 거리 0~1, 가로 -1~1, 배 폭의 반, 항적 길이)
function wakeGeometry(paths: readonly Path[], boats: readonly Boat[]): THREE.BufferGeometry {
  const wake: number[] = [];
  const inst: Record<'iPath' | 'iMotion' | 'iExtra', number[]> = {
    iPath: [],
    iMotion: [],
    iExtra: [],
  };
  const index: number[] = [];
  for (const b of boats) {
    const { len, wid } = BOAT_SIZE[b.kind];
    const L = (paths[b.path] as Path).length;
    const reach = len * (b.kind === 'taxi' ? 4 : 2.6);
    const one = pack(
      paths,
      [b],
      () => 0,
      () => [1, 1, 1],
    );
    const base = wake.length / 4;
    for (let i = 0; i <= WAKE_SEGS; i++) {
      const t = i / WAKE_SEGS;
      const back = t * reach - len * 0.46;
      for (const side of [-1, 1]) {
        wake.push(t, side, wid / 2, reach);
        inst.iPath.push(...one.iPath);
        inst.iMotion.push((((b.u0 - back / L) % 1) + 1) % 1, b.speed, 1, 0);
        inst.iExtra.push(...one.iExtra);
      }
      if (i < WAKE_SEGS) {
        const o = base + i * 2;
        index.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(new Float32Array((wake.length / 4) * 3), 3),
  );
  geo.setAttribute('aWake', new THREE.Float32BufferAttribute(wake, 4));
  for (const [name, v] of Object.entries(inst))
    geo.setAttribute(name, new THREE.Float32BufferAttribute(v, 4));
  geo.setIndex(index);
  return geo;
}

const WAKE_VERTEX = /* glsl */ `
  uniform float uTime;
  attribute vec4 aWake;
  varying vec3 vWake;
  varying float vHalf;
  #include <fog_pars_vertex>
  ${PATH_PARS}
  void main() {
    vec3 P; vec3 F; vec3 R; float fade;
    vehicleFrame(P, F, R, fade);
    float halfW = aWake.z * (0.95 + 2.6 * pow(max(aWake.x, 0.0), 0.8));
    vec3 world = P + R * aWake.y * halfW + vec3(0.0, ${WAKE_RISE.toFixed(2)}, 0.0);
    vWake = vec3(aWake.xy, aWake.x * aWake.w);
    vHalf = halfW;
    vec4 mvPosition = viewMatrix * vec4(world, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

// 가장자리로 벌어지는 두 줄의 물결과 가운데의 거품. 밤에는 배 불빛을 받은 만큼만 옅게 남는다
const WAKE_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uNight;
  uniform vec3 uFoam;
  varying vec3 vWake;
  varying float vHalf;
  #include <fog_pars_fragment>
  float wHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float wNoise(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(wHash(i), wHash(i + vec2(1, 0)), f.x), mix(wHash(i + vec2(0, 1)), wHash(i + vec2(1, 1)), f.x), f.y);
  }
  void main() {
    float x = abs(vWake.y);
    vec2 m = vec2(vWake.z - uTime * 1.5, vWake.y * vHalf);
    float n = wNoise(m * vec2(0.5, 0.9)) * 0.6 + wNoise(m * vec2(1.4, 2.3)) * 0.4;
    float arms = smoothstep(0.62, 0.88, x) * (1.0 - smoothstep(0.9, 1.0, x));
    float core = (1.0 - smoothstep(0.1, 0.5, x)) * (1.0 - smoothstep(0.1, 0.75, vWake.x));
    float a = (arms * 0.7 + core) * smoothstep(0.32, 0.72, n) * pow(max(1.0 - vWake.x, 0.0), 1.3) * smoothstep(0.0, 0.04, vWake.x);
    gl_FragColor = vec4(uFoam * a * mix(0.42, 0.09, uNight), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #ifdef USE_FOG
      #ifdef FOG_EXP2
        float fogD = fogDensity * vFogDepth;
        gl_FragColor.rgb *= exp(-fogD * fogD);
      #endif
    #endif
  }
`;

export interface Boats {
  group: THREE.Group;
  dispose(): void;
}

export function buildBoats(shared: NeonUniforms, L: Pick<Layout, 'bridges'>): Boats {
  const group = new THREE.Group();
  group.name = 'neon-boats';
  const paths = boatPaths(L);
  const boats = planBoats(paths);
  const tex = pathTexture(paths);
  const stex = schedTexture(new Float32Array(1024 * 4));
  const cabinLight = new THREE.Color(VEHICLE_SHELL.trainCabin).multiplyScalar(0.3);
  const mat = bodyMaterial(shared, tex, stex, 0, cabinLight);
  const geo = fleetGeometry(paths, boats);
  const body = new THREE.Mesh(geo, mat);
  body.name = 'boats';
  const wakeGeo = wakeGeometry(paths, boats);
  const wakeMat = neonMaterial(shared, {
    additive: true,
    side: THREE.DoubleSide,
    uniforms: {
      uPath: { value: tex },
      uSched: { value: stex },
      uFoam: { value: new THREE.Color(NEON.neonCyan.hex).lerp(new THREE.Color(0xffffff), 0.82) },
    },
    vertexShader: WAKE_VERTEX,
    fragmentShader: WAKE_FRAGMENT,
  });
  const wake = new THREE.Mesh(wakeGeo, wakeMat);
  wake.name = 'boat-wakes';
  wake.renderOrder = 1;
  for (const m of [body, wake]) {
    m.frustumCulled = false; // 위치는 셰이더가 정함
    group.add(m);
  }
  return {
    group,
    dispose() {
      for (const d of [tex, stex, mat, geo, wakeGeo, wakeMat]) d.dispose();
    },
  };
}
