import type { DistrictKind } from '../../city/types';
import { createRng, type Rng } from '../../core/random';
import { NEON } from '../../core/palette';
import {
  BigKind,
  ROBOT_SHELL,
  RobotKind,
  RobotMode,
  robotAccent,
  robotVariant,
  type Robot,
} from '../../neon/robots';
import { BIG_ACCENT, BIG_SHELL } from '../../neon/robotsBig';
import { OPEN_END, loopLength, type Loop, type V3 } from '../../neon/sidewalks';
import { STAND, WAIT, WALK, type Walker } from '../../neon/walkerMotion';
import {
  AreaKind,
  NodeFlag,
  PointKind,
  RoadFlag,
  RoadKind,
  TILE_SIZE,
  UNIT,
  type WorldTile,
} from '../format';
import { isWalkway, surfaceLift, walkWidth } from '../ground/build';
import { pointInRings } from '../polygon';
import type { Solid } from '../store';
import { moodMap, type Mood } from './mood';
import { Streets, areaRings, chords, roadLine, type Chord, type Gone, type P2 } from './streets';

const WALK_LIFT = surfaceLift('sidewalk');

export interface TileLife {
  walkers: Walker[]; // 절대 좌표
  kinds: DistrictKind[]; // walkers와 나란한 옷차림의 동네
  street: Robot[];
  big: Robot[];
  sky: Robot[];
}

const BODY = 0.3; // m, 걷는 사람의 반지름
const SHORTEST = 15; // m, 걸어서 지나가는 길 하나
const OPEN_SPAN = 30; // m, 이보다 길면 문이 없는 끝에서 옅어지며 지나간다
const DOOR_GAP = 1.1; // m, 옆줄의 문까지
const CROWD = 0.3; // 명/m, 가장 붐비는 곳의 한 줄
const SAG = 0.1; // m, 트랙의 직선과 땅의 차이
const WALKERS_MAX = 2100; // 타일 하나
const APART = 7; // m, 서 있는 무리 사이
const KERB = 1.5; // m, 보도에서 걷지 않고 비워 두는 연석 쪽. 건널 사람과 버스를 기다리는 줄이 선다
const MEDIAN = 14; // m, 왕복 차도 사이 띠의 가장 넓은 폭
const PLAZA_LIFT = AreaKind.plaza * 0.004;
const UMBRELLAS = [0x1c2229, 0x2b3440, 0xe8eef0, NEON.neonCyan.hex, NEON.neonMagenta.hex] as const;

const STAND_SHOPS: Partial<Record<number, number>> = {
  [PointKind.food]: 0.34,
  [PointKind.cafe]: 0.4,
  [PointKind.bar]: 0.7,
  [PointKind.shop]: 0.3,
  [PointKind.convenience]: 0.6,
  [PointKind.culture]: 0.5,
  [PointKind.hotel]: 0.6,
};

interface Door {
  s: number;
  depth: number;
}

interface Walkway {
  p: (s: number, o: number) => P2; // 길을 따라 s, 옆으로 o
  side: 1 | -1;
  n: P2; // 건물 쪽
  lanes: readonly number[];
  lift: number;
  own: number;
  busy: number;
  doors: Map<number, number>; // s(0.5 m 칸) → 문까지의 깊이
}

class Planner {
  readonly life: TileLife = { walkers: [], kinds: [], street: [], big: [], sky: [] };
  readonly streets: Streets;
  readonly rng: Rng;
  private readonly mood: (x: number, z: number) => Mood;
  private readonly groups: P2[] = [];
  private readonly ox: number;
  private readonly oz: number;

  constructor(
    readonly tile: WorldTile,
    around: readonly WorldTile[],
    solids: readonly Solid[],
    gone?: Gone,
    feet?: readonly Float32Array[],
  ) {
    this.streets = new Streets(tile, around, solids, gone, feet);
    this.rng = createRng(
      (Math.imul(tile.tx + 512, 73856093) ^ Math.imul(tile.tz + 512, 19349663)) >>> 0,
    );
    this.mood = moodMap(tile);
    this.ox = tile.tx * TILE_SIZE;
    this.oz = tile.tz * TILE_SIZE;
  }

  at(p: P2, lift: number): V3 {
    return [p[0] + this.ox, this.streets.ground(p[0], p[1]) + lift, p[1] + this.oz];
  }

  walker(w: Partial<Walker> & Pick<Walker, 'kind' | 'a' | 'b'>, d: DistrictKind): void {
    const { rng } = this;
    this.life.walkers.push({
      speed: 0,
      phase: 0,
      delay: rng.range(0, 6.28),
      act: rng.next(),
      color: 0,
      umbrella: rng.pick(UMBRELLAS),
      side: 1,
      shift: 0,
      road: -1,
      s: 0,
      yaw: 0,
      sit: 0,
      ...w,
    });
    this.life.kinds.push(d);
  }

  robot(
    kind: RobotKind,
    mode: RobotMode,
    d: DistrictKind,
    rest: Partial<Robot> & Pick<Robot, 'a'>,
  ): void {
    const { rng } = this;
    this.life.street.push({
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
      seed: rng.next(),
      shell: ROBOT_SHELL[kind],
      accent: robotAccent(d, rng.next()),
      ...rest,
    });
  }

  bigRobot(to: Robot[], kind: BigKind, rest: Partial<Robot> & Pick<Robot, 'a' | 'mode'>): void {
    to.push({
      kind,
      b: rest.a,
      speed: 0,
      phase: 0,
      side: 1,
      shift: 0,
      yaw: 0,
      road: -1,
      s: 0,
      seed: this.rng.next(),
      shell: BIG_SHELL[kind],
      accent: BIG_ACCENT[kind],
      ...rest,
    });
  }

  // 가운데 선에서 side 쪽으로 lanes만큼 떨어진 줄마다 한 방향으로 걷는다. lanes는 차도에서 건물 쪽 순서. 막힌 곳에서 끊는다
  band(
    c: Chord,
    side: 1 | -1,
    lanes: readonly number[],
    lift: number,
    own: number,
    busy = 1,
  ): void {
    const { streets } = this;
    const [ux, uz] = [(c.b[0] - c.a[0]) / c.len, (c.b[1] - c.a[1]) / c.len];
    const p = (s: number, o: number): P2 => [
      c.a[0] + ux * s - uz * side * o,
      c.a[1] + uz * s + ux * side * o,
    ];
    const across = lanes.flatMap((o, k) => (k ? [(o + (lanes[k - 1] ?? o)) / 2, o] : [o]));
    const n = Math.max(1, Math.round(c.len / 1.5));
    let from = -1;
    for (let i = 0; i <= n + 1; i++) {
      const s = (i / n) * c.len;
      const free = i <= n && across.every((o) => streets.clear(...p(s, o), BODY, own));
      if (free && from < 0) from = s;
      if (free || from < 0) continue;
      const to = s - c.len / n - 0.4;
      this.flow(
        { p, side, n: [-uz * side, ux * side], lanes, lift, own, busy, doors: new Map() },
        from + 0.4,
        to,
      );
      from = -1;
    }
  }

  private flow(w: Walkway, s0: number, s1: number): void {
    if (s1 - s0 < SHORTEST) return; // 지나갈 수 없는 토막은 비운다
    const { p, lanes } = w;
    const { streets } = this;
    const mid = (s0 + s1) / 2;
    const y = (s: number, o: number): number => streets.ground(...p(s, o));
    const o0 = lanes[0] ?? 0;
    const o1 = lanes[lanes.length - 1] ?? 0;
    for (const o of [o0, o1])
      for (const f of [0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875]) {
        const line = y(s0, o0) + (y(s1, o0) - y(s0, o0)) * f;
        if (Math.abs(y(s0 + (s1 - s0) * f, o) - line) <= SAG) continue;
        this.flow(w, s0, mid - 0.4);
        this.flow(w, mid + 0.4, s1);
        return;
      }
    const span = s1 - s0;
    const m = this.mood(...p(mid, (o0 + o1) / 2));
    const open = span >= OPEN_SPAN;
    // 문은 건물 쪽 줄부터 갖고, 그중 차도 쪽 줄의 문이 바깥이라 문으로 가는 걸음이 옆줄을 가로지르지 않는다
    const doors = (from: number, step: 1 | -1): (Door | null)[] => {
      const out: Door[] = [];
      const reach = open ? span / 4 : span - SHORTEST;
      for (let i = Math.round(from * 2); out.length < lanes.length; i += step) {
        const s = i / 2;
        if (Math.abs(s - from) > reach) break;
        const last = out[out.length - 1];
        if (s < s0 || s > s1 || (last && Math.abs(s - last.s) < DOOR_GAP)) continue;
        const at = p(s, o1);
        let depth = w.doors.get(i) ?? streets.door(...at, ...w.n, w.own);
        const sill = streets.ground(at[0] + w.n[0] * depth, at[1] + w.n[1] * depth);
        if (Math.abs(sill - y(s, o1)) > SAG) depth = 0; // 문까지는 높이를 바꾸지 않고 걷는다
        w.doors.set(i, depth);
        if (depth > 0) out.push({ s, depth });
      }
      return [...lanes.slice(out.length).map(() => null), ...out];
    };
    const head = doors(s0, 1);
    const tail = doors(s1, -1);
    const inner = lanes.length - 1;
    const far = tail[inner]?.s ?? s1;
    if (
      !open &&
      (head.includes(null) || tail.includes(null) || far - (head[inner]?.s ?? s0) < SHORTEST)
    ) {
      if (inner > 0) return this.flow({ ...w, lanes: lanes.slice(inner > 1 ? 2 : 1) }, s0, s1); // 건물 쪽 줄만 남긴다
      return;
    }
    lanes.forEach((o, k) => {
      let [a, b] = [head[k] ?? null, tail[k] ?? null];
      if ((!a || !b) && (b?.s ?? s1) - (a?.s ?? s0) < OPEN_SPAN) [a, b] = [null, null];
      const over = o1 - o;
      for (const d of [a, b]) if (d) streets.claim(p(d.s, o), p(d.s, o1 + d.depth), 0.4);
      const ends = [
        { s: a?.s ?? s0, turn: a ? over + a.depth : OPEN_END },
        { s: b?.s ?? s1, turn: b ? over + b.depth : OPEN_END },
      ] as const;
      const [from, to] = k % 2 ? [ends[1], ends[0]] : ends;
      this.people(
        {
          a: this.at(p(from.s, o), w.lift),
          b: this.at(p(to.s, o), w.lift),
          side: k % 2 ? -w.side : w.side,
          shift: from.turn,
          door: to.turn,
        },
        m,
        a && b ? w.busy : w.busy * 0.8, // 문이 없는 끝에서 옅어지는 사람을 줄인다
      );
    });
    const [a, b] = [head[0]?.s ?? s0, tail[0]?.s ?? s1];
    streets.claim(p(a, (o0 + o1) / 2), p(b, (o0 + o1) / 2), (o1 - o0) / 2 + 0.3);
  }

  people(loop: Loop, m: Mood, busy: number): void {
    const { rng } = this;
    const L = loopLength(loop);
    const n = Math.min(
      Math.floor(L / 1.5),
      Math.round(L * CROWD * m.busy * busy + rng.range(0, 0.7)),
    );
    const speed = rng.range(1, 1.45);
    const share = m.kind === 'palace' || m.kind === 'park' ? 0.08 : 0.2;
    for (let i = 0; i < n; i++) {
      const phase = (i + rng.range(0.1, 0.6)) / n;
      if (rng.chance(share)) {
        const base = rng.pick([RobotKind.biped, RobotKind.delivery, RobotKind.quad] as const);
        this.robot(robotVariant(base, rng.next()), RobotMode.track, m.kind, {
          ...loop,
          speed,
          phase,
        });
      } else if (this.life.walkers.length < WALKERS_MAX)
        this.walker({ kind: WALK, ...loop, speed, phase }, m.kind);
    }
  }

  // 자리가 비었으면 서 있는 사람을 놓는다
  stand(p: P2, yaw: number, lift: number, own = -2, d = this.mood(...p).kind): boolean {
    if (this.life.walkers.length >= WALKERS_MAX || !this.streets.clear(...p, 0.28, own))
      return false;
    this.streets.claim(p, p, 0.28);
    const a = this.at(p, lift);
    this.walker({ kind: STAND, a, b: a, yaw }, d);
    return true;
  }

  post(kind: RobotKind, p: P2, yaw: number, lift: number, own = -2): boolean {
    if (!this.streets.clear(...p, 0.45, own)) return false;
    this.streets.claim(p, p, 0.45);
    this.robot(kind, RobotMode.stay, this.mood(...p).kind, { a: this.at(p, lift), yaw });
    return true;
  }

  // 다른 무리와 떨어져 있으면 제 자리로 적어 둔다
  apart(p: P2): boolean {
    if (this.groups.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < APART)) return false;
    this.groups.push(p);
    return true;
  }

  moodAt(p: P2): Mood {
    return this.mood(...p);
  }
}

interface Road {
  i: number;
  kind: number;
  half: number; // m, 차도나 보행로의 반폭
  walk: number; // m, 옆에 붙은 보도의 폭
  lift: number;
  chords: Chord[];
}

function roadsOf(tile: WorldTile): Road[] {
  const R = tile.roads;
  const out: Road[] = [];
  for (let i = 0; i < R.count; i++) {
    const flags = R.flags[i] ?? 0;
    if (flags & (RoadFlag.tunnel | RoadFlag.bridge | RoadFlag.area | RoadFlag.crossing)) continue;
    const kind = R.kind[i] ?? 0;
    if (kind === RoadKind.steps || kind === RoadKind.cycleway || kind === RoadKind.motorway)
      continue;
    out.push({
      i,
      kind,
      half: Math.max(0.75, (R.width[i] ?? 0) / 8),
      walk: isWalkway(kind) ? 0 : walkWidth(kind, R.sidewalk[i] ?? 0),
      lift: surfaceLift('road', kind),
      chords: chords(roadLine(tile, i)),
    });
  }
  return out;
}

// 가게 앞, 정류장, 역 출구에 선 사람과 로봇
function* posts(P: Planner, roads: readonly Road[]): Generator<void> {
  const { tile, rng } = P;
  const T = tile.points;
  for (let i = 0; i < T.count; i++) {
    if (i % 10 === 9) yield;
    const kind = T.kind[i] ?? 0;
    const chance = STAND_SHOPS[kind];
    const stop = kind === PointKind.busStop;
    const exit = kind === PointKind.subwayEntrance;
    if (!stop && !exit && (chance === undefined || (T.level[i] ?? 0) !== 0 || !rng.chance(chance)))
      continue;
    const [x, z] = [(T.x[i] ?? 0) * UNIT, (T.z[i] ?? 0) * UNIT];
    let best: { r: Road; c: Chord; s: number; d: number } | null = null;
    for (const r of roads)
      for (const c of r.chords) {
        const [ux, uz] = [(c.b[0] - c.a[0]) / c.len, (c.b[1] - c.a[1]) / c.len];
        const s = Math.min(c.len, Math.max(0, (x - c.a[0]) * ux + (z - c.a[1]) * uz));
        const d = Math.hypot(x - c.a[0] - ux * s, z - c.a[1] - uz * s) - r.half;
        if (d < (best?.d ?? 24)) best = { r, c, s, d };
      }
    if (!best) continue;
    const { r, c, s } = best;
    const [ux, uz] = [(c.b[0] - c.a[0]) / c.len, (c.b[1] - c.a[1]) / c.len];
    const side = (x - c.a[0]) * -uz + (z - c.a[1]) * ux >= 0 ? 1 : -1;
    const [nx, nz] = [-uz * side, ux * side];
    const p = (along: number, o: number): P2 => [
      c.a[0] + ux * along + nx * o,
      c.a[1] + uz * along + nz * o,
    ];
    const out = Math.atan2(-nx, -nz); // 길을 보는 방향
    const own = r.walk > 0 ? -2 : r.i;
    const lift = (o: number): number => (o < r.half ? r.lift : r.walk > 0 ? WALK_LIFT : 0);
    const edge = r.walk > 0 ? r.half + r.walk : r.half;
    if (stop) {
      const o = r.walk > 0 ? r.half + 0.6 : r.half - 0.5;
      if (P.streets.between(...p(s, o), nx, nz, MEDIAN, r.i) || !P.apart(p(s, o))) continue;
      for (let k = rng.int(2, 4); k > 0; k--)
        P.stand(p(s + k * 0.95, o), out + rng.range(-0.2, 0.2), lift(o), own);
      continue;
    }
    // 벽에서 가장 가까운 빈자리
    let o = edge + 2;
    while (o > r.half - 1 && !P.streets.clear(...p(s, o), 0.35, own)) o -= 0.4;
    if (o <= Math.max(0.4, r.half - 1)) continue;
    if (P.streets.open(...p(s, o), 1.6) || !P.apart(p(s, o))) continue; // 벽에서 멀면 왜 섰는지 읽히지 않는다
    if (exit || rng.chance(0.16)) {
      P.post(RobotKind.guide, p(s, o), out, lift(o), own);
      continue;
    }
    const n = rng.pick([1, 1, 2]);
    for (let k = 0; k < n; k++) {
      const face =
        n === 1 ? out + Math.PI + rng.range(-0.3, 0.3) : Math.atan2(ux, uz) + (k ? Math.PI : 0); // 혼자면 진열창을, 둘이면 서로 본다
      P.stand(p(s + k * 0.85, o), face, lift(o), own);
    }
  }
}

const CROSS_REACH = 26; // m, 횡단보도 가운데에서 보도까지

const cross = (kind: number): boolean => kind <= RoadKind.tertiary && kind !== RoadKind.motorway;

// 신호가 바뀌면 횡단보도를 건너는 사람
function crossings(P: Planner): void {
  const { tile, rng } = P;
  const R = tile.roads;
  const ends: P2[] = [];
  for (let i = 0; i < R.count; i++) {
    const flags = R.flags[i] ?? 0;
    if (!(flags & RoadFlag.crossing) || flags & (RoadFlag.tunnel | RoadFlag.bridge)) continue;
    const line = roadLine(tile, i);
    const [a, b] = [line[0], line[line.length - 1]];
    if (!a || !b) continue;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1.5) continue;
    const [ux, uz] = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    const mid: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const m = P.moodAt(mid);
    const n = Math.round(2 + 4 * m.busy);
    const wait = rng.range(0, 40); // s, 이 횡단보도의 신호 자리
    // 지도의 횡단보도는 차도 한가운데서 끊기기도 한다. 양쪽 보도의 연석까지 늘린다
    const kerb = (o: number, way: 1 | -1): P2 | null => {
      const [dx, dz] = [ux * way, uz * way];
      let road = false;
      for (let s = 0; s < CROSS_REACH; s += 0.25) {
        const q: P2 = [mid[0] - uz * o + dx * s, mid[1] + ux * o + dz * s];
        const free = P.streets.clear(...q, 0.75);
        if (free && s >= 1 && !P.streets.between(...q, dx, dz, MEDIAN))
          return road || s > 2 ? q : null;
        road ||= !free;
      }
      return null;
    };
    for (let k = 0; k < n; k++) {
      const o = (k - (n - 1) / 2) * 0.8;
      const [p, q] = [kerb(o, -1), kerb(o, 1)];
      if (!p || !q) continue;
      const long = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (long < 5 || long > 45) continue;
      if (
        [p, q].some((e) => ends.filter((v) => Math.hypot(v[0] - e[0], v[1] - e[1]) < 3).length > 5)
      )
        continue; // 횡단보도 둘이 만나는 모퉁이
      ends.push(p, q);
      P.streets.claim(p, p, 0.28);
      P.streets.claim(q, q, 0.28);
      const [from, to] = k % 2 ? [p, q] : [q, p];
      const lift = surfaceLift('road', RoadKind.footway);
      P.walker(
        {
          kind: WAIT,
          a: P.at(from, lift),
          b: P.at(to, lift),
          speed: rng.range(1.15, 1.6),
          road: i,
          s: wait,
        },
        m.kind,
      );
    }
  }
}

// 광장에 모여 선 사람과 가로지르는 사람
function* plazas(P: Planner): Generator<void> {
  const { tile, rng } = P;
  for (let i = 0; i < tile.areas.count; i++) {
    const kind = tile.areas.kind[i] ?? 0;
    if (kind !== AreaKind.plaza && kind !== AreaKind.heritage) continue;
    const rings = areaRings(tile, i);
    const outer = rings[0];
    if (!outer) continue;
    const xs = outer.filter((_, k) => k % 2 === 0);
    const zs = outer.filter((_, k) => k % 2 === 1);
    const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
    const box = (x1 - x0) * (z1 - z0);
    const lift = kind * (PLAZA_LIFT / AreaKind.plaza);
    const inside = (q: P2): boolean => pointInRings(rings, ...q);
    const tries = Math.min(90, Math.ceil(box / (kind === AreaKind.plaza ? 70 : 260)));
    for (let k = 0; k < tries; k++) {
      if (k % 10 === 0) yield;
      const c: P2 = [rng.range(x0, x1), rng.range(z0, z1)];
      const turn = rng.range(0, 6.28);
      if (!inside(c)) continue;
      if (k % 3 === 0) {
        const len = rng.range(14, 34);
        const b: P2 = [c[0] + Math.sin(turn) * len, c[1] + Math.cos(turn) * len];
        if (
          [0.25, 0.5, 0.75, 1].every((f) =>
            inside([c[0] + (b[0] - c[0]) * f, c[1] + (b[1] - c[1]) * f]),
          )
        )
          P.band({ a: c, b, len }, 1, [0, 1.4], lift, -2, 1.4);
        continue;
      }
      if (k % 13 === 1) {
        if (P.apart(c)) P.post(rng.pick([RobotKind.guide, RobotKind.patrol]), c, turn, lift);
        continue;
      }
      if (!P.apart(c)) continue;
      const n = rng.int(2, 3);
      for (let j = 0; j < n; j++) {
        const a = turn + (j / n) * 6.28;
        const r = 0.55 + n * 0.06;
        const q: P2 = [c[0] + Math.sin(a) * r, c[1] + Math.cos(a) * r];
        if (inside(q)) P.stand(q, a + Math.PI, lift); // 둘러서서 서로 본다
      }
    }
  }
}

// 큰길 바깥 차로의 큰 로봇, 모서리의 순찰 로봇, 큰길 위의 화물 드론
function machines(P: Planner, roads: readonly Road[]): void {
  const { tile, rng, life } = P;
  for (const r of roads) {
    if (!cross(r.kind) || r.half < 4.5) continue;
    for (const c of r.chords) {
      if (c.len < 34) continue;
      const [ux, uz] = [(c.b[0] - c.a[0]) / c.len, (c.b[1] - c.a[1]) / c.len];
      const oneway = ((tile.roads.flags[r.i] ?? 0) & RoadFlag.oneway) !== 0;
      const p = (s: number, o: number): P2 => [c.a[0] + ux * s - uz * o, c.a[1] + uz * s + ux * o];
      for (const side of oneway ? ([1] as const) : ([1, -1] as const)) {
        if (!rng.chance(Math.min(0.7, c.len / 110))) continue;
        const o = side * (r.half - 1.7);
        const ends = [P.at(p(3, o), r.lift), P.at(p(c.len - 3, o), r.lift)] as const;
        const mid = P.at(p(c.len / 2, o), r.lift);
        if (Math.abs(mid[1] - (ends[0][1] + ends[1][1]) / 2) > 0.2) continue;
        P.bigRobot(life.big, rng.pick([BigKind.hauler, BigKind.sweeper, BigKind.collector]), {
          mode: RobotMode.sweep,
          a: side > 0 ? ends[0] : ends[1],
          b: side > 0 ? ends[1] : ends[0],
          speed: rng.range(1.6, 2.4),
          phase: rng.next(),
          shift: 0,
        });
      }
      if (c.len > 60 && r.kind <= RoadKind.secondary && rng.chance(0.5)) {
        const y = rng.range(58, 82);
        P.bigRobot(life.sky, BigKind.cargoDrone, {
          mode: RobotMode.sweep,
          a: P.at(p(0, 0), y),
          b: P.at(p(c.len, 0), y),
          speed: 8,
          phase: rng.next(),
        });
      }
    }
  }
  for (let n = 0; n < tile.nodes.count; n++) {
    const f = tile.nodes.flags[n] ?? 0;
    if (!(f & NodeFlag.signal) || f & NodeFlag.raised || !rng.chance(0.35)) continue;
    const [x, z] = [(tile.nodes.x[n] ?? 0) * UNIT, (tile.nodes.z[n] ?? 0) * UNIT];
    const turn = rng.range(0, 6.28);
    for (let k = 0; k < 24; k++) {
      const a = turn + (k / 8) * 6.28;
      const d = 8 + Math.floor(k / 8) * 4;
      const p: P2 = [x + Math.sin(a) * d, z + Math.cos(a) * d];
      if (!P.streets.clear(...p, 0.95) || P.streets.open(...p, 2.2)) continue; // 벽을 등진 자리만
      if (!P.apart(p)) continue;
      P.streets.claim(p, p, 0.95);
      P.bigRobot(life.big, BigKind.sentinel, {
        mode: RobotMode.stay,
        a: P.at(p, WALK_LIFT),
        yaw: a + Math.PI,
      });
      break;
    }
  }
}

// 연석에서 잰 걷는 줄의 자리
function walkLanes(walk: number): number[] {
  if (walk < 3) return [0.6, walk - 0.5];
  const n = Math.floor((walk - KERB - 0.4) / 0.95) + 1;
  return Array.from({ length: n }, (_, k) => KERB + ((walk - KERB - 0.4) * k) / Math.max(1, n - 1));
}

// 타일 하나의 사람과 로봇. 같은 타일은 언제나 같은 배치를 낸다. 프레임을 막지 않게 조금씩 돈다
export function* planTile(
  tile: WorldTile,
  around: readonly WorldTile[],
  solids: readonly Solid[] = [],
  gone?: Gone,
  feet?: readonly Float32Array[],
): Generator<void, TileLife> {
  const P = new Planner(tile, around, solids, gone, feet);
  yield* P.streets.fill();
  const roads = roadsOf(tile);
  yield;
  machines(P, roads);
  yield;
  crossings(P); // 걷는 줄이 건널 사람을 비켜 가게 먼저 놓는다
  yield;
  yield* posts(P, roads);
  yield;
  // 보도가 있는 큰길 먼저, 그다음 보행로, 마지막이 골목
  const rank = (r: Road): number => (r.walk > 0 ? r.kind : isWalkway(r.kind) ? 20 : 40);
  let k = 0;
  for (const r of [...roads].sort((a, b) => rank(a) - rank(b) || a.i - b.i)) {
    for (const c of r.chords) {
      if (c.len < SHORTEST) continue;
      if (r.walk > 0) {
        const lanes = walkLanes(r.walk).map((o) => r.half + o);
        const [ux, uz] = [(c.b[0] - c.a[0]) / c.len, (c.b[1] - c.a[1]) / c.len];
        for (const side of [1, -1] as const) {
          const n: P2 = [-uz * side, ux * side];
          const o = r.half + 0.5;
          const median = [0.25, 0.5, 0.75].filter((f) =>
            P.streets.between(
              c.a[0] + ux * c.len * f + n[0] * o,
              c.a[1] + uz * c.len * f + n[1] * o,
              ...n,
              MEDIAN,
              r.i,
            ),
          );
          if (median.length < 2) P.band(c, side, lanes, WALK_LIFT, -2);
        }
      } else if (r.half < 1.4) {
        const side = P.rng.chance(0.5) ? 1 : -1;
        P.band(c, side, [-r.half + 0.3, r.half - 0.3], r.lift, r.i, 0.7);
      } else {
        const lane = Math.min(1.6, r.half - 0.9);
        const own = isWalkway(r.kind) ? 1.2 : 0.75;
        for (const side of [1, -1] as const)
          P.band(c, side, [r.half - 0.4 - lane, r.half - 0.4], r.lift, r.i, own);
      }
    }
    if (++k % 3 === 0) yield;
  }
  yield;
  yield* plazas(P);
  return P.life;
}
