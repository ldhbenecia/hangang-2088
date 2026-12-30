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
import { loopLength, type Loop, type V3 } from '../../neon/sidewalks';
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
import { Streets, areaRings, chords, roadLine, type Chord, type P2 } from './streets';

const WALK_LIFT = surfaceLift('sidewalk');

export interface TileLife {
  walkers: Walker[]; // 절대 좌표
  kinds: DistrictKind[]; // walkers와 나란한 옷차림의 동네
  street: Robot[];
  big: Robot[];
  sky: Robot[];
}

const BODY = 0.3; // m, 걷는 사람의 반지름
const SHORTEST = 9; // m, 트랙 하나
const SAG = 0.1; // m, 트랙의 직선과 땅의 차이
const WALKERS_MAX = 2100; // 타일 하나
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

class Planner {
  readonly life: TileLife = { walkers: [], kinds: [], street: [], big: [], sky: [] };
  readonly streets: Streets;
  readonly rng: Rng;
  private readonly mood: (x: number, z: number) => Mood;
  private readonly ox: number;
  private readonly oz: number;

  constructor(
    readonly tile: WorldTile,
    around: readonly WorldTile[],
    solids: readonly Solid[],
  ) {
    this.streets = new Streets(tile, around, solids);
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

  // 가운데 선에서 side 쪽으로 o0..o1만큼 떨어진 두 차선 사이를 도는 트랙. 막힌 곳에서 끊는다
  band(c: Chord, side: 1 | -1, o0: number, o1: number, lift: number, own: number, busy = 1): void {
    const { streets } = this;
    const [ux, uz] = [(c.b[0] - c.a[0]) / c.len, (c.b[1] - c.a[1]) / c.len];
    const p = (s: number, o: number): P2 => [
      c.a[0] + ux * s - uz * side * o,
      c.a[1] + uz * s + ux * side * o,
    ];
    const n = Math.max(1, Math.round(c.len / 1.5));
    let from = -1;
    for (let i = 0; i <= n + 1; i++) {
      const s = (i / n) * c.len;
      const free =
        i <= n && [o0, (o0 + o1) / 2, o1].every((o) => streets.clear(...p(s, o), BODY, own));
      if (free && from < 0) from = s;
      if (free || from < 0) continue;
      this.track(p, from + 0.4, s - c.len / n - 0.4, side, o0, o1, lift, busy);
      from = -1;
    }
  }

  private track(
    p: (s: number, o: number) => P2,
    s0: number,
    s1: number,
    side: 1 | -1,
    o0: number,
    o1: number,
    lift: number,
    busy: number,
  ): void {
    if (s1 - s0 < SHORTEST) return;
    const mid = (s0 + s1) / 2;
    const y = (s: number, o: number): number => this.streets.ground(...p(s, o));
    for (const o of [o0, o1])
      for (const f of [0.25, 0.5, 0.75]) {
        const line = y(s0, o0) + (y(s1, o0) - y(s0, o0)) * f;
        if (Math.abs(y(s0 + (s1 - s0) * f, o) - line) <= SAG) continue;
        this.track(p, s0, mid - 0.4, side, o0, o1, lift, busy);
        this.track(p, mid + 0.4, s1, side, o0, o1, lift, busy);
        return;
      }
    const loop: Loop = {
      a: this.at(p(s0, o0), lift),
      b: this.at(p(s1, o0), lift),
      side,
      shift: o1 - o0,
    };
    this.streets.claim(p(s0, (o0 + o1) / 2), p(s1, (o0 + o1) / 2), (o1 - o0) / 2 + 0.3);
    this.people(loop, this.mood(...p(mid, (o0 + o1) / 2)), busy);
  }

  people(loop: Loop, m: Mood, busy: number): void {
    const { rng } = this;
    const L = loopLength(loop);
    const n = Math.min(
      Math.floor(L / 1.5),
      Math.round(L * 0.22 * m.busy * busy + rng.range(0, 0.7)),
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
      const o = r.walk > 0 ? r.half + 1 : r.half - 0.5;
      for (let k = rng.int(2, 6); k > 0; k--)
        P.stand(p(s + k * rng.range(0.75, 1), o), out + rng.range(-0.4, 0.4), lift(o), own);
      continue;
    }
    // 벽에서 가장 가까운 빈자리
    let o = edge + 2;
    while (o > r.half - 1 && !P.streets.clear(...p(s, o), 0.35, own)) o -= 0.4;
    if (o <= Math.max(0.4, r.half - 1)) continue;
    if (exit) {
      P.post(RobotKind.guide, p(s, o), out, lift(o), own);
      for (let k = 0; k < 3; k++)
        P.stand(p(s + rng.range(1, 3.5) * (k % 2 ? 1 : -1), o), rng.range(0, 6.28), lift(o), own);
      continue;
    }
    if (rng.chance(0.16)) {
      P.post(
        rng.pick([RobotKind.ballbot, RobotKind.guide, RobotKind.recycler]),
        p(s, o),
        out,
        lift(o),
        own,
      );
      continue;
    }
    const n = rng.pick([1, 1, 2, 2, 3]);
    for (let k = 0; k < n; k++) {
      const face =
        n === 1 ? out + rng.range(-0.8, 0.8) : Math.atan2(ux, uz) + (k % 2 ? Math.PI : 0); // 둘이면 마주 본다
      P.stand(p(s + k * 0.85, o - (k === 2 ? 0.7 : 0)), face, lift(o), own);
    }
  }
}

const cross = (kind: number): boolean => kind <= RoadKind.tertiary && kind !== RoadKind.motorway;

// 신호가 바뀌면 횡단보도를 건너는 사람
function crossings(P: Planner): void {
  const { tile, rng } = P;
  const R = tile.roads;
  for (let i = 0; i < R.count; i++) {
    const flags = R.flags[i] ?? 0;
    if (!(flags & RoadFlag.crossing) || flags & (RoadFlag.tunnel | RoadFlag.bridge)) continue;
    const line = roadLine(tile, i);
    const [a, b] = [line[0], line[line.length - 1]];
    if (!a || !b) continue;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 5 || len > 50) continue;
    const [ux, uz] = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    const half = Math.max(2, (R.width[i] ?? 0) / 8);
    const m = P.moodAt([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
    const n = Math.round(4 + 12 * m.busy);
    const wait = rng.range(0, 40); // s, 이 횡단보도의 신호 자리
    for (let k = 0; k < n; k++) {
      const o = ((k + 0.5) / n - 0.5) * 2 * (half - 0.4);
      const back = 0.6 + (k % 3) * 0.8;
      const p = (s: number): P2 => [a[0] + ux * s - uz * o, a[1] + uz * s + ux * o];
      const ends = [p(-back), p(len + back)] as const;
      if (!ends.every((q) => P.streets.open(...q, 0.3))) continue;
      const [from, to] = k % 2 ? ends : [ends[1], ends[0]];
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
          P.band({ a: c, b, len }, 1, 0, 1.4, lift, -2, 1.4);
        continue;
      }
      if (k % 13 === 1) {
        P.post(rng.pick([RobotKind.guide, RobotKind.patrol, RobotKind.ballbot]), c, turn, lift);
        continue;
      }
      const n = rng.int(1, 4);
      for (let j = 0; j < n; j++) {
        const a = turn + (j / n) * 6.28;
        const r = n === 1 ? 0 : 0.55 + n * 0.06;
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
    if (!(f & NodeFlag.signal) || f & NodeFlag.raised || !rng.chance(0.6)) continue;
    const [x, z] = [(tile.nodes.x[n] ?? 0) * UNIT, (tile.nodes.z[n] ?? 0) * UNIT];
    const turn = rng.range(0, 6.28);
    for (let k = 0; k < 24; k++) {
      const a = turn + (k / 8) * 6.28;
      const d = 8 + Math.floor(k / 8) * 4;
      const p: P2 = [x + Math.sin(a) * d, z + Math.cos(a) * d];
      if (!P.streets.clear(...p, 0.95)) continue;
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

// 타일 하나의 사람과 로봇. 같은 타일은 언제나 같은 배치를 낸다. 프레임을 막지 않게 조금씩 돈다
export function* planTile(
  tile: WorldTile,
  around: readonly WorldTile[],
  solids: readonly Solid[] = [],
): Generator<void, TileLife> {
  const P = new Planner(tile, around, solids);
  yield* P.streets.fill();
  const roads = roadsOf(tile);
  yield;
  machines(P, roads);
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
        const lane = Math.min(1.5, r.walk - 1.1);
        for (const side of [1, -1] as const) {
          const o = r.half + 0.6;
          P.band(c, side, o, o + lane, WALK_LIFT, -2);
          if (r.walk >= 4.4) P.band(c, side, o + lane + 1, o + r.walk - 1, WALK_LIFT, -2, 0.8);
        }
      } else if (r.half < 1.4) P.band(c, 1, -r.half + 0.3, r.half - 0.3, r.lift, r.i, 0.7);
      else {
        const lane = Math.min(1.6, r.half - 0.9);
        const own = isWalkway(r.kind) ? 1.2 : 0.75;
        for (const side of [1, -1] as const)
          P.band(c, side, r.half - 0.4 - lane, r.half - 0.4, r.lift, r.i, own);
      }
    }
    if (++k % 6 === 0) yield;
  }
  yield;
  yield* plazas(P);
  yield;
  crossings(P);
  return P.life;
}
