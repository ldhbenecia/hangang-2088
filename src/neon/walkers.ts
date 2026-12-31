import { createRng, type Rng } from '../core/random';
import { mixHex } from '../core/color';
import { MATERIAL, NEON } from '../core/palette';
import {
  buildingContaining,
  districtAt,
  terrainHeight,
  type Layout,
  type Road,
} from '../city/layout';
import { CAMERA_PRESETS, type CameraPose } from '../core/cameraPoses';
import { SIZE, planStreetProps } from '../buildings/streetProps';
import {
  LoopSet,
  OPEN_END,
  Obstacles,
  Pavement,
  freeSpans,
  loopLength,
  type Loop,
  type V3,
} from './sidewalks';
import {
  ROBOT_LEN,
  ROBOT_SHELL,
  RideKind,
  RobotKind,
  RobotMode,
  extraRobot,
  robotAccent,
  robotMix,
  robotVariant,
  type Robot,
  type RobotMix,
} from './robots';
import type { DistrictKind, TaxiStand } from '../city/types';
import { SIDEWALK } from '../city/constants';
import { GridHash, segmentBounds } from '../city/spatial';
import { crossingHalf } from '../buildings/roads';
import { planUtility } from '../buildings/streetWires';
import { STAND, WAIT, WALK, kerbCode, type Walker } from './walkerMotion';
import { planParkLife } from './parkLife';
import { planPortLife } from './vertiport';
import { yardSteps } from './robotsDistrict';
import { lobbyCargo, stallLife, vendorSteps, type Ground } from './shopLife';
import { planAirLife } from './robotsAir';
import { Spread, bigSteps, serviceSpans, type Corner } from './robotsBig';

export * from './walkerMotion';

const SIDEWALK_H = 0.15;
const RIDER_ACCENT = mixHex(NEON.neonOrange.hex, NEON.neonWhite.hex, 0.45); // 얼굴과 신발에도 섞이는 살구빛
const HOVER_BELLY = 2.03; // m, 저공 드론 몸의 가장 낮은 곳(robotBodies.ts)

const WEIGHT: Partial<Record<DistrictKind, number>> = {
  core: 1,
  midtown: 1,
  megacore: 1,
  sangga: 1,
  nightlife: 1,
  corridor: 0.7,
  oldtown: 0.6,
  brick: 0.5,
  apartment: 0.25,
  riverside: 0.2,
  hillside: 0.08,
  industrial: 0.06,
  datacenter: 0.03,
};

// 보도를 걷고 가게 앞에 서고 횡단보도에 모인 사람을 WEIGHT에 더해 이만큼 늘린다. 로봇은 ROBOT_PER가 맞춘다
const FOLK: Partial<Record<DistrictKind, number>> = {
  nightlife: 3,
  sangga: 3,
  midtown: 3,
  core: 3,
  megacore: 3,
  oldtown: 3,
  corridor: 2.5,
  showroom: 2.5,
  brick: 2.2,
  apartment: 2.4,
  campus: 2,
  riverside: 2,
};

// 인도를 걷는 사람 한 명에 로봇이 적어도 이만큼
const ROBOT_PER: Partial<Record<DistrictKind, number>> = {
  nightlife: 0.45,
  megacore: 0.55,
  corridor: 0.45,
  core: 0.45,
  midtown: 0.4,
  sangga: 0.4,
  oldtown: 0.2,
  brick: 0.3,
};

const CLOTHES: readonly number[] = [
  MATERIAL.facadeDark,
  MATERIAL.facadeLight,
  MATERIAL.bracing,
  mixHex(MATERIAL.facadeLight, NEON.neonWhite.hex, 0.45),
  mixHex(MATERIAL.facadeDark, NEON.neonRed.hex, 0.4), // 버건디
  mixHex(MATERIAL.facadeDark, NEON.neonMagenta.hex, 0.3), // 자주
  mixHex(MATERIAL.facadeDark, NEON.neonCyan.hex, 0.3), // 짙은 청록
  mixHex(MATERIAL.facadeDark, NEON.windowCool.hex, 0.45), // 데님
  mixHex(MATERIAL.facadeDark, MATERIAL.laneYellow, 0.65), // 겨자
  mixHex(MATERIAL.concrete, NEON.neonOrange.hex, 0.3), // 카멜
  mixHex(MATERIAL.facadeLight, NEON.neonTeal.hex, 0.3), // 세이지
  mixHex(MATERIAL.retainingWall, NEON.neonAmber.hex, 0.35), // 올리브 갈색
];
const UMBRELLAS: readonly number[] = [
  ...Array<number>(5).fill(mixHex(MATERIAL.facadeLight, NEON.neonWhite.hex, 0.5)), // 투명 비닐
  ...Array<number>(5).fill(MATERIAL.facadeDark), // 검정
  ...Array<number>(3).fill(mixHex(MATERIAL.facadeDark, NEON.windowCool.hex, 0.18)), // 남색
  ...Array<number>(3).fill(mixHex(MATERIAL.facadeLight, MATERIAL.concrete, 0.6)), // 회색
  mixHex(MATERIAL.facadeDark, NEON.neonRed.hex, 0.6),
  mixHex(MATERIAL.facadeDark, MATERIAL.laneYellow, 0.75),
];

type P2 = { x: number; z: number };
function pointGap(p: P2, a: P2, b: P2): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const t = Math.max(
    0,
    Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz || 1)),
  );
  return Math.hypot(p.x - a.x - dx * t, p.z - a.z - dz * t);
}

function segmentGap(p: P2, q: P2, a: P2, b: P2): number {
  const side = (o: P2, u: P2, v: P2): number =>
    (u.x - o.x) * (v.z - o.z) - (u.z - o.z) * (v.x - o.x);
  if (side(p, q, a) * side(p, q, b) < 0 && side(a, b, p) * side(a, b, q) < 0) return 0;
  return Math.min(pointGap(p, a, b), pointGap(q, a, b), pointGap(a, p, q), pointGap(b, p, q));
}

function crossT(r: Road, o: Road): number | null {
  const rx = r.b.x - r.a.x;
  const rz = r.b.z - r.a.z;
  const sx = o.b.x - o.a.x;
  const sz = o.b.z - o.a.z;
  const den = rx * sz - rz * sx;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((o.a.x - r.a.x) * sz - (o.a.z - r.a.z) * sx) / den;
  const u = ((o.a.x - r.a.x) * rz - (o.a.z - r.a.z) * rx) / den;
  if (t < -0.02 || t > 1.02 || u < -0.02 || u > 1.02) return null;
  return t;
}

export interface StreetLife {
  walkers: Walker[];
  robots: Robot[];
  yard: Robot[]; // 구역 로봇(robotsDistrict.ts)
  big: Robot[]; // 큰 로봇(robotsBig.ts)
  sky: Robot[]; // 외벽과 하늘
}

const TRACK_PITCH = 1.3; // m, 트랙(왕복 두 차선) 하나의 폭
const LANE_GAP = 0.65; // m, 트랙 안 두 차선 사이
const BODY_HALF = 0.35; // m, 트랙 띠를 막힘 검사할 때 몸 반폭
const WAIT_S = [0.8, 1.65, 2.5]; // m, 횡단 대기 칸: 교차로 가장자리에서
const WAIT_L = [0.65, 1.5]; // m, 연석에서 인도 쪽으로
const WAIT_DEEP = [2.35]; // m, 넓은 인도에서 뒤에 더 서는 줄
const WAIT_MAX = 4; // 횡단보도 하나를 양쪽에서 건너는 사람
const WAIT_ROOM = 0.3; // m, 기다리는 사람 둘레에 더 비우는 틈
const WORK_CLEAR = 3.5; // m, 서서 일하는 큰 로봇과 기다리는 사람 사이
const GROUP_R = 4; // m
const GROUP_MAX = 5; // 반지름 GROUP_R 안에 먼저 선 몸이 이만큼이면 더 서지 않는다
const PED_R = 0.22; // m, 몸 반지름(테스트와 같다)
const ROBOT_R = 0.3;
const BODY_GAP = 0.02;
const ROBOT_CROSS_S = [3.1, 3.9]; // m, 로봇은 횡단보도(가장자리에서 0.6~3.6 m) 바깥쪽 두 줄에서 건넌다
const PATROL_S = 3.6; // m, 간선 교차로 모서리 순찰 로봇 자리
const CORNER_S = 5.6; // m, 큰 안내·경비 로봇 자리: 횡단 대기 칸 바깥
const TRACK_FROM = 5.1; // m, 트랙은 대기 자리와 정지 로봇 바깥에서 시작한다
const AGENT_GAP = 0.55; // m, 트랙 위 앞뒤 몸 사이 최소 틈
const CONVOY_GAP = 0.3; // m

const SHORTEST = 15; // m, 걸어서 지나가는 길 하나
const DOOR_REACH = 9; // m, 줄에서 문까지
const DOOR_SEEK = 0.7; // 줄의 양 끝에서 문을 찾는 몫. 가운데의 문까지 줄이지 않는다
const OPEN_SPAN = 30; // m, 문이 없는 끝은 이보다 긴 길에만 둔다. 끝에서 옅어진다
const DOOR_GAP = 0.9; // m, 옆줄의 문까지
const FLOW = 0.85; // 한 줄에 놓는 몸의 수. 1이면 되돌아오던 두 줄에 놓던 만큼이다
const BUSY_FLOW: Partial<Record<DistrictKind, number>> = { nightlife: 1.4, corridor: 1.2 };
const ALLEY_SPAN = 24; // m

// from에서 to 쪽으로 가며 처음 만나는 문의 [s, 깊이]. 없으면 깊이 0
function firstDoor(
  door: (s: number) => number,
  from: number,
  to: number,
  step: 1 | -1,
): readonly [number, number] {
  for (let s = from; (to - s) * step >= 0; s += step * 0.75) {
    const depth = door(s);
    if (depth > 0) return [s, depth];
  }
  return [to, 0];
}

const PED_LEN = 0.45;
const GROUP_GAP = 0.2; // m, 둘셋이 같이 걷는 무리
const BUS_SEAT_DROP = 0.29; // m, street.ts 쉘터 의자 윗면 0.54
const BENCH_DROP = 0.35; // m, streetProps.ts 벤치 윗면 0.48
const SHOP_FRONT = 0.35; // m, 가게 앞에 선 사람과 건물 사이
const WINDOW_AT = 0.75; // m, 진열창을 보는 사람과 벽 사이
const LOBBY_CART = 1.3; // m, 로비 앞 짐수레와 벽 사이
const WALL_DEEP = 9; // m, 인도 띠 바깥으로 벽을 찾는 깊이
const WINDOW_GAP = 8; // m, 진열창 앞에 선 자리 사이

// 자리로만 정하는 0..1: 종류를 나눠도 난수 줄기가 밀리지 않는다
function look1(x: number, z: number): number {
  const v = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return v - Math.floor(v);
}

const cache = new WeakMap<Layout, StreetLife>();

export function planWalkers(L: Layout): Walker[] {
  return planStreetLife(L).walkers;
}

export function planStreetLife(L: Layout): StreetLife {
  let out = cache.get(L);
  if (!out) {
    const steps = streetLifeSteps(L, SEED);
    let r = steps.next();
    while (!r.done) r = steps.next();
    cache.set(L, (out = r.value));
  }
  return out;
}

// 첫 프레임 뒤 메인 스레드를 오래 잡지 않게 sliceMs씩 나눠 계산한다
export async function planStreetLifeLater(L: Layout, sliceMs = 5): Promise<StreetLife> {
  const done = cache.get(L);
  if (done) return done;
  const steps = streetLifeSteps(L, SEED);
  for (;;) {
    const t0 = performance.now();
    let r = steps.next();
    while (!r.done && performance.now() - t0 < sliceMs) r = steps.next();
    if (r.done) {
      const out = cache.get(L) ?? r.value;
      cache.set(L, out);
      return out;
    }
    await new Promise((ok) => setTimeout(ok, 0));
  }
}

const SEED = 0x9ed;
const LOBBY_MIN_H = 80; // m, 로비 앞 안내·경비·도어맨 로봇을 세우는 타워
const LOBBY_REACH = 40; // m
// 보도를 파낸 택시 승강장 자리. 사람과 로봇이 차 자리에 서지 않게 원으로 덮는다
function taxiDiscs(L: Layout, t: TaxiStand): { x: number; z: number; r: number }[] {
  const r = L.roads[t.roadId];
  if (!r) return [];
  const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z) || 1;
  const dx = (r.b.x - r.a.x) / len;
  const dz = (r.b.z - r.a.z) / len;
  const l = t.dir * (r.width / 2 + t.depth / 2);
  const half = t.length / 2 + t.taper;
  const n = Math.ceil(half);
  return Array.from({ length: n + 1 }, (_, i) => {
    const s = t.s - half + (2 * half * i) / n;
    return { x: r.a.x + dx * s - dz * l, z: r.a.z + dz * s + dx * l, r: t.depth / 2 + 0.3 };
  });
}

const CAMERA_CLEAR = 3; // m, 거리 높이 프리셋 카메라 둘레에는 사람과 로봇을 두지 않는다

function streetCameras(): { x: number; z: number }[] {
  const out: { x: number; z: number }[] = [];
  for (const pose of Object.values<CameraPose>(CAMERA_PRESETS)) {
    const [x, y, z] = pose.position;
    if (y - terrainHeight(x, z) < 12) out.push({ x, z });
  }
  return out;
}

function pickSome<T>(rng: Rng, list: readonly T[], n: number): T[] {
  const pool = [...list];
  const out: T[] = [];
  while (out.length < n && pool.length > 0)
    out.push(...pool.splice(rng.int(0, pool.length - 1), 1));
  return out;
}

function tracksFor(walk: number): { x0: number; shift: number }[] {
  if (walk < 1.5) return [{ x0: 0.25, shift: Math.max(0.5, walk - 0.5) }];
  const n = Math.min(3, Math.floor((walk - 1.5) / TRACK_PITCH) + 1);
  return Array.from({ length: n }, (_, k) => ({ x0: 0.45 + TRACK_PITCH * k, shift: LANE_GAP }));
}

const SLOPE_ERR = 0.08; // m, 셰이더가 트랙 끝 높이를 선형 보간하므로 언덕길은 짧게 끊는다

function evenSlope(
  P: (s: number, l: number) => readonly number[],
  s0: number,
  s1: number,
  l: number,
): [number, number][] {
  const y0 = P(s0, l)[1] ?? 0;
  const y1 = P(s1, l)[1] ?? 0;
  let err = 0;
  for (const o of [0, LANE_GAP * Math.sign(l)]) {
    for (let k = 0; k <= 8; k++) {
      const y = P(s0 + ((s1 - s0) * k) / 8, l + o)[1] ?? 0;
      err = Math.max(err, Math.abs(y - (y0 + ((y1 - y0) * k) / 8)));
    }
  }
  if (err < SLOPE_ERR) return [[s0, s1]];
  if (s1 - s0 < 6) return [];
  const m = (s0 + s1) / 2;
  return [...evenSlope(P, s0, m - 0.6, l), ...evenSlope(P, m + 0.6, s1, l)];
}

function* streetLifeSteps(L: Layout, seed: number): Generator<void, StreetLife> {
  const rng = createRng(seed);
  const bot = createRng(seed ^ 0x5a17);
  const crowd = createRng(seed ^ 0x3e11);
  const folk = createRng(seed ^ 0x71c3);
  const all = L.roads.filter((r) => r.kind !== 'stair');
  const roads = all.filter((r) => r.kind === 'arterial' || r.kind === 'street');
  const grid = new GridHash();
  all.forEach((r, id) => grid.insert(id, segmentBounds(r.a, r.b, r.width / 2 + 2)));
  yield;
  const loops = new LoopSet();
  const pave = new Pavement(L);
  const cams = streetCameras();
  const nearCam = (p: readonly number[]): boolean =>
    cams.some((c) => Math.hypot((p[0] ?? 0) - c.x, (p[2] ?? 0) - c.z) < CAMERA_CLEAR);
  const paved = (p: readonly number[]): boolean => pave.on(p[0] ?? 0, p[2] ?? 0);
  const lift = ([x, , z]: V3): V3 => [x, terrainHeight(x, z) + SIDEWALK_H, z];
  const obstacles = new Obstacles(L, all);
  for (const t of L.taxiStands) for (const d of taxiDiscs(L, t)) obstacles.add(d);
  for (const p of planUtility(L)) obstacles.add({ x: p.x, z: p.z, r: 0.25 });
  yield;
  for (const c of cams) obstacles.add({ x: c.x, z: c.z, r: CAMERA_CLEAR }); // 정지한 사람·로봇·트랙이 카메라에 붙지 않게
  yield;
  const clear = (w: Pick<Walker, 'a'>): boolean => {
    const p = { x: w.a[0], z: w.a[2] };
    for (const id of grid.query(segmentBounds(p, p, 0.5))) {
      const r = all[id];
      if (r && segmentGap(p, p, r.a, r.b) < r.width / 2 + 0.3) return false;
    }
    return true;
  };
  const walkers: Walker[] = [];
  const robots: Robot[] = [];
  const bodies = new Map<number, number[]>(); // 1 m 칸마다 서 있는 몸 x, z, r을 이어 붙인 것
  const cellOf = (x: number, z: number): number =>
    (Math.floor(x) + 8192) * 16384 + Math.floor(z) + 8192;
  const bodyFree = (p: readonly number[], r: number): boolean => {
    const x = p[0] ?? 0;
    const z = p[2] ?? 0;
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++) {
        const near = bodies.get(cellOf(x + i, z + j));
        for (let k = 0; near && k < near.length; k += 3) {
          const [dx, dz] = [(near[k] ?? 0) - x, (near[k + 1] ?? 0) - z];
          const gap = (near[k + 2] ?? 0) + r + BODY_GAP;
          if (dx * dx + dz * dz < gap * gap) return false;
        }
      }
    return true;
  };
  const crowded = (p: readonly number[]): boolean => {
    const x = p[0] ?? 0;
    const z = p[2] ?? 0;
    let n = 0;
    for (let i = -GROUP_R; i <= GROUP_R; i++)
      for (let j = -GROUP_R; j <= GROUP_R; j++) {
        const near = bodies.get(cellOf(x + i, z + j));
        for (let k = 0; near && k < near.length; k += 3)
          if (Math.hypot((near[k] ?? 0) - x, (near[k + 1] ?? 0) - z) < GROUP_R) n++;
      }
    return n >= GROUP_MAX;
  };
  const claimBody = (p: readonly number[], r: number): void => {
    const x = p[0] ?? 0;
    const z = p[2] ?? 0;
    const k = cellOf(x, z);
    const list = bodies.get(k);
    if (list) list.push(x, z, r);
    else bodies.set(k, [x, z, r]);
  };
  const robot = (
    kind: RobotKind,
    mode: RobotMode,
    district: DistrictKind,
    rest: Partial<Robot> & Pick<Robot, 'a'>,
  ): Robot => {
    const r: Robot = {
      kind,
      mode,
      b: rest.a,
      speed: 0,
      phase: 0,
      side: 1,
      shift: 0,
      yaw: 0,
      road: -1,
      s: 0,
      ...rest,
      seed: bot.next(),
      shell: ROBOT_SHELL[kind],
      accent: robotAccent(district, bot.next()),
    };
    robots.push(r);
    if (mode === RobotMode.stay) claimBody(r.a, ROBOT_R);
    if (mode === RobotMode.cross) {
      claimBody(r.a, ROBOT_R);
      claimBody(r.b, ROBOT_R);
    }
    return r;
  };
  const look = (): Pick<Walker, 'act' | 'color' | 'umbrella'> => ({
    act: rng.next(),
    color: rng.pick(CLOTHES),
    umbrella: rng.pick(UMBRELLAS),
  });

  const still = (x: number, z: number, y: number, yaw: number, sit: number): void => {
    if (!pave.on(x, z)) return; // 인도 밖 정류장·벤치
    if (sit === 0) {
      if (!bodyFree([x, y, z], PED_R)) return;
      claimBody([x, y, z], PED_R);
    }
    walkers.push({
      kind: STAND,
      a: [x, y, z],
      b: [x, y, z],
      speed: 0,
      phase: 0,
      delay: crowd.range(0, 6.28),
      road: -1,
      s: 0,
      side: 1,
      shift: 0,
      yaw,
      sit,
      ...look(),
    });
  };
  const local = (
    o: { x: number; z: number },
    yaw: number,
    lx: number,
    lz: number,
  ): { x: number; z: number } => ({
    x: o.x + Math.cos(yaw) * lx + Math.sin(yaw) * lz,
    z: o.z - Math.sin(yaw) * lx + Math.cos(yaw) * lz,
  }); // three rotation.y와 같은 회전
  // 트랙을 놓기 전에 선다: 자리를 막아 걷는 사람이 뚫고 지나가지 않게
  const gather = (x: number, z: number, y: number, yaw: number): boolean => {
    if (!obstacles.freeAt(x, z, PED_R + 0.03) || !pave.on(x, z) || !bodyFree([x, y, z], PED_R))
      return false;
    obstacles.add({ x, z, r: PED_R + 0.03 });
    still(x, z, y, yaw, 0);
    return true;
  };
  const ground: Ground = {
    free: (x, z, r) => obstacles.freeAt(x, z, r) && bodyFree([x, 0, z], r),
    paved: (x, z, r) => pave.on(x, z, r),
    claim: (x, z, r) => obstacles.add({ x, z, r }),
    near: (x, z, r) => cams.some((c) => Math.hypot(x - c.x, z - c.z) < r),
  };
  const post = (r: Robot): void => {
    robots.push(r);
    claimBody(r.a, ROBOT_R);
    if (r.mode === RobotMode.cross) claimBody(r.b, ROBOT_R);
  };
  const shop = createRng(seed ^ 0x2b0d);
  const stalls = stallLife(L);
  stalls.chefs.forEach(post);
  for (const { p, yaw } of stalls.guests)
    walkers.push({
      kind: STAND,
      a: p,
      b: p,
      speed: 0,
      phase: 0,
      delay: shop.range(0, 6.28),
      road: -1,
      s: 0,
      side: 1,
      shift: 0,
      yaw,
      sit: BENCH_DROP,
      act: shop.next(),
      color: shop.pick(CLOTHES),
      umbrella: shop.pick(UMBRELLAS),
    });
  for (const st of L.slots) {
    if (st.kind !== 'busStop') continue;
    const w = WEIGHT[districtAt(st.x, st.z)] ?? 0.15;
    const y = st.y + SIDEWALK_H;
    const stand = pickSome(crowd, [-1.4, -0.5, 0.4, 1.3], Math.round(crowd.range(0, 3) * w));
    for (const lx of stand) {
      const p = local(st, st.rotY, lx, -0.25);
      still(p.x, p.z, y, st.rotY + Math.PI + crowd.range(-0.5, 0.5), 0); // 쉘터 앞쪽(-z)을 본다
    }
    const seat = pickSome(crowd, [-0.85, 0.05, 0.9], Math.round(crowd.range(0, 2) * w));
    for (const lx of seat) {
      const p = local(st, st.rotY, lx, 0.5);
      still(p.x, p.z, y, st.rotY + Math.PI, BUS_SEAT_DROP);
    }
    const line = Math.min(
      Math.round(folk.range(1, 6) * Math.min(1, w * 1.4)),
      GROUP_MAX - stand.length,
    );
    const way = folk.chance(0.5) ? 1 : -1;
    for (let i = 0; i < line; i++) {
      const p = local(st, st.rotY, way * (2.75 + i * 0.62), -0.1 + folk.range(-0.08, 0.08));
      if (!gather(p.x, p.z, y, st.rotY - (way * Math.PI) / 2 + folk.range(-0.3, 0.3))) break; // 쉘터 쪽을 보고 줄을 선다
    }
  }
  let n = 0;
  for (const p of planStreetProps(L)) {
    if (++n % 64 === 0) yield;
    if (p.kind === 'bench') {
      const w = WEIGHT[districtAt(p.x, p.z)] ?? 0.15;
      const seat = pickSome(crowd, [-0.45, 0.45], Math.round(crowd.range(0, 2) * w));
      for (const lx of seat) {
        const q = local(p, p.yaw, lx, -0.02);
        still(q.x, q.z, p.y, p.yaw + Math.PI, BENCH_DROP);
      }
      continue;
    }
    if (p.kind !== 'subway' && p.kind !== 'robotPod') continue;
    const district = districtAt(p.x, p.z);
    const guide = p.kind === 'subway';
    if (!bot.chance(guide ? 0.9 : 0.6)) continue;
    const [w, d] = SIZE[p.kind];
    const dir = bot.chance(0.5) ? 1 : -1;
    const r = guide ? 0.45 : 0.7;
    const off = Math.hypot(w, d) / 2 + 0.15 + r; // Obstacles가 소품을 감싸는 원 바깥
    const x = p.x + Math.cos(p.yaw) * off * dir;
    const z = p.z - Math.sin(p.yaw) * off * dir;
    if (!obstacles.freeAt(x, z, r) || !pave.on(x, z, r)) continue;
    obstacles.add({ x, z, r: r + 0.1 });
    const a: V3 = [x, p.y, z];
    if (guide) robot(RobotKind.guide, RobotMode.stay, district, { a, yaw: p.yaw });
    else {
      robot(RobotKind.dock, RobotMode.stay, district, { a, yaw: p.yaw });
      if (bot.chance(0.7)) robot(RobotKind.delivery, RobotMode.stay, district, { a, yaw: p.yaw });
    }
  }

  // 도로 옆 from m부터 바깥으로 훑어 벽에서 gap m 떨어진 자리
  const beforeWall = (
    at: (l: number) => readonly number[],
    side: number,
    from: number,
    gap: number,
  ): number | null => {
    for (let o = from; o < from + WALL_DEEP; o += 0.4) {
      const [x = 0, , z = 0] = at(side * (o + gap));
      if (buildingContaining(L, x, terrainHeight(x, z) + 1.4, z)) return side * o;
      if (!pave.on(x, z)) return null;
    }
    return null;
  };
  const LOBBY: ReadonlySet<DistrictKind> = new Set(['core', 'megacore', 'corridor', 'midtown']);
  for (const b of L.buildings) {
    if (b.h < LOBBY_MIN_H || !LOBBY.has(b.district) || !bot.chance(0.7)) continue;
    let best: Road | null = null;
    let bestGap = LOBBY_REACH;
    for (const id of grid.query(segmentBounds(b, b, LOBBY_REACH))) {
      const o = all[id];
      if (!o || (o.kind !== 'arterial' && o.kind !== 'street')) continue;
      const g = segmentGap(b, b, o.a, o.b) - o.width / 2;
      if (g < bestGap) [best, bestGap] = [o, g];
    }
    if (!best) continue;
    const r = best;
    const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
    const dx = (r.b.x - r.a.x) / len;
    const dz = (r.b.z - r.a.z) / len;
    const s0 = (b.x - r.a.x) * dx + (b.z - r.a.z) * dz;
    const side = (b.z - r.a.z) * dx - (b.x - r.a.x) * dz > 0 ? 1 : -1;
    const walk = SIDEWALK[b.district] ?? 2;
    const l = side * (r.width / 2 + walk - 0.55);
    const face = Math.atan2(dz * side, -dx * side); // 차도 쪽을 본다
    for (const [off, kind] of [
      [0, RobotKind.guide],
      [2.6, RobotKind.patrol],
      [-2.6, RobotKind.biped], // 로보택시 승강장 도어맨
    ] as const) {
      if (off !== 0 && !bot.chance(0.6)) continue;
      const s = s0 + off;
      if (s < 8 || s > len - 8) continue;
      const x = r.a.x + dx * s - dz * l;
      const z = r.a.z + dz * s + dx * l;
      if (!obstacles.freeAt(x, z, 0.45) || !pave.on(x, z, 0.45) || nearCam([x, 0, z])) continue;
      obstacles.add({ x, z, r: 0.55 });
      robot(kind, RobotMode.stay, b.district, {
        a: [x, terrainHeight(x, z) + SIDEWALK_H, z],
        yaw: face,
      });
    }
    if (walk >= 3 && s0 > 24 && s0 < len - 24 && shop.chance(0.6)) {
      const at = (u: number, o: number): V3 => [
        r.a.x + dx * (s0 + u) - dz * o,
        0,
        r.a.z + dz * (s0 + u) + dx * o,
      ];
      const o = beforeWall((l) => at(0, l), side, r.width / 2 + walk - 1, LOBBY_CART);
      if (o === null) continue;
      const along = (u: number): [number, number] => {
        const [x, , z] = at(u, o);
        return [x, z];
      };
      lobbyCargo(shop, b.district, along, ground).forEach(post);
    }
  }
  yield;
  for (const v of yield* vendorSteps(L, roads, (d) => SIDEWALK[d] ?? 2, ground)) {
    post(v.robot);
    for (const q of v.buyers) still(q.p[0], q.p[2], q.p[1], q.yaw, 0);
  }
  const yardLife = yield* yardSteps(
    L,
    (x, z, r) => obstacles.freeAt(x, z, r),
    (x, z, r) => obstacles.add({ x, z, r }),
  );
  robots.push(...yardLife.street);

  const crossCuts = (r: Road, pad: number): [number, number][] => {
    const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
    const cuts: [number, number][] = [];
    for (const id of grid.query(segmentBounds(r.a, r.b, 2))) {
      const o = all[id];
      const t = o && o !== r ? crossT(r, o) : null;
      if (!o || t === null) continue;
      const h = crossingHalf(r, o) + pad;
      cuts.push([t * len - h, t * len + h]);
    }
    return cuts;
  };
  yield;
  const corners: Corner[] = [];
  for (const r of roads) {
    const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
    if (len < 24) continue;
    const d = districtAt((r.a.x + r.b.x) / 2, (r.a.z + r.b.z) / 2);
    const walk = SIDEWALK[d] ?? 2;
    const dx = (r.b.x - r.a.x) / len;
    const dz = (r.b.z - r.a.z) / len;
    for (const [f0, f1] of freeSpans(0, len, crossCuts(r, 0), 16)) {
      for (const [edge, dir] of [
        [f0, 1],
        [f1, -1],
      ] as const) {
        if (edge <= 0.01 || edge >= len - 0.01) continue;
        const side = look1(r.a.x + edge, r.a.z) < 0.5 ? 1 : -1;
        const s = edge + dir * CORNER_S;
        const l = side * (r.width / 2 + Math.max(walk - 1, 0.9));
        const x = r.a.x + dx * s - dz * l;
        const z = r.a.z + dz * s + dx * l;
        if (!pave.on(x, z, 0.6) || nearCam([x, 0, z])) continue;
        corners.push({
          p: [x, terrainHeight(x, z) + SIDEWALK_H, z],
          yaw: Math.atan2(dz * side - dx * dir, -dx * side - dz * dir), // 교차로 가운데를 비스듬히 본다
          d,
        });
      }
    }
  }
  const large = yield* bigSteps(L, corners, serviceSpans(L, crossCuts, freeSpans), {
    ...ground,
    walk: (d) => SIDEWALK[d] ?? 2,
  });
  robots.push(...large.street);
  const works = new Spread();
  for (const r of large.ground) if (r.mode === RobotMode.stay) works.add(r.a[0], r.a[2]);

  interface Plan {
    r: Road;
    len: number;
    district: DistrictKind;
    w: number;
    walk: number;
    free: [number, number][];
    P: (s: number, l: number) => [number, number, number];
    Q: (s: number, l: number) => V3; // 높이는 0. 자리만 가릴 때 지형 높이를 구하지 않는다
  }
  const plans: Plan[] = [];
  const windows = new Spread();
  for (const r of roads) {
    const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
    if (len < 12) continue;
    const district = districtAt((r.a.x + r.b.x) / 2, (r.a.z + r.b.z) / 2);
    const dx = (r.b.x - r.a.x) / len;
    const dz = (r.b.z - r.a.z) / len;
    const Q = (s: number, l: number): V3 => [r.a.x + dx * s - dz * l, 0, r.a.z + dz * s + dx * l];
    const P = (s: number, l: number): [number, number, number] => {
      const [x, , z] = Q(s, l);
      return [x, terrainHeight(x, z) + SIDEWALK_H, z];
    };
    const cuts: [number, number][] = [];
    for (const id of grid.query(segmentBounds(r.a, r.b, 2))) {
      const o = all[id];
      if (!o || o === r) continue;
      const t = crossT(r, o);
      if (t === null) continue;
      const h = crossingHalf(r, o);
      cuts.push([t * len - h, t * len + h]);
    }
    const free = freeSpans(0, len, cuts, 10);
    const walk = SIDEWALK[district] ?? 2;
    const w = WEIGHT[district] ?? 0.15;
    plans.push({ r, len, district, w, walk, free, P, Q });
    yield;
    const outer = tracksFor(walk).reduce((m, t) => Math.max(m, t.x0 + t.shift), 0);
    const shopMix = robotMix(district);
    const more = FOLK[district] ?? 1;
    const wide = walk - SHOP_FRONT - 0.35 >= outer + 0.4;
    const front = wide ? SHOP_FRONT : 0.28;
    if (w >= 0.25 && (wide || walk - front - PED_R >= outer + BODY_HALF)) {
      for (const [f0, f1] of free) {
        if (f1 - f0 < 14) continue;
        for (const side of [-1, 1]) {
          const k = Math.floor(((f1 - f0) / 30) * w * more * crowd.range(0.4, 1.6));
          for (let i = 0; i < k; i++) {
            const u = crowd.range(f0 + 5, f1 - 5);
            const o = beforeWall((l) => Q(u, l), side, r.width / 2 + walk - front, WINDOW_AT);
            if (o === null) continue;
            const at = Q(u, o);
            if (windows.near(at[0], at[2], WINDOW_GAP)) continue;
            if (!obstacles.freeAt(at[0], at[2], 0.3) || !paved(at)) continue;
            const a = lift(at);
            windows.add(a[0], a[2]);
            obstacles.add({ x: a[0], z: a[2], r: 0.35 });
            if (wide && bot.chance(shopMix.shop / more)) {
              const kind = robotVariant(
                bot.chance(0.55) ? RobotKind.biped : RobotKind.delivery,
                look1(a[0], a[2]),
              );
              robot(kind, RobotMode.stay, district, { a, yaw: Math.atan2(dz * side, -dx * side) }); // 거리를 본다
              continue;
            }
            const yaw = Math.atan2(-dz * side, dx * side);
            if (crowded(a)) continue;
            still(a[0], a[2], a[1], yaw + crowd.range(-0.2, 0.2), 0);
            if (!crowd.chance(0.35)) continue;
            const [mx, mz] = [a[0] + dx * 0.7, a[2] + dz * 0.7]; // 같이 보는 일행
            if (obstacles.freeAt(mx, mz, 0.22)) gather(mx, mz, a[1], yaw - 0.25 * side);
          }
        }
      }
    }
    const mix = robotMix(district);
    if (r.kind !== 'arterial' || walk < 2.5) continue;
    for (const [f0, f1] of free) {
      for (const [edge, dir] of [
        [f0, 1],
        [f1, -1],
      ] as const) {
        if (edge <= 0.01 || edge >= len - 0.01 || !bot.chance(mix.patrol)) continue;
        const side = bot.chance(0.5) ? 1 : -1;
        const a = P(edge + dir * PATROL_S, side * (r.width / 2 + walk - 0.5));
        if (!obstacles.freeAt(a[0], a[2], 0.45) || !pave.on(a[0], a[2], 0.45)) continue;
        obstacles.add({ x: a[0], z: a[2], r: 0.5 });
        robot(RobotKind.patrol, RobotMode.stay, district, {
          a,
          yaw: Math.atan2(dx * dir, dz * dir),
        });
      }
    }
  }

  for (const { r, len, district, w, walk, free, P, Q } of plans) {
    yield;
    const hw = r.width / 2;
    const mix = robotMix(district);
    const tracks = tracksFor(walk);
    const alley = district === 'nightlife';
    for (const [f0, f1] of free) {
      for (const side of [-1, 1]) {
        const wall = obstacles.walls(r, f0, f1, side, hw + walk + DOOR_REACH);
        // 문은 건물 쪽 줄부터 정한다. 바깥 줄은 안쪽 줄이 비운 자리로만 드나든다(loops가 막는다)
        const lanes = tracks
          .flatMap(({ x0, shift }, k) => [
            { o: x0, k },
            { o: x0 + shift, k },
          ])
          .reverse();
        lanes.forEach(({ o, k }, i) => {
          const l = side * (hw + o);
          const [l0, l1] = [l - BODY_HALF, l + BODY_HALF];
          const sA = f0 + TRACK_FROM; // 도로 끝(꺾인 길의 이음매)에서도 띄워 이웃 도로 트랙과 겹치지 않게
          const sB = f1 - TRACK_FROM;
          if (sB - sA < SHORTEST) return;
          const cuts = obstacles
            .blocked(r, sA, sB, l0, l1)
            .map(([p, q]) => [p - BODY_HALF, q + BODY_HALF] as const); // 몸 길이만큼 앞뒤로도 비운다
          const pavedSpans = ([p, q]: [number, number]): [number, number][] => {
            const onPave = (s: number): boolean => paved(Q(s, l));
            if (onPave(p) && onPave(q) && onPave((p + q) / 2)) return [[p, q]];
            const gaps: [number, number][] = [];
            for (let x = p; x <= q; x += 1.5) if (!onPave(x)) gaps.push([x - 0.9, x + 0.9]); // 판이 끊긴 교차로 모서리
            return freeSpans(p, q, gaps, SHORTEST);
          };
          const door = (s: number): number => {
            const depth = wall(s) - hw - o - PED_R;
            if (!(depth > 0.2 && depth < DOOR_REACH)) return 0;
            if (Math.abs(P(s, side * (hw + o + depth))[1] - P(s, l)[1]) > 0.08) return 0; // 문까지는 높이가 그대로다
            for (let d = 0.4; d < depth - 0.3; d += 0.4) {
              const q = Q(s, side * (hw + o + d));
              if (!obstacles.freeAt(q[0], q[2], PED_R)) return 0;
            }
            for (let d = Math.max(depth - 0.9, 0); d < depth + 0.3; d += 0.3)
              if (!bodyFree(Q(s, side * (hw + o + d)), PED_R + 0.1)) return 0; // 진열창 앞에 선 사람
            return depth;
          };
          const spans = freeSpans(sA, sB, cuts, SHORTEST)
            .flatMap(([p, q]) => evenSlope(P, p, q, l))
            .flatMap(pavedSpans);
          for (const [s0, s1] of spans) {
            const inset = (lanes.length - 1 - i) * DOOR_GAP; // 바깥 줄이 드나들 자리를 남긴다
            let [from, to] = [s0 + inset, s1 - inset];
            for (let turn = 0; turn < 12 && to - from >= SHORTEST; turn++) {
              const deep = Math.max((to - from - SHORTEST) / 2, 0) * DOOR_SEEK;
              const [s2, a] = firstDoor(door, from, from + deep, 1);
              const [s3, b] = firstDoor(door, to, to - deep, -1);
              const head = a ? s2 : from;
              const tail = b ? s3 : to;
              if ((!a || !b) && tail - head < (alley ? ALLEY_SPAN : OPEN_SPAN)) break;
              const ahead = i % 2 === 0;
              const [near, far] = [a || OPEN_END, b || OPEN_END];
              const loop: Loop = ahead
                ? { a: P(head, l), b: P(tail, l), side, shift: near, door: far }
                : { a: P(tail, l), b: P(head, l), side: -side, shift: far, door: near };
              if (!loops.add(loop)) {
                if (turn % 2) to = tail - 1.5;
                else from = head + 1.5;
                continue;
              }
              const span = tail - head;
              if (
                k === 0 &&
                tracks.length >= 2 &&
                o > (tracks[0]?.x0 ?? 0) &&
                bot.chance(mix.cleaner)
              )
                robot(RobotKind.cleaner, RobotMode.track, district, {
                  ...loop,
                  speed: 0.5,
                  phase: bot.next(),
                });
              else
                fillTrack(
                  loop,
                  span * (BUSY_FLOW[district] ?? FLOW),
                  district,
                  w,
                  mix,
                  tracks.length,
                );
              break;
            }
          }
        });
      }
      for (const [edge, dir] of [
        [f0, 1],
        [f1, -1],
      ] as const) {
        if (edge <= 0.01 || edge >= len - 0.01 || w < 0.45) continue;
        const more = FOLK[district] ?? 1;
        const n = Math.min(Math.round(rng.range(2, 5) * w * Math.min(more, 2.4)), WAIT_MAX);
        const rows = walk >= 3 ? [...WAIT_L, ...WAIT_DEEP] : WAIT_L;
        const kerbs = (a: V3, b: V3): number => {
          const from = (p: V3): number =>
            Math.abs((p[0] - r.a.x) * (r.b.z - r.a.z) - (p[2] - r.a.z) * (r.b.x - r.a.x)) / len -
            hw;
          return kerbCode(from(a), 2 * hw, from(b));
        };
        const cells = (side: number): V3[] =>
          WAIT_S.flatMap((ds) => rows.map((dl) => Q(edge + dir * ds, side * (hw + dl))));
        const pick = (side: number): V3 | null => {
          const list = cells(side);
          for (let t = list.length; t > 0; t--) {
            const c = list.splice(rng.int(0, list.length - 1), 1)[0] as V3;
            if (
              !bodyFree(c, PED_R + WAIT_ROOM) ||
              works.near(c[0], c[2], WORK_CLEAR) ||
              crowded(c) ||
              works.near(c[0], c[2], WORK_CLEAR) ||
              !clear({ a: c }) ||
              !paved(c) ||
              nearCam(c)
            )
              continue;
            if (rows === WAIT_L || obstacles.freeAt(c[0], c[2], PED_R)) return lift(c);
          }
          return null;
        };
        for (let k = 0; k < n; k++) {
          const start = rng.chance(0.5) ? -1 : 1;
          const a = pick(start);
          const b = a && pick(-start);
          if (!a || !b) continue;
          claimBody(a, PED_R);
          claimBody(b, PED_R);
          const s = ((a[0] - r.a.x) * (r.b.x - r.a.x) + (a[2] - r.a.z) * (r.b.z - r.a.z)) / len;
          walkers.push({
            kind: WAIT,
            a,
            b,
            speed: rng.range(1.1, 1.5),
            phase: kerbs(a, b),
            delay: rng.range(0, 6.28),
            road: r.id,
            s,
            side: 1,
            shift: 0,
            yaw: 0,
            sit: 0,
            ...look(),
          });
        }
        for (const ds of ROBOT_CROSS_S) {
          if (!bot.chance(Math.min(0.4, (mix.delivery + mix.biped) * 2))) continue;
          const s = edge + dir * ds;
          const start = bot.chance(0.5) ? -1 : 1;
          const a = P(s, start * (hw + 0.7));
          const b = P(s, -start * (hw + 0.7));
          if (!clear({ a }) || !clear({ a: b }) || !paved(a) || !paved(b)) continue;
          if (nearCam(a) || nearCam(b) || !bodyFree(a, ROBOT_R) || !bodyFree(b, ROBOT_R)) continue;
          const kind = robotVariant(
            bot.chance(0.65) ? RobotKind.delivery : RobotKind.biped,
            look1(a[0], a[2]),
          );
          robot(kind, RobotMode.cross, district, {
            a,
            b,
            speed: 1.2,
            phase: kerbs(a, b),
            road: r.id,
            s,
          });
          break; // 횡단보도 하나에 한 대
        }
      }
    }
  }
  bodies.clear(); // 마지막에 서 있는 몸을 다시 세어 배치 순서와 상관없이 겹친 사람을 뺀다(로봇이 먼저)
  for (const r of robots) {
    if (r.mode !== RobotMode.stay && r.mode !== RobotMode.cross) continue;
    claimBody(r.a, ROBOT_R);
    if (r.mode === RobotMode.cross) claimBody(r.b, ROBOT_R);
  }
  const kept = walkers.filter((w) => {
    if (w.kind === WALK || (w.kind === STAND && w.sit !== 0)) return true;
    const ends = w.kind === WAIT ? [w.a, w.b] : [w.a];
    if (!ends.every((e) => bodyFree(e, PED_R))) return false;
    for (const e of ends) claimBody(e, PED_R);
    return true;
  });
  yield;
  addPark();
  return {
    walkers: kept,
    robots,
    yard: [...yardLife.yard, ...planAirLife(L)],
    big: large.ground,
    sky: large.sky,
  };

  // 한강공원. 난수를 따로 써서 도심의 배치가 바뀌지 않는다
  function addPark(): void {
    const park = planParkLife(L);
    const own = createRng(seed ^ 0x51c3);
    const person = (rest: Partial<Walker> & Pick<Walker, 'kind' | 'a' | 'b'>): void => {
      kept.push({
        speed: 0,
        phase: 0,
        delay: own.range(0, 6.28),
        road: -1,
        s: 0,
        side: 1,
        shift: 0,
        yaw: 0,
        sit: 0,
        act: own.next(),
        color: own.pick(CLOTHES),
        umbrella: own.pick(UMBRELLAS),
        ...rest,
      });
    };
    for (const { p, yaw, sit } of park.seats)
      person({ kind: STAND, a: p, b: p, yaw, sit, act: own.range(0.55, 1) }); // 새벽에는 비고 저녁에 가득하다
    for (const { loop, speed, phases } of park.walks)
      for (const phase of phases) person({ kind: WALK, ...loop, speed, phase });
    const put = (
      kind: Robot['kind'],
      mode: RobotMode,
      rest: Partial<Robot> & Pick<Robot, 'a'>,
    ): void => {
      const ride = kind === RideKind.bike || kind === RideKind.kick;
      robots.push({
        kind,
        mode,
        b: rest.a,
        speed: 0,
        phase: 0,
        side: 1,
        shift: 0,
        yaw: 0,
        road: -1,
        s: 0,
        ...rest,
        seed: own.next(),
        shell: ride ? own.pick(CLOTHES) : ROBOT_SHELL[kind as RobotKind],
        accent: ride ? RIDER_ACCENT : robotAccent('riverside', own.next()),
      });
    };
    for (const { loop, speed, phases, kick } of park.rides)
      phases.forEach((phase, i) =>
        put(kick[i] ? RideKind.kick : RideKind.bike, RobotMode.track, { ...loop, speed, phase }),
      );
    const port = planPortLife(L);
    for (const { p, yaw } of port.waiting)
      person({ kind: STAND, a: p, b: p, yaw, act: own.range(0, 0.8) });
    for (let i = 0; i < 7; i++)
      person({ kind: WALK, ...port.walk, speed: 1.2, phase: (i + own.range(0, 0.6)) / 7 });
    put(RobotKind.guide, RobotMode.stay, { a: port.guide.p, yaw: port.guide.yaw });
    for (const { a, b } of port.porters)
      put(RobotKind.delivery, RobotMode.cross, { a, b, speed: 0.8 });
    for (const { p, yaw } of park.waiting) put(RobotKind.delivery, RobotMode.stay, { a: p, yaw });
    for (const { a, b } of park.errands)
      put(RobotKind.delivery, RobotMode.cross, { a, b, speed: 1 });
    for (const [x, y, z] of park.pads)
      put(RobotKind.hover, RobotMode.climb, {
        a: [x, y - HOVER_BELLY, z],
        b: [x, y - HOVER_BELLY + 26, z],
        speed: 2.4,
        yaw: own.range(0, 6.28),
      });
  }

  function fillTrack(
    loop: Loop,
    span: number,
    district: DistrictKind,
    w: number,
    mix: RobotMix,
    count: number,
  ): void {
    const speed = rng.range(1.05, 1.45);
    const want = Math.round((span / 9) * w * rng.range(0.7, 1.2) * (2 / (count + 1)));
    const items: { kind: RobotKind | -1; gap: number }[] = [];
    for (let i = 0; i < want; i++) {
      const roll = bot.next();
      if (roll < mix.biped) items.push({ kind: RobotKind.biped, gap: AGENT_GAP });
      else if (roll < mix.biped + mix.quad) items.push({ kind: RobotKind.quad, gap: AGENT_GAP });
      else if (roll < mix.biped + mix.quad + mix.delivery) {
        items.push({ kind: RobotKind.delivery, gap: AGENT_GAP });
        if (bot.chance(0.35)) {
          for (let c = bot.int(1, 2); c > 0; c--)
            items.push({ kind: RobotKind.delivery, gap: CONVOY_GAP }); // 줄지어 가는 배달 로봇
        }
      } else {
        items.push({ kind: -1, gap: AGENT_GAP });
        if (crowd.chance(0.25)) {
          for (let c = crowd.int(1, 2); c > 0; c--) items.push({ kind: -1, gap: GROUP_GAP }); // 같이 걷는 무리
        }
      }
    }
    const extra = Math.round(((span * mix.per100) / 100) * bot.range(0.6, 1.4) * (2 / (count + 1)));
    for (let i = 0; i < extra; i++) {
      const at = bot.int(0, items.length);
      if ((items[at]?.gap ?? AGENT_GAP) < AGENT_GAP) continue; // 무리나 행렬 사이에 끼우지 않는다
      items.splice(at, 0, { kind: extraRobot(mix, bot.next()), gap: AGENT_GAP });
    }
    const plus = (span / 9) * w * ((FOLK[district] ?? 1) - 1) * folk.range(0.8, 1.2);
    const party0 = Math.round((plus * 2) / (count + 1));
    const people = items.filter((it) => it.kind < 0).length + Math.max(party0, 0);
    const lack =
      Math.round(people * (ROBOT_PER[district] ?? 0)) - items.filter((it) => it.kind >= 0).length;
    for (let i = 0; i < lack; i++) {
      const at = bot.int(0, items.length);
      if ((items[at]?.gap ?? AGENT_GAP) < AGENT_GAP) continue;
      items.splice(at, 0, { kind: extraRobot(mix, bot.next()), gap: AGENT_GAP });
    }
    const room = loopLength(loop) * 0.75;
    let fill = items.reduce(
      (m, it) => m + (it.kind < 0 ? PED_LEN : ROBOT_LEN[it.kind as RobotKind]) + it.gap,
      0,
    );
    for (let i = party0; i > 0 && fill < room;) {
      const at = folk.int(0, items.length);
      if ((items[at]?.gap ?? AGENT_GAP) < AGENT_GAP) {
        i--;
        continue;
      }
      const party = folk.chance(0.35) ? folk.int(2, 3) : 1;
      for (let c = 0; c < party; c++, i--) {
        const gap = c === party - 1 ? AGENT_GAP : GROUP_GAP;
        items.splice(at, 0, { kind: -1, gap }); // 앞에 끼우므로 무리의 첫 사람이 마지막에 들어간다
        fill += PED_LEN + gap;
      }
    }
    items.forEach((it, i) => {
      if (it.kind < 0) return;
      const convoy = it.gap < AGENT_GAP || (items[i + 1]?.gap ?? AGENT_GAP) < AGENT_GAP;
      if (!convoy)
        it.kind = robotVariant(it.kind as RobotKind, look1(loop.a[0] + i * 3.7, loop.a[2]));
    });
    const total = loopLength(loop);
    const size = (k: RobotKind | -1): number => (k < 0 ? PED_LEN : ROBOT_LEN[k as RobotKind]);
    let used = 0;
    const fit: typeof items = [];
    for (const it of items) {
      const need = size(it.kind) + it.gap;
      if (used + need > total) break;
      used += need;
      fit.push(it);
    }
    if (fit.length === 0) return;
    const slack = total - used;
    const weights = fit.map((it) => (it.gap < AGENT_GAP ? 0 : rng.next()));
    const sum = weights.reduce((p, q) => p + q, 0) || 1;
    let d = rng.next() * total;
    for (let i = 0; i < fit.length; i++) {
      const it = fit[i] as (typeof fit)[number];
      const prev = i > 0 ? (fit[i - 1] as (typeof fit)[number]) : it;
      if (i > 0)
        d +=
          (size(prev.kind) + size(it.kind)) / 2 + it.gap + (slack * (weights[i] as number)) / sum;
      const phase = (d / total) % 1;
      if (it.kind < 0) {
        walkers.push({
          kind: WALK,
          ...loop,
          speed,
          phase,
          delay: 0,
          road: -1,
          s: 0,
          yaw: 0,
          sit: 0,
          ...look(),
        });
      } else {
        robot(it.kind as RobotKind, RobotMode.track, district, { ...loop, speed, phase });
      }
    }
  }
}
