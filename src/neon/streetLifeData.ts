import type { Layout } from '../city/layout';
import { districtAt } from '../city/layout';
import type { DistrictKind } from '../city/types';
import { lookOf } from './peopleLook';
import { RobotMode, type Robot } from './robots';
import { isRoute } from './sidewalks';
import { STAND, WALK, type Walker } from './walkerMotion';
import type { StreetLife } from './walkers';

// 사람 한 명의 값. 셰이더가 읽는 텍셀 순서 그대로라 고를 때 옮겨 담기만 한다
export const FLOATS = 28;
export const At = {
  kind: 3,
  speed: 7,
  phase: 8,
  delay: 9,
  act: 10,
  hash: 11,
  x: 12,
  top: 16,
  outfit: 19,
  umbrella: 20,
  accent: 23,
  trim: 24,
  pose: 27,
} as const;

export interface People {
  data: Float32Array<ArrayBuffer>;
  spot: Float32Array<ArrayBuffer>; // 사람마다 트랙 가운데 x, y, z와 반길이
  waits: Float32Array<ArrayBuffer>; // 횡단 대기: 사람 번호, 도로 id, 도로 a에서 건너는 자리까지(m)
}

const linear = (v: number): number =>
  v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); // THREE.Color가 sRGB 16진수에 하는 변환

// 가운데 x 순서로 담는다. 고를 때 카메라 둘레만 훑기 위해서다
export function* packPeopleSteps(
  all: readonly Walker[],
  kindOf: (w: Walker) => DistrictKind = ({ a, b }) =>
    districtAt((a[0] + b[0]) / 2, (a[2] + b[2]) / 2),
): Generator<void, People> {
  const walkers = [...all].sort((p, q) => p.a[0] + p.b[0] - q.a[0] - q.b[0]);
  const data = new Float32Array(walkers.length * FLOATS);
  const spot = new Float32Array(walkers.length * 4);
  const waits: number[] = [];
  const colors = new Map<number, readonly number[]>();
  const rgb = (hex: number): readonly number[] => {
    let c = colors.get(hex);
    if (!c) colors.set(hex, (c = [16, 8, 0].map((k) => linear(((hex >> k) & 255) / 255))));
    return c;
  };
  for (const [id, w] of walkers.entries()) {
    if (id % 100 === 99) yield;
    const o = id * FLOATS;
    const { a, b } = w;
    data.set(a, o);
    data[o + At.kind] = w.kind;
    data.set(b, o + 4);
    data[o + At.speed] = w.speed;
    data[o + At.phase] = w.phase;
    data[o + At.delay] = w.delay;
    data[o + At.act] = w.act;
    data[o + At.hash] = (id * 0.6180339887) % 1; // 황금비로 돌려 옆 사람끼리 차림이 겹치지 않는다
    if (w.kind === WALK) {
      data[o + At.x] = w.side;
      data[o + At.x + 1] = w.shift;
      data[o + At.x + 2] = w.door ?? 0;
      data[o + At.x + 3] = w.bow ?? 0;
    } else if (w.kind === STAND) {
      data[o + At.x] = w.yaw;
      data[o + At.x + 1] = w.sit;
    } else waits.push(id, w.road, w.s);
    const still = w.kind === STAND;
    const look = lookOf(kindOf(w), data[o + At.hash] ?? 0, still, still && w.sit > 0);
    data.set(rgb(look.top), o + At.top);
    data.set(rgb(w.umbrella), o + At.umbrella);
    data.set(rgb(look.trim), o + At.trim);
    data[o + At.outfit] = look.outfit;
    data[o + At.accent] = look.accent;
    data[o + At.pose] = look.pose;
    spot[id * 4] = (a[0] + b[0]) / 2;
    spot[id * 4 + 1] = (a[1] + b[1]) / 2;
    spot[id * 4 + 2] = (a[2] + b[2]) / 2;
    const beside = isRoute(w) ? 0 : Math.max(w.shift, w.door ?? 0);
    spot[id * 4 + 3] = Math.hypot(b[0] - a[0], b[2] - a[2]) / 2 + beside;
  }
  return { data, spot, waits: new Float32Array(waits) };
}

export function packPeople(all: readonly Walker[], kindOf?: (w: Walker) => DistrictKind): People {
  const steps = packPeopleSteps(all, kindOf);
  let r = steps.next();
  while (!r.done) r = steps.next();
  return r.value;
}

// 저마다 x 순서로 담긴 묶음들을 하나로 잇는다. 저마다의 차림은 그대로다
export function mergePeople(parts: readonly People[]): People {
  const sizes = parts.map((p) => p.spot.length / 4);
  const n = sizes.reduce((a, b) => a + b, 0);
  const data = new Float32Array(n * FLOATS);
  const spot = new Float32Array(n * 4);
  const waits = new Float32Array(parts.reduce((k, p) => k + p.waits.length, 0));
  const heads = parts.map(() => 0);
  const moved = sizes.map((k) => new Uint32Array(k));
  for (let id = 0; id < n; id++) {
    let from = -1;
    let least = Infinity;
    for (let k = 0; k < parts.length; k++) {
      const at = heads[k] ?? 0;
      const x = at < (sizes[k] ?? 0) ? (parts[k]?.spot[at * 4] ?? 0) : Infinity;
      if (x < least) [from, least] = [k, x];
    }
    const p = parts[from];
    const to = moved[from];
    if (!p || !to) break;
    const at = heads[from] ?? 0;
    heads[from] = at + 1;
    to[at] = id;
    for (let k = 0; k < FLOATS; k++) data[id * FLOATS + k] = p.data[at * FLOATS + k] ?? 0;
    for (let k = 0; k < 4; k++) spot[id * 4 + k] = p.spot[at * 4 + k] ?? 0;
  }
  let o = 0;
  parts.forEach((p, k) => {
    for (let i = 0; i < p.waits.length; i += 3, o += 3) {
      waits[o] = moved[k]?.[p.waits[i] ?? 0] ?? 0;
      waits[o + 1] = p.waits[i + 1] ?? 0;
      waits[o + 2] = p.waits[i + 2] ?? 0;
    }
  });
  return { data, spot, waits };
}

// 묶음마다 따로 센 길 번호를 하나로 이은 점들에 맞춘다. people은 옮겨 담은 것이어야 한다
export function mergeLives(all: readonly Life[]): Life {
  const sizes = all.map((l) => l.routes?.length ?? 0);
  const routes = new Float32Array(sizes.reduce((a, b) => a + b, 0));
  let from = 0;
  const moved = all.map((l, i) => {
    const base = from / 4;
    if (l.routes) routes.set(l.routes, from);
    from += sizes[i] ?? 0;
    const people = { ...l.people, data: l.people.data.slice() };
    for (let o = 0; o < people.data.length; o += FLOATS)
      if (people.data[o + At.kind] === WALK && (people.data[o + At.x + 1] ?? 0) < 0)
        people.data[o + At.x] = (people.data[o + At.x] ?? 0) + base;
    const street = l.robots.street.map((r) =>
      r.mode === RobotMode.track && isRoute(r) ? { ...r, side: r.side + base } : r,
    );
    return { people, street };
  });
  return {
    people: mergePeople(moved.map((l) => l.people)),
    robots: {
      street: moved.flatMap((l) => l.street),
      yard: all.flatMap((l) => l.robots.yard),
      big: all.flatMap((l) => l.robots.big),
      sky: all.flatMap((l) => l.robots.sky),
    },
    routes,
  };
}

const ROBOT_FLOATS = 21;

export function packRobots(robots: readonly Robot[]): Float64Array<ArrayBuffer> {
  const out = new Float64Array(robots.length * ROBOT_FLOATS);
  robots.forEach((r, i) => {
    const rest = [r.kind, r.mode, r.speed, r.phase, r.side, r.shift, r.yaw, r.road, r.s, r.seed];
    out.set(
      [...r.a, ...r.b, ...rest, r.shell, r.accent, r.size ?? 1, r.bow ?? 0, r.door ?? 0],
      i * ROBOT_FLOATS,
    );
  });
  return out;
}

export function unpackRobots(rows: Float64Array): Robot[] {
  const out: Robot[] = [];
  for (let o = 0; o < rows.length; o += ROBOT_FLOATS) {
    const v = (k: number): number => rows[o + k] ?? 0;
    out.push({
      a: [v(0), v(1), v(2)],
      b: [v(3), v(4), v(5)],
      kind: v(6) as Robot['kind'],
      mode: v(7) as Robot['mode'],
      speed: v(8),
      phase: v(9),
      side: v(10),
      shift: v(11),
      yaw: v(12),
      road: v(13),
      s: v(14),
      seed: v(15),
      shell: v(16),
      accent: v(17),
      size: v(18),
      ...(v(19) === 0 ? {} : { bow: v(19) }),
      ...(v(20) === 0 ? {} : { door: v(20) }),
    });
  }
  return out;
}

type RobotSet = 'street' | 'yard' | 'big' | 'sky';
export type RobotSets = Record<RobotSet, Robot[]>;
export interface Life {
  people: People;
  robots: RobotSets;
  routes?: Float32Array<ArrayBuffer>; // 꺾인 길의 점 x, y, z, 0
}
export interface PackedLife {
  people: People;
  robots: Record<RobotSet, Float64Array<ArrayBuffer>>;
}

export function packLife(life: StreetLife): PackedLife {
  return {
    people: packPeople(life.walkers),
    robots: {
      street: packRobots(life.robots),
      yard: packRobots(life.yard),
      big: packRobots(life.big),
      sky: packRobots(life.sky),
    },
  };
}

const WORKER_TIMEOUT_MS = 30000;

function fromWorker(layout: Layout): Promise<PackedLife> {
  return new Promise((ok, no) => {
    const worker = new Worker(new URL('./streetLife.worker.ts', import.meta.url), {
      type: 'module',
    });
    const timer = setTimeout(() => {
      worker.terminate();
      no(new Error('street life worker: no answer in time'));
    }, WORKER_TIMEOUT_MS);
    const end = (): void => {
      clearTimeout(timer);
      worker.terminate();
    };
    worker.onmessage = (e: MessageEvent<PackedLife>) => {
      end();
      ok(e.data);
    };
    worker.onerror = (e) => {
      end();
      no(new Error(e.message || 'street life worker failed'));
    };
    worker.postMessage(layout); // 복제에 12 ms. 워커에서 다시 만들면 1초 넘게 걸린다
  });
}

// 사람과 로봇 배치는 1초 넘게 걸려 워커에서 구한다. 워커가 없으면 메인 스레드에서 나눠 계산한다
export async function loadStreetLife(L: Layout): Promise<Life> {
  const { people, robots } = await fromWorker(L).catch(async (err: unknown) => {
    console.warn('[neon] street life worker unavailable, planning on the main thread', err);
    const { planStreetLifeLater } = await import('./walkers');
    return packLife(await planStreetLifeLater(L));
  });
  return {
    people,
    robots: {
      street: unpackRobots(robots.street),
      yard: unpackRobots(robots.yard),
      big: unpackRobots(robots.big),
      sky: unpackRobots(robots.sky),
    },
  };
}
