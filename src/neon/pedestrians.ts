import type { SiteRobots } from './robotsSite';
import * as THREE from 'three';
import type { Env } from '../core/types';
import type { CrossingWindow } from './signals';
import type { NeonUniforms } from './glsl';
import { DOT_TRIS, buildPeople, type PeopleTemplates } from './peopleBodies';
import { decodePeople, type BodyKit } from './peopleFormat';
import { SLOT_TEXELS, keepAt, peopleMaterial } from './peopleMaterial';
import { robotTemplates } from './robotBodies';
import { BEHIND, BESIDE, LOFT, TURN, buildRobots, type Robots } from './robotMesh';
import { routeTexture } from './routes';
import { loopAt, type V3 } from './sidewalks';
import {
  kerbDrop,
  STAND,
  WAIT,
  WALK,
  crossingAt,
  crossingPlan,
  crowdAt,
  umbrellaShare,
} from './walkerMotion';
import { At, FLOATS, type Life, type People } from './streetLifeData';

export const PED_MAX = 460;
const CROWD_STEPS = 20; // 시간대에 따른 사람 수를 이 단계로 올림해 다시 고른다
const PED_LOW = 400; // low(폰 기본)는 수만 줄인다
export const DOT_MAX = 4500; // 멀리서 판으로 그리는 사람
const DOT_LOW = 1500;
const MID_R = 90; // m, 이 안은 팔다리가 있는 몸으로 그린다
export const PED_REACH = 700; // m, 카메라에서 사람이 보이는 끝
const BIN = 5; // m, 가까운 순서로 상한까지 채울 때 거리를 나누는 칸
const CELL = 40; // m, 카메라가 이 칸을 넘을 때만 다시 고른다
export const HERO_MAX = 14; // 다듬은 몸으로 그리는 사람
const HERO_LOW = 0;
const HERO_R = 11; // m
export const NEAR_MAX = 45; // 가까운 몸으로 그리는 사람
const NEAR_LOW = 12;
const NEAR_R = 28; // m
const SLOTS = PED_MAX + DOT_MAX;
const NEAR_EVERY = 0.25; // s, 걸어 들어오고 나가는 사람을 다시 가르는 간격
const CLIMB = 20; // m, 카메라 높이가 이만큼 바뀌면 다시 고른다
const SLACK = 1.5; // 칸 크기에 곱하면 다시 고르기 전까지 카메라가 가는 거리
const DOT_BESIDE = Math.cos((64 * Math.PI) / 180); // 21:9 화면의 반각 50°에 다시 고르는 각의 반과 여유를 더한 각

export interface Pedestrians {
  mesh: THREE.Object3D; // 보행자와 인도 로봇
  update(camera: THREE.Camera, env: Env, floor?: number): void; // floor는 카메라 밑 땅의 높이(m)
  load(life: Life): void; // 배치를 통째로 바꾼다. 아직 준비 중이면 처음 그릴 배치가 된다
  ready(): boolean; // 사람과 로봇이 다 섰거나 만들기를 포기했다
  dispose(): void;
}

// spot의 x가 x보다 작지 않은 첫 사람
function firstAt(spot: Float32Array, x: number): number {
  let lo = 0;
  let hi = spot.length / 4;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if ((spot[m * 4] ?? 0) < x) lo = m + 1;
    else hi = m;
  }
  return lo;
}

interface Crowd {
  geo: THREE.BufferGeometry;
  pairs: Uint32Array; // (칸, 그 옷의 몇째 정점)
}

function crowd(): Crowd {
  const geo = new THREE.BufferGeometry();
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity); // position이 좌표가 아니라 three가 계산하면 NaN이다
  geo.setDrawRange(0, 0);
  return { geo, pairs: new Uint32Array(0) };
}

// ranges는 칸마다 [첫 정점, 정점 수]
function fill(to: Crowd, first: number, ranges: readonly (readonly [number, number])[]): void {
  const n = ranges.reduce((m, r) => m + r[1], 0);
  if (n > to.pairs.length) {
    to.pairs = new Uint32Array(Math.ceil(n * 1.3));
    const attr = new THREE.BufferAttribute(new Uint16Array(to.pairs.buffer), 2);
    attr.setUsage(THREE.DynamicDrawUsage);
    to.geo.dispose(); // 옛 버퍼를 놓는다
    to.geo.setAttribute('position', attr);
  }
  let k = 0;
  ranges.forEach(([from, count], i) => {
    for (let v = from; v < from + count; v++) to.pairs[k++] = (first + i) | (v << 16);
  });
  to.geo.setDrawRange(0, n);
  const attr = to.geo.getAttribute('position') as THREE.BufferAttribute | undefined;
  if (!attr) return;
  attr.clearUpdateRanges();
  attr.addUpdateRange(0, n * 2);
  attr.needsUpdate = true;
}

const BODIES_URL = 'assets/life/people.bin'; // 문서 기준 상대 경로라 BASE_PATH 배포에서도 맞다

async function loadKits(): Promise<BodyKit[][] | null> {
  try {
    const res = await fetch(BODIES_URL);
    if (!res.ok) throw new Error(String(res.status));
    return decodePeople(await res.arrayBuffer());
  } catch (err) {
    console.warn('[neon] people bodies unavailable, using plain ones', err);
    return null;
  }
}

// 계획은 워커에서 구하고, 끝나면 그때부터 그린다
export function buildPedestrians(
  shared: NeonUniforms,
  loading: Promise<Life>,
  windowAt: (roadId: number, s: number) => CrossingWindow,
  plain: boolean, // 에셋 없이 그린다
  cargoLights = true, // 먼 화물 드론의 점
): Pedestrians {
  let packed: People | null = null;
  let found = new Float32Array(0); // 고르는 동안 쓰는 사람마다의 거리, 안 그리면 -1
  let widest = 0; // m, 가장 긴 트랙의 반길이
  let planned = new Uint8Array(0); // 횡단 계획을 채운 사람
  let crossing = new Map<number, readonly [number, number]>(); // 사람 번호 → 도로 id, 건너는 자리
  let robots: Robots | null = null;
  let cargo: SiteRobots | null = null;
  let disposed = false;
  const group = new THREE.Group();
  group.name = 'neon-street-life';

  const routes = routeTexture();
  let points = new Float32Array(0);
  const folk = peopleMaterial(shared, SLOTS, PED_REACH, routes.uniform);
  const { mat, uUmbrella, uCrowd, uReach } = folk;
  const slots = folk.folk.image.data as Float32Array;
  const bodies = crowd();
  const dots = crowd();
  let tpl: PeopleTemplates | null = null;

  const mesh = new THREE.Mesh(bodies.geo, mat);
  mesh.name = 'neon-pedestrians';
  const dotMesh = new THREE.Mesh(dots.geo, mat);
  dotMesh.name = 'neon-pedestrians-far';
  for (const m of [mesh, dotMesh]) {
    m.frustumCulled = false;
    group.add(m);
  }

  let lookKey = -1;
  let reach = PED_REACH;
  let picked: readonly number[] = [];
  let close_: ReadonlyMap<number, number> | null = null; // 사람 번호 → 몸 단계. null이면 다시 나눈다
  let splitAt = 0;
  const dir = new THREE.Vector3();
  const at = new THREE.Vector3(); // distance가 잰 사람의 지금 자리
  const spotOf = (id: number, at: number): V3 => {
    const o = id * FLOATS + at;
    const d = packed?.data;
    return [d?.[o] ?? 0, d?.[o + 1] ?? 0, d?.[o + 2] ?? 0];
  };

  // 신호 창을 찾는 일이 무거워 화면에 처음 고를 때 구한다
  const plan = (id: number): void => {
    const at = crossing.get(id);
    if (!packed || !at || planned[id]) return;
    planned[id] = 1;
    const o = id * FLOATS;
    const w = {
      kind: WAIT,
      a: spotOf(id, 0),
      b: spotOf(id, 4),
      speed: packed.data[o + At.speed] ?? 0,
    } as const;
    const p = crossingPlan(w, windowAt(...at), (packed.data[o + At.delay] ?? 0) / 6.28);
    packed.data[o + At.x] = p.period;
    packed.data[o + At.x + 1] = p.t0;
    packed.data[o + At.x + 2] = p.start;
    packed.data[o + At.x + 3] = p.speed;
  };

  // 고른 사람의 값을 칸에 옮긴다. 몸으로 그리는 사람이 앞 칸, 판으로 그리는 사람이 뒤 칸이다
  const seat = (ids: readonly number[], first: number, far: boolean): void => {
    if (!packed || !tpl) return;
    const from = packed.data;
    ids.forEach((id, i) => {
      const o = (first + i) * SLOT_TEXELS * 4;
      const p = id * FLOATS;
      for (let j = 0; j < FLOATS; j++) slots[o + j] = from[p + j] ?? 0;
      slots[o + FLOATS] = far ? (tpl?.dot ?? 0) : (tpl?.start[from[p + At.outfit] ?? 0] ?? 0);
    });
    folk.folk.needsUpdate = true;
  };

  const bins = new Uint32Array(Math.ceil(PED_REACH / BIN) + 1);
  // 가까운 칸부터 max명까지 들어가는 거리
  const limit = (max: number, from: number): number => {
    let n = 0;
    for (let i = Math.floor(from / BIN); i < bins.length; i++) {
      n += bins[i] ?? 0;
      if (n > max) return i * BIN;
    }
    return PED_REACH;
  };

  const select = (eye: THREE.Vector3, crowd: number, low: boolean, cell: number): void => {
    if (!packed) return;
    const { data, spot } = packed;
    const slack = cell * SLACK;
    const level = Math.hypot(dir.x, dir.z) > 0.5;
    const flat = Math.hypot(dir.x, dir.z) || 1;
    const [dx, dz] = [dir.x / flat, dir.z / flat];
    bins.fill(0);
    // 화면에 안 나올 사람(시간대로 숨긴 사람, 카메라 뒤)은 삼각형을 쓰지 않게 뺀다
    // 가운데 x 순서라 카메라 둘레 띠만 훑는다
    const from = firstAt(spot, eye.x - PED_REACH - widest);
    const to = firstAt(spot, eye.x + PED_REACH + widest);
    for (let id = from; id < to; id++) {
      found[id] = -1;
      const o = id * 4;
      const ex = (spot[o] ?? 0) - eye.x;
      const ez = (spot[o + 2] ?? 0) - eye.z;
      const half = spot[o + 3] ?? 0;
      if (Math.abs(ex) - half > PED_REACH || Math.abs(ez) - half > PED_REACH) continue;
      if ((data[id * FLOATS + At.act] ?? 0) > crowd) continue;
      const ey = eye.y - (spot[o + 1] ?? 0);
      const away = Math.sqrt(ex * ex + ez * ez);
      const near = Math.max(0, away - half);
      const d = Math.sqrt(near * near + ey * ey);
      if (d >= PED_REACH) continue;
      const mid = d < MID_R;
      if (!mid && (data[id * FLOATS + At.hash] ?? 0) > keepAt(d - slack)) continue;
      if (level && near - slack > Math.max(BESIDE, ey)) {
        const ahead = ex * dx + ez * dz;
        if (ahead < (mid ? BEHIND : DOT_BESIDE) * away - half - slack) continue;
      }
      found[id] = d;
      const bin = Math.floor(d / BIN);
      bins[bin] = (bins[bin] ?? 0) + 1;
    }
    const mid = Math.min(MID_R, limit(low ? PED_LOW : PED_MAX, 0));
    reach = limit(low ? DOT_LOW : DOT_MAX, mid);
    const ids: number[] = [];
    const rest: number[] = [];
    for (let id = from; id < to; id++) {
      const d = found[id] ?? -1;
      if (d < 0 || d >= reach) continue;
      plan(id);
      (d < mid ? ids : rest).push(id);
    }
    picked = ids;
    close_ = null;
    seat(ids, 0, false);
    seat(rest, ids.length, true);
    fill(
      dots,
      ids.length,
      rest.map(() => [0, DOT_TRIS * 3]),
    );
    dotMesh.visible = rest.length > 0;
  };

  const distance = (id: number, eye: THREE.Vector3, t: number): number => {
    if (!packed) return Infinity;
    const { data } = packed;
    const o = id * FLOATS;
    const v = (k: number): number => data[o + k] ?? 0;
    const w = { a: spotOf(id, 0), b: spotOf(id, 4) };
    let [x, y, z] = w.a;
    if (v(At.kind) === WALK) {
      const loop = { ...w, side: v(At.x), shift: v(At.x + 1), door: v(At.x + 2), bow: v(At.x + 3) };
      ({ x, y, z } = loopAt(loop, v(At.phase), v(At.speed), t, points));
    } else if (v(At.kind) !== STAND) {
      const [period, t0, start, speed] = [v(At.x), v(At.x + 1), v(At.x + 2), v(At.x + 3)];
      const f = crossingAt(w, { period, t0, start, speed }, t);
      x += (w.b[0] - w.a[0]) * f;
      z += (w.b[2] - w.a[2]) * f;
      y += (w.b[1] - w.a[1]) * f;
      y -= kerbDrop(v(At.phase), f, Math.hypot(w.b[0] - w.a[0], w.b[2] - w.a[2]));
    }
    at.set(x, y, z);
    return Math.hypot(x - eye.x, y + 1 - eye.y, z - eye.z);
  };

  // 카메라 뒤에 있으면 다듬은 몸의 몫을 쓰지 않는다. 걷는 사람은 트랙이 길어 자리로 본다
  const ahead = (eye: THREE.Vector3): boolean => {
    const [ex, ez] = [at.x - eye.x, at.z - eye.z];
    return Math.hypot(ex, ez) < 3 || Math.hypot(dir.x, dir.z) < 0.5 || ex * dir.x + ez * dir.z > 0;
  };

  // 지금 있는 자리로 재야 걸어오는 사람이 제때 바뀐다
  const split = (eye: THREE.Vector3, t: number, hero: number, max: number): void => {
    if (!tpl) return;
    const hits: { id: number; d: number }[] = [];
    for (const id of picked) {
      const o = id * 4;
      const reach = packed?.spot[o + 3] ?? 0;
      const track = Math.hypot((packed?.spot[o] ?? 0) - eye.x, (packed?.spot[o + 2] ?? 0) - eye.z);
      if (track - reach > NEAR_R + 2) continue;
      const was = close_?.get(id);
      const d = distance(id, eye, t) - (was === undefined ? 0 : was === 0 ? 3 : 1.5); // 경계에서 오락가락하지 않게
      if (d < NEAR_R && ahead(eye)) hits.push({ id, d });
    }
    hits.sort((p, q) => p.d - q.d || p.id - q.id);
    const next = new Map<number, number>();
    hits.slice(0, max).forEach(({ id, d }, i) => next.set(id, i < hero && d < HERO_R ? 0 : 1));
    const was = close_;
    if (was && next.size === was.size && [...next].every(([id, lod]) => was.get(id) === lod))
      return;
    close_ = next;
    const { lods } = tpl;
    fill(
      bodies,
      0,
      picked.map((id) => {
        const outfit = packed?.data[id * FLOATS + At.outfit] ?? 0;
        return lods[outfit]?.[next.get(id) ?? 2] ?? [0, 0];
      }),
    );
  };

  const adopt = ({ people, routes: bends }: Life): void => {
    if (bends) routes.load((points = bends));
    const { spot, waits } = people;
    found = new Float32Array(spot.length / 4);
    planned = new Uint8Array(found.length);
    widest = 0;
    for (let i = 3; i < spot.length; i += 4) widest = Math.max(widest, spot[i] ?? 0);
    crossing = new Map(
      Array.from({ length: waits.length / 3 }, (_, i) => [
        waits[i * 3] ?? 0,
        [waits[i * 3 + 1] ?? 0, waits[i * 3 + 2] ?? 0] as const,
      ]),
    );
    packed = people;
    lookKey = -1;
  };

  // 한 콜백에서 이어 돌리면 100 ms 넘게 멈춰 단계마다 프레임을 넘긴다
  const pause = (): Promise<void> => new Promise((ok) => setTimeout(ok, 0));
  const gone = (): boolean => disposed;
  let latest: Life | null = null; // 준비하는 동안 load가 바꿀 수 있다
  let settled = false;
  const start = async (): Promise<void> => {
    await pause();
    const machines = robotTemplates(); // 워커가 배치를 구하는 동안 만든다
    const kits = plain ? null : await loadKits();
    await pause();
    const people = buildPeople(kits);
    const first = await loading;
    if (gone()) return;
    latest ??= first;
    folk.dress(people);
    tpl = people;
    adopt(latest);
    await pause();
    if (gone()) return;
    robots = buildRobots(shared, latest.robots, windowAt, machines, routes.uniform);
    group.add(robots.mesh);
    settled = true;
    if (!cargoLights) return;
    await pause();
    const { buildCargoLights } = await import('./robotsSite');
    if (gone()) return;
    cargo = buildCargoLights(shared, latest.robots.sky);
    group.add(cargo.mesh);
  };
  start().catch((err: unknown) => {
    settled = true;
    console.warn('[neon] pedestrians skipped', err);
  });

  return {
    mesh: group,
    ready: () => settled,
    load(life) {
      latest = life;
      if (tpl) adopt(life);
      robots?.load(life.robots);
    },
    update(view, env, floor = 0) {
      const busy = robots?.update(view, env, floor) ?? false;
      const camera = view.position;
      const up = camera.y - floor;
      const shown = up < PED_REACH;
      mesh.visible = shown;
      if (!shown) {
        dotMesh.visible = false;
        lookKey = -1;
        return;
      }
      uUmbrella.value = umbrellaShare(env.rain);
      uCrowd.value = crowdAt(env.timeOfDay);
      const low = env.quality === 'low';
      view.getWorldDirection(dir);
      const crowd = Math.ceil(uCrowd.value * CROWD_STEPS) / CROWD_STEPS;
      // 문자열 없이 칸, 높이, 방향, 혼잡도, 화질을 한 수에 담는다(모두 합쳐 53비트 안)
      const cell = up > LOFT ? CELL * 2 : CELL; // 높이 칸(CLIMB)이 LOFT에서 갈려 key가 겹치지 않는다
      let key = Math.floor(camera.x / cell) + 2048;
      key = key * 4096 + Math.floor(camera.z / cell) + 2048;
      key = key * 64 + Math.max(0, Math.floor(up / CLIMB));
      key = key * 32 + Math.round(Math.atan2(dir.x, dir.z) / TURN) + 16;
      key = key * 64 + Math.ceil(uCrowd.value * CROWD_STEPS) * 2 + (low ? 1 : 0);
      // 로봇을 다시 고른 프레임은 피해 한 프레임에 몰리지 않게 한다
      if (key !== lookKey && !(busy && lookKey >= 0)) {
        lookKey = key;
        select(camera, crowd, low, cell);
      }
      uReach.value += (reach - uReach.value) * (reach < uReach.value ? 1 : 0.05);
      const t = shared.uTime.value;
      if (close_ && Math.abs(t - splitAt) < NEAR_EVERY) return;
      splitAt = t;
      split(camera, t, low ? HERO_LOW : HERO_MAX, low ? NEAR_LOW : NEAR_MAX);
    },
    dispose() {
      disposed = true;
      bodies.geo.dispose();
      dots.geo.dispose();
      folk.dispose();
      routes.dispose();
      robots?.dispose();
      cargo?.dispose();
    },
  };
}
