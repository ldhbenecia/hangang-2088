import * as THREE from 'three';
import { VEHICLE_SHELL } from '../core/palette';
import type { Vec3 } from '../core/types';
import { SCHED_W, type NeonUniforms } from './glsl';
import { toInstanced } from './geom';
import { resample, type Path, type Vehicle } from './lanes';
import { attach, bodyMaterial, pack, pathTexture, schedTexture } from './traffic';
import {
  LITE,
  PLAIN,
  box,
  carGeometry,
  panel,
  upright,
  type CarModel,
  type HullSpec,
  type Panel,
} from './vehicleModels';

type Tracks = ReadonlyMap<
  string,
  readonly { points: readonly Vec3[]; stops?: readonly number[] }[]
>;

export const TRAIN_CARS = 4;
export const CAR_PITCH = 16; // m, 네 량이 승강장 길이(infra STATION_LEN 64)와 같다
export const TRAIN_LEN = TRAIN_CARS * CAR_PITCH;
export const TRAIN_HEADWAY_S = 40;
export const DWELL_S = 12;
const SPEED = 18; // m/s, 약 65 km/h
const EASE = 1.1; // m/s², 역 앞뒤의 가감속
const MAX_SAMPLES = 128;

export interface RailLine {
  path: Path;
  stops: number[]; // m, 진행 방향 거리
}

export function railLines(tracks: Tracks): RailLine[] {
  const out: RailLine[] = [];
  for (const [id, list] of tracks) {
    list.forEach((t, i) => {
      if (t.points.length < 2) return;
      let len = 0; // 경로 셰이더는 등간격을 가정
      t.points.forEach((q, k) => {
        const p = t.points[k - 1];
        if (p) len += Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z);
      });
      if (len < 2) return;
      const r = resample([...t.points], Math.min(MAX_SAMPLES, Math.ceil(len / 2) + 1));
      const oneWay = i % 2 === 0 ? 1 : -1;
      out.push({
        path: {
          id: `rail-${id}-${i}`,
          points: r.points,
          length: r.length,
          closed: false,
          kind: 'bridge',
          fade: 1, // 선로 끝 터널(infra PORTAL_LEN)과 교대 안에서만 옅어진다
          oneWay,
        },
        stops: (t.stops ?? []).map((s) => (oneWay > 0 ? s : r.length - s)).sort((a, b) => a - b),
      });
    });
  }
  return out;
}

export interface Run {
  period: number; // s, 한 편성이 다시 들어오기까지. TRAIN_HEADWAY_S의 배수
  loop: number; // m, 숨은 구간까지 한 바퀴
  segs: { t: number; x: number; v: number; a: number }[]; // x는 편성 가운데, 숨은 시작점에서
}

// 편성 전체가 숨은 자리(-TRAIN_LEN)에서 들어와 역마다 서고 끝 너머로 나간다
export function trainRun(length: number, stops: readonly number[]): Run {
  const segs: Run['segs'] = [];
  let t = 0;
  let x = 0;
  let v = SPEED;
  const push = (dt: number, a: number): void => {
    if (dt <= 1e-6) return;
    segs.push({ t, x, v, a });
    x += (v + (a * dt) / 2) * dt;
    v += a * dt;
    t += dt;
  };
  const brake = (SPEED * SPEED) / (2 * EASE);
  for (const s of stops) {
    const at = s + TRAIN_LEN;
    const need = at - x - (v < SPEED ? brake : 0); // 앞 역에서 막 떠났으면 가속 거리도 뺀다
    if (need < brake) continue; // 다 줄이지 못하는 역은 지나친다
    if (v < SPEED) push(SPEED / EASE, EASE);
    push((at - brake - x) / SPEED, 0);
    push(SPEED / EASE, -EASE);
    v = 0;
    x = at;
    push(DWELL_S, 0);
  }
  if (v < SPEED) push(SPEED / EASE, EASE);
  v = SPEED;
  const end = length + 2 * TRAIN_LEN;
  const period = Math.ceil((t + Math.max(0, end - x) / SPEED) / TRAIN_HEADWAY_S) * TRAIN_HEADWAY_S;
  push(period - t, 0);
  return { period, loop: x, segs };
}

export function planTrains(lines: readonly RailLine[]): { cars: Vehicle[]; sched: Float32Array } {
  const texels: number[] = [];
  const cars: Vehicle[] = [];
  lines.forEach(({ path, stops }, i) => {
    const L = path.length;
    const run = trainRun(L, stops);
    const base = texels.length / 4;
    texels.push(run.period, run.loop / L, run.segs.length, TRAIN_LEN / L);
    for (const q of run.segs) texels.push(q.t, q.x / L, q.v / L, q.a / L);
    const shift = ((i * 0.618) % 1) * TRAIN_HEADWAY_S; // 나란한 선로의 열차가 한꺼번에 지나가지 않게
    for (let n = 0; n < run.period / TRAIN_HEADWAY_S; n++)
      for (let k = 0; k < TRAIN_CARS; k++)
        cars.push({
          path: i,
          u0: 0,
          speed: 0,
          dir: path.oneWay ?? 1,
          lane: 0,
          lift: 0,
          seed: i * 97 + n * 31 + k * 7,
          sched: {
            base,
            phase: shift + n * TRAIN_HEADWAY_S,
            back: ((k + 0.5) * CAR_PITCH - TRAIN_LEN / 2) / L,
          },
        });
  });
  const sched = new Float32Array(Math.max(1, Math.ceil(texels.length / 4 / SCHED_W)) * SCHED_W * 4);
  sched.set(texels);
  return { cars, sched };
}

const WID = 3.1; // m, 튜브와 승강장 사이에 드는 폭(tests/infra-maglev)
const HGT = 3.3;
const WALL = upright(0.1, 0.36, 0.78);
const HALF = CAR_PITCH / 2 - 0.25;

function trainCar(kind: 'nose' | 'middle' | 'tail'): CarModel {
  const s = kind === 'tail' ? -1 : 1;
  const middle = kind === 'middle';
  const wall = middle ? HALF : 2.2; // 곧은 벽이 끝나는 자리
  const span = (a: number, b: number): [number, number] => [
    Math.min(a * s, b * s),
    Math.max(a * s, b * s),
  ];
  const [x0, x1] = span(-HALF, wall);
  const cabin: HullSpec = {
    len: x1 - x0,
    wid: WID,
    hgt: HGT,
    base: 0.08,
    stations: [
      { x: x0, w: 1, h: 1, lift: 0 },
      { x: x1, w: 1, h: 1, lift: 0 },
    ],
    section: WALL,
    glass: [2, 6],
    pane: 1.6,
  };
  const nose: HullSpec = {
    ...cabin,
    stations: [
      { x: 2.2, w: 1, h: 1, lift: 0 },
      { x: 4.2, w: 0.96, h: 0.93, lift: 0.01 },
      { x: 6.3, w: 0.8, h: 0.62, lift: 0.04 },
      { x: HALF, w: 0.5, h: 0.3, lift: 0.1 },
    ]
      .map((q) => ({ ...q, x: q.x * s }))
      .sort((p, q) => p.x - q.x),
    glass: [3, 4, 5], // 앞 유리
    glassFrom: 1,
    glassTo: 2,
  };
  delete nose.pane;
  const [lampA, lampB] = span(HALF - 0.05, HALF + 0.05);
  const panels: Panel[] = [];
  for (const face of ['left', 'right'] as const)
    for (const c of middle ? [-4.8, 0, 4.8] : [-4.8 * s, 0])
      panels.push(panel(face, WID / 2 + 0.015, c, 1.4, 0.4, 2.62, LITE.door));
  const plain = { section: PLAIN };
  return {
    name: 'bus',
    share: 0,
    lightY: 0,
    wheels: { x: [], r: 0 },
    hulls: [
      cabin,
      ...[-1.15, 1.15].map((z) => box(-HALF * 0.86, HALF * 0.86, 0.5, 0.5, -0.4, { z, ...plain })), // 가이드웨이를 감싸는 치마
      ...[-1, 1].map((z) =>
        box(x0, x1, 0.04, 0.07, 1.06, { z: z * (WID / 2 + 0.02), lite: LITE.head, ...plain }),
      ),
      ...(middle
        ? []
        : [
            nose,
            box(lampA, lampB, 1.5, 0.16, 0.86, {
              lite: kind === 'nose' ? LITE.head : LITE.tail,
              ...plain,
            }),
          ]),
      ...(kind === 'tail'
        ? []
        : [box(-HALF - 0.5, -HALF, 2.4, 2.6, 0.35, { lite: LITE.tire, ...plain })]),
    ],
    panels,
  };
}

export interface Trains {
  group: THREE.Group;
  count: number;
  dispose(): void;
}

export function buildTrains(shared: NeonUniforms, tracks: Tracks): Trains {
  const group = new THREE.Group();
  group.name = 'neon-trains';
  const lines = railLines(tracks);
  const { cars, sched } = planTrains(lines);
  if (!cars.length) return { group, count: 0, dispose: () => undefined };
  const paths = lines.map((l) => l.path);
  const tex = pathTexture(paths);
  const stex = schedTexture(sched);
  const cabin = new THREE.Color(VEHICLE_SHELL.trainCabin).multiplyScalar(0.3);
  const mat = bodyMaterial(shared, tex, stex, 0, cabin);
  const geos = (['nose', 'middle', 'tail'] as const).map((kind) => {
    const list = cars.filter((_, i) => {
      const k = i % TRAIN_CARS;
      return kind === (k === 0 ? 'nose' : k === TRAIN_CARS - 1 ? 'tail' : 'middle');
    });
    const geo = toInstanced(carGeometry(trainCar(kind)));
    attach(
      geo,
      pack(
        paths,
        list,
        () => VEHICLE_SHELL.train,
        () => [1, 1, 1],
      ),
      list.length,
    );
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = `train-${kind}`;
    mesh.frustumCulled = false; // 위치는 셰이더가 정함
    group.add(mesh);
    return geo;
  });
  return {
    group,
    count: cars.length / TRAIN_CARS,
    dispose() {
      for (const d of [tex, stex, mat, ...geos]) d.dispose();
    },
  };
}
