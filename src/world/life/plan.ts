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
import { RouteBook } from '../../neon/routes';
import { RouteEnd, loopLength, type Loop, type V3 } from '../../neon/sidewalks';
import { STAND, WALK, type Walker } from '../../neon/walkerMotion';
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
import type { Foot } from '../future/feet';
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
  routes: RouteBook; // 걷는 사람과 로봇의 길
}

const BODY = 0.3; // m, 걷는 사람의 반지름
const STANDING = 1.5; // m, 이보다 짧은 띠는 버린다
const SHORTEST = 15; // m, 걸어서 지나가는 길 하나
const OPEN_SPAN = 30; // m, 이보다 길면 문이 없는 끝에서 옅어지며 지나간다
const DOOR_GAP = 1.1; // m, 옆줄의 문까지
const CROWD = 0.3; // 명/m, 가장 붐비는 곳의 한 줄
const JOIN = 14; // m, 이만큼 떨어진 띠까지 잇는다
const SIGNAL = 48; // s, 횡단보도의 주기
const GREEN = 26; // s
const ASIDE = 14; // m, 연석에서 보도의 띠까지
const LEAVE = 36; // m, 건넌 뒤 문을 찾아 걷는 거리
const OPEN_LEAVE = 12; // m, 문이 없을 때 옅어지기까지 걷는 거리
const OPEN_SHARE = 0.06;
const STRETCH = 140; // m, 문에서 문까지 걷는 거리. 길면 멀리 있는 사람이 가까운 몫을 쓴다
const RING = 260; // m, 블록을 도는 길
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

// 보도나 골목 한쪽의 곧은 띠. 끝 0은 s0, 끝 1은 s1
interface Band {
  p: (s: number, o: number) => P2; // 길을 따라 s, 옆으로 o
  u: P2; // s가 느는 쪽
  side: 1 | -1;
  n: P2; // 건물 쪽
  lanes: readonly number[]; // 건물 쪽부터
  lift: number;
  own: number;
  busy: number;
  s0: number;
  s1: number;
  mood: Mood;
  doors: Map<number, number>; // s(0.5 m 칸) → 안쪽 줄에서 문까지의 깊이
  joins: [Join | null, Join | null];
  release: () => void;
}

interface Join {
  to: Band;
  end: 0 | 1; // to의 어느 끝으로 들어가는가
}

interface Flow {
  loop: Loop;
  kind: DistrictKind;
  busy: number;
  open: boolean; // 끝이 문이 아니라 길 가운데에서 옅어진다
}

interface Crosser {
  from: P2; // 연석
  to: P2;
  green: number; // s, 신호가 열리는 때
  kind: DistrictKind;
}

interface Step {
  b: Band;
  dir: 1 | -1;
}

// 한 줄이 띠 하나를 지나는 토막. bend는 다음 토막 앞에서 꺾는 자리
interface Leg extends Step {
  from: number;
  to: number;
  bend: P2 | null;
}

const outward = (b: Band, end: 0 | 1): P2 => (end ? b.u : [-b.u[0], -b.u[1]]);

class Planner {
  readonly life: TileLife = {
    walkers: [],
    kinds: [],
    street: [],
    big: [],
    sky: [],
    routes: new RouteBook(),
  };
  readonly streets: Streets;
  readonly rng: Rng;
  private readonly bands: Band[] = [];
  readonly crossers: Crosser[] = [];
  private readonly flows: Flow[] = [];
  private readonly mood: (x: number, z: number) => Mood;
  private readonly groups: P2[] = [];
  private readonly ox: number;
  private readonly oz: number;

  constructor(
    readonly tile: WorldTile,
    around: readonly WorldTile[],
    solids: readonly Solid[],
    gone?: Gone,
    feet?: readonly Foot[],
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

  // 가운데 선에서 side 쪽으로 lanes만큼 떨어진 줄들의 띠. lanes는 차도에서 건물 쪽 순서. 막힌 곳에서 끊는다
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
    const [o0, o1] = [lanes[0] ?? 0, lanes[lanes.length - 1] ?? 0];
    const mid = (o0 + o1) / 2;
    const across = lanes.flatMap((o, k) => (k ? [(o + (lanes[k - 1] ?? o)) / 2, o] : [o]));
    const n = Math.max(1, Math.round(c.len / 1.5));
    let from = -1;
    const spans: [number, number][] = [];
    for (let i = 0; i <= n + 1; i++) {
      const s = (i / n) * c.len;
      const free = i <= n && across.every((o) => streets.clear(...p(s, o), BODY, own));
      if (free && from < 0) from = s;
      if (free || from < 0) continue;
      spans.push([from, s - c.len / n]);
      from = -1;
    }
    for (const [s0, s1] of spans) {
      if (s1 - s0 < STANDING) continue;
      this.bands.push({
        p,
        u: [ux, uz],
        side,
        n: [-uz * side, ux * side],
        lanes: [...lanes].reverse(),
        lift,
        own,
        busy,
        s0,
        s1,
        mood: this.mood(...p((s0 + s1) / 2, mid)),
        doors: new Map(),
        joins: [null, null],
        release: streets.hold(p(s0, mid), p(s1, mid), (o1 - o0) / 2 + 0.3),
      });
    }
  }

  // a의 끝에서 b의 끝으로 줄 k가 꺾는 자리. s는 a에서 나가는 곳, t는 b로 들어가는 곳
  private corner(
    a: Band,
    ea: 0 | 1,
    b: Band,
    eb: 0 | 1,
    k: number,
  ): { s: number; t: number; bend: P2 | null } | null {
    const [oa, ob] = [a.lanes[k], b.lanes[k]];
    if (oa === undefined || ob === undefined) return null;
    const [da, away] = [outward(a, ea), outward(b, eb)];
    const db: P2 = [-away[0], -away[1]];
    const [sa, sb] = [ea ? a.s1 : a.s0, eb ? b.s1 : b.s0];
    const [pa, pb] = [a.p(sa, oa), b.p(sb, ob)];
    const [dx, dz] = [pb[0] - pa[0], pb[1] - pa[1]];
    const cross = da[0] * db[1] - da[1] * db[0];
    let [s, t, bend] = [sa, sb, null as P2 | null];
    if (Math.abs(cross) > 0.3) {
      const f = (dx * db[1] - dz * db[0]) / cross; // 두 줄이 만나는 곳까지: a의 끝에서
      const g = (dx * da[1] - dz * da[0]) / cross; // b의 끝에서
      if (Math.abs(f) > JOIN || Math.abs(g) > JOIN) return null;
      if (-f > (a.s1 - a.s0) / 2 || g > (b.s1 - b.s0) / 2) return null;
      bend = [pa[0] + da[0] * f, pa[1] + da[1] * f];
      if (f < 0) s += (ea ? 1 : -1) * f;
      if (g > 0) t += (eb ? -1 : 1) * g;
    } else if (dx * da[0] + dz * da[1] < -0.5) return null;
    const owns = [a.own, b.own];
    const [p, q] = [a.p(s, oa), b.p(t, ob)];
    const ok = bend
      ? this.streets.passable(p, bend, BODY, owns) && this.streets.passable(bend, q, BODY, owns)
      : this.streets.passable(p, q, BODY, owns);
    return ok ? { s, t, bend } : null;
  }

  // 가까운 끝끼리 잇는다. 건물이 같은 손 쪽에 남는 것만 이어 모퉁이를 돌고, 되돌아서지는 않는다
  *join(): Generator<void> {
    const ends = this.bands.flatMap((b) =>
      ([0, 1] as const).map((e) => ({ b, e, at: b.p(e ? b.s1 : b.s0, b.lanes[0] ?? 0) })),
    );
    ends.sort((p, q) => p.at[0] - q.at[0]);
    const pairs: { a: (typeof ends)[number]; b: (typeof ends)[number]; d: number }[] = [];
    for (const [i, a] of ends.entries()) {
      if (i % 200 === 199) yield;
      for (let j = i + 1; j < ends.length; j++) {
        const b = ends[j] as (typeof ends)[number];
        if (b.at[0] - a.at[0] > JOIN) break;
        const d = Math.hypot(b.at[0] - a.at[0], b.at[1] - a.at[1]);
        if (d > JOIN || a.b === b.b) continue;
        if (a.b.side * (a.e ? 1 : -1) !== b.b.side * (b.e ? -1 : 1)) continue;
        const [u, v] = [outward(a.b, a.e), outward(b.b, b.e)];
        if (u[0] * v[0] + u[1] * v[1] > 0.6) continue;
        pairs.push({ a, b, d });
      }
    }
    pairs.sort((p, q) => p.d - q.d);
    for (const [i, { a, b }] of pairs.entries()) {
      if (i % 40 === 39) yield;
      if (a.b.joins[a.e] || b.b.joins[b.e] || !this.corner(a.b, a.e, b.b, b.e, 0)) continue;
      a.b.joins[a.e] = { to: b.b, end: b.e };
      b.b.joins[b.e] = { to: a.b, end: a.e };
    }
  }

  // 이은 띠를 따라 줄마다 사람을 걷게 한다
  *walk(): Generator<void> {
    const seen = new Set<Band>();
    const used = new Set<Band>();
    for (const first of this.bands) {
      if (seen.has(first)) continue;
      let head: Step = { b: first, dir: 1 };
      let closed = false;
      for (let j = first.joins[0]; j && !closed; j = head.b.joins[head.dir > 0 ? 0 : 1]) {
        closed = j.to === first;
        if (!closed) head = { b: j.to, dir: j.end ? 1 : -1 };
      }
      const chain: Step[] = [];
      for (let at: Step | null = head; at && !seen.has(at.b);) {
        chain.push(at);
        seen.add(at.b);
        const j: Join | null = at.b.joins[at.dir > 0 ? 1 : 0];
        at = j && { b: j.to, dir: j.end ? -1 : 1 };
      }
      const rows = Math.max(...chain.map((s) => s.b.lanes.length));
      for (let k = 0; k < rows; k++) for (const b of this.row(chain, k, closed)) used.add(b);
      yield;
    }
    for (const b of this.bands) {
      if (!used.has(b)) b.release();
    }
    // 길 가운데에서 옅어지는 사람은 문에서 문으로 가는 사람의 OPEN_SHARE까지만 둔다. 상한에 걸리면 뒤의 길을 비우지 않고 고루 줄인다
    const count = (open: boolean): number =>
      this.flows.reduce((n, f) => n + (f.open === open ? loopLength(f.loop) * f.busy : 0), 0) *
      CROWD *
      0.82; // 로봇의 몫을 뺀 사람 수
    const [doors, fades] = [Math.max(count(false), 1), Math.max(count(true), 1)];
    const some = Math.min(fades, doors * OPEN_SHARE);
    const thin = Math.min(1, (WALKERS_MAX - this.life.walkers.length) / (doors + some));
    for (const f of this.flows)
      this.people(f.loop, f.kind, f.busy * thin * (f.open ? some / fades : 1));
  }

  // 줄 k를 이을 수 있는 데까지 이어 길로 만든다. 사람이 걷게 된 띠들을 돌려준다
  private row(chain: readonly Step[], k: number, closed: boolean): Band[] {
    const runs: Leg[][] = [];
    let run: Leg[] = [];
    let enter: number | null = null;
    let ring = closed;
    const last: { t?: number } = {};
    chain.forEach(({ b, dir }, i) => {
      if (b.lanes[k] === undefined) {
        ring = false;
        enter = null;
        return;
      }
      const next = chain[i + 1] ?? (closed ? chain[0] : undefined);
      const turn =
        next && next.b !== b
          ? this.corner(b, dir > 0 ? 1 : 0, next.b, next.dir > 0 ? 0 : 1, k)
          : null;
      const from = enter ?? (dir > 0 ? b.s0 : b.s1);
      const to = turn?.s ?? (dir > 0 ? b.s1 : b.s0);
      const on = (to - from) * dir > 0;
      run.push({ b, dir, from, to: on ? to : from, bend: turn?.bend ?? null });
      if (i === chain.length - 1 && turn) last.t = turn.t;
      enter = turn && i < chain.length - 1 ? turn.t : null;
      if (turn && i < chain.length - 1) return;
      if (!turn) ring = false;
      runs.push(run);
      run = [];
    });
    if (run.length) runs.push(run);
    const start = runs[0]?.[0];
    const loops = ring && last.t !== undefined && runs.length === 1 && chain.length > 2 && start;
    if (loops) start.from = last.t ?? start.from;
    return runs.flatMap((legs) => this.lane(legs, k, Boolean(loops)));
  }

  private lane(legs: readonly Leg[], k: number, ring: boolean): Band[] {
    const at: number[] = [0]; // 토막마다 시작까지의 거리
    legs.forEach((l, i) => at.push((at[i] ?? 0) + Math.abs(l.to - l.from)));
    const total = at[at.length - 1] ?? 0;
    if (ring && total > SHORTEST * 4 && total < RING) {
      this.route(legs, k, null, null, 0, total, at, true);
      return legs.map((l) => l.b);
    }
    // 줄마다 조금씩 비켜 문을 고른다
    const seek = (d: number, reach: number, step: 1 | -1 | 0): number | null => {
      for (let i = 0; i <= reach * 2; i++)
        for (const s of step ? [step] : [1, -1]) {
          const x = d + (s * i) / 2;
          if (x >= 0 && x <= total && this.doorAt(legs, at, x) > 0) return x;
        }
      return null;
    };
    const reach = total - SHORTEST;
    if (reach < 0) return [];
    const skip = Math.min(k * DOOR_GAP, reach);
    const head = seek(skip, reach - skip, 1);
    const tail = seek(total - skip, reach - skip, -1);
    const cuts: (number | null)[] = [head];
    const n = Math.max(1, Math.round(total / STRETCH));
    for (let i = 1; i < n; i++) {
      const d = seek((total * i) / n + skip, STRETCH / 3, 0);
      const before = cuts[cuts.length - 1] ?? 0;
      if (d !== null && d - before > SHORTEST * 2 && (tail ?? total) - d > SHORTEST * 2)
        cuts.push(d);
    }
    cuts.push(tail);
    const out: Band[] = [];
    for (let i = 1; i < cuts.length; i++) {
      let [a, b] = [cuts[i - 1] ?? null, cuts[i] ?? null];
      if (a === null || b === null) {
        if ((b ?? total) - (a ?? 0) < OPEN_SPAN) [a, b] = [null, null];
        if ((b ?? total) - (a ?? 0) < OPEN_SPAN) continue;
      } else if (b - a < SHORTEST) continue;
      this.route(legs, k, a, b, a ?? 0, b ?? total, at, false);
      legs.forEach((l, j) => {
        if ((at[j] ?? 0) < (b ?? total) && (at[j + 1] ?? 0) > (a ?? 0)) out.push(l.b);
      });
    }
    return out;
  }

  private spot(
    legs: readonly Leg[],
    at: readonly number[],
    d: number,
  ): { l: Leg; s: number } | null {
    for (const [i, l] of legs.entries())
      if (d <= (at[i + 1] ?? 0) || i === legs.length - 1)
        return { l, s: l.from + l.dir * Math.max(0, d - (at[i] ?? 0)) };
    return null;
  }

  private doorAt(legs: readonly Leg[], at: readonly number[], d: number): number {
    const q = this.spot(legs, at, d);
    if (!q) return 0;
    return this.depth(q.l.b, q.s);
  }

  // 띠의 안쪽 줄에서 문까지. 문이 없으면 0
  private depth(b: Band, s: number): number {
    const key = Math.round(s * 2);
    let depth = b.doors.get(key);
    if (depth === undefined) {
      const inner = b.lanes[0] ?? 0;
      depth = Infinity; // 비스듬한 벽에 몸이 묻히지 않게 옆자리까지 재서 가장 얕은 곳에 멈춘다
      for (const d of [0, -0.3, 0.3])
        if (depth > 0)
          depth = Math.min(depth, this.streets.door(...b.p(key / 2 + d, inner), ...b.n, b.own));
      b.doors.set(key, depth);
    }
    return depth;
  }

  // 연석에서 가까운 보도를 따라 걸어 들어갈 문까지, 없으면 보도를 따라 멀어지는 길
  private away(from: P2): { line: P2[]; open: boolean; len: number } | null {
    const { streets } = this;
    let best: { line: P2[]; open: boolean; len: number } | null = null;
    for (const b of this.bands) {
      const [x, z] = [from[0] - b.p(0, 0)[0], from[1] - b.p(0, 0)[1]];
      const s = Math.min(b.s1, Math.max(b.s0, x * b.u[0] + z * b.u[1]));
      const outer = b.lanes[b.lanes.length - 1] ?? 0;
      const o = (outer + (b.lanes[b.lanes.length - 2] ?? outer)) / 2; // 바깥 두 줄 사이로 걷는다
      const on = b.p(s, o);
      const gap = Math.hypot(on[0] - from[0], on[1] - from[1]);
      if (gap > ASIDE) continue;
      const lead = Math.min(1, 0.7 / Math.max(gap, 0.01));
      const off: P2 = [from[0] + (on[0] - from[0]) * lead, from[1] + (on[1] - from[1]) * lead];
      if (!streets.passable(off, on, BODY, [b.own])) continue;
      for (const dir of [1, -1] as const) {
        const room = Math.min(LEAVE, dir > 0 ? b.s1 - s : s - b.s0);
        let d = 0.5;
        for (; d <= room; d += 0.5) {
          const at = b.p(s + dir * d, o);
          if (!streets.passable(at, at, BODY, [b.own])) break;
          const depth = d >= 3 ? this.depth(b, s + dir * d) : 0;
          if (depth <= 0) continue;
          const sill = b.p(s + dir * d, (b.lanes[0] ?? 0) + depth);
          if (!streets.passable(at, sill, BODY * 0.5, [b.own])) continue;
          const len = gap + d + Math.hypot(sill[0] - at[0], sill[1] - at[1]);
          if (!best || best.open || len < best.len)
            best = { line: [from, on, at, sill], open: false, len };
          break;
        }
        const far = d - 1;
        if (far >= OPEN_LEAVE && (!best || (best.open && far + gap > best.len)))
          best = { line: [from, on, b.p(s + dir * far, o)], open: true, len: gap + far };
      }
    }
    if (best && !best.open) return best;
    // 이을 띠가 없으면 곧장 갈 수 있는 문이나 빈 길로 간다
    for (let k = 0; k < 16; k++) {
      const [nx, nz] = [Math.sin((k * Math.PI) / 8), Math.cos((k * Math.PI) / 8)];
      const to = (d: number): P2 => [from[0] + nx * d, from[1] + nz * d];
      const depth = streets.door(...from, nx, nz);
      if (depth >= 3 && streets.passable(to(0.7), to(depth - 0.4), BODY, [])) {
        if (!best || best.open || depth < best.len)
          best = { line: [from, to(depth)], open: false, len: depth };
        continue;
      }
      if (best) continue;
      if (streets.passable(to(0.7), to(OPEN_LEAVE + 4), BODY, []))
        best = { line: [from, to(OPEN_LEAVE + 4)], open: true, len: OPEN_LEAVE + 4 };
    }
    return best;
  }

  // 문에서 나와 연석에서 신호를 기다렸다 건너고, 건너편 보도로 이어 걷는다. 두 사람이 한 주기씩 번갈아 쓴다
  *cross(): Generator<void> {
    const { rng } = this;
    for (const [i, c] of this.crossers.entries()) {
      if (i % 4 === 3) yield;
      const [a, b] = [this.away(c.from), this.away(c.to)];
      if (!a || !b) continue;
      const long = Math.hypot(c.to[0] - c.from[0], c.to[1] - c.from[1]);
      const speed = Math.max(rng.range(1.15, 1.6), long / (GREEN - 3));
      const period = SIGNAL * 2;
      const pause = Math.min(rng.range(4, 16), period - (a.len + long + b.len) / speed - 1);
      if (pause < 1) continue;
      const line = [...[...a.line].reverse(), ...b.line].map((p): V3 => [
        p[0] + this.ox,
        WALK_LIFT,
        p[1] + this.oz,
      ]);
      const ends =
        RouteEnd.crossing + (a.open ? RouteEnd.openHead : 0) + (b.open ? RouteEnd.openTail : 0);
      const loop = this.life.routes.add(
        line,
        ends,
        (p) => this.streets.ground(p[0] - this.ox, p[2] - this.oz),
        [a.len, pause, period],
      );
      const start = c.green + rng.range(0, Math.min(3, GREEN - long / speed));
      for (const phase of [start, start + SIGNAL])
        this.walker({ kind: WALK, ...loop, speed, phase }, c.kind);
    }
  }

  private route(
    legs: readonly Leg[],
    k: number,
    head: number | null,
    tail: number | null,
    from: number,
    to: number,
    at: readonly number[],
    ring: boolean,
  ): void {
    const line: V3[] = [];
    const put = (p: P2, lift: number): void => {
      line.push([p[0] + this.ox, lift, p[1] + this.oz]);
    };
    const step = (d: number): void => {
      const q = this.spot(legs, at, d);
      if (!q) return;
      const { b } = q.l;
      const depth = this.doorAt(legs, at, d);
      const [inner, o] = [b.lanes[0] ?? 0, b.lanes[k] ?? 0];
      const [p, sill] = [b.p(q.s, o), b.p(q.s, inner + depth)];
      this.streets.claim(p, sill, 0.4);
      if (d === tail) put(p, b.lift);
      put(sill, b.lift);
      if (d === head) put(p, b.lift);
    };
    if (head !== null) step(head);
    let [busy, most, kind] = [0, 0, legs[0]?.b.mood.kind];
    legs.forEach((l, i) => {
      const [d0, d1] = [Math.max(from, at[i] ?? 0), Math.min(to, at[i + 1] ?? 0)];
      if (d1 < d0) return;
      const o = l.b.lanes[k] ?? 0;
      const s = (d: number): number => l.from + l.dir * (d - (at[i] ?? 0));
      if (head === null || d0 > from) put(l.b.p(s(d0), o), l.b.lift);
      if (tail === null || d1 < to) put(l.b.p(s(d1), o), l.b.lift);
      if (l.bend && (d1 < to || ring)) put(l.bend, l.b.lift);
      busy += (d1 - d0) * l.b.mood.busy * l.b.busy;
      if (d1 - d0 > most) [most, kind] = [d1 - d0, l.b.mood.kind];
    });
    if (tail !== null) step(tail);
    const open = [head === null, tail === null];
    if (k % 2) {
      line.reverse();
      open.reverse();
    }
    const ends = ring
      ? RouteEnd.closed
      : (open[0] ? RouteEnd.openHead : 0) + (open[1] ? RouteEnd.openTail : 0);
    const loop = this.life.routes.add(line, ends, (p) =>
      this.streets.ground(p[0] - this.ox, p[2] - this.oz),
    );
    this.flows.push({
      loop,
      kind: kind ?? 'midtown',
      busy: busy / Math.max(to - from, 1),
      open: open.includes(true) && !ring,
    });
  }

  private people(loop: Loop, kind: DistrictKind, busy: number): void {
    const { rng } = this;
    const L = loopLength(loop);
    const n = Math.min(Math.floor(L / 1.5), Math.round(L * CROWD * busy + rng.range(0, 0.7)));
    const speed = rng.range(1, 1.45);
    const share = kind === 'palace' || kind === 'park' ? 0.08 : 0.2;
    for (let i = 0; i < n; i++) {
      const phase = (i + rng.range(0.1, 0.6)) / n;
      if (rng.chance(share)) {
        const base = rng.pick([RobotKind.biped, RobotKind.delivery, RobotKind.quad] as const);
        this.robot(robotVariant(base, rng.next()), RobotMode.track, kind, {
          ...loop,
          speed,
          phase,
        });
      } else if (this.life.walkers.length < WALKERS_MAX)
        this.walker({ kind: WALK, ...loop, speed, phase }, kind);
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
      P.streets.hold(p, p, 0.28); // 신호를 기다리는 동안만 서 있는 자리라 지나갈 수는 있다
      P.streets.hold(q, q, 0.28);
      const [from, to] = k % 2 ? [p, q] : [q, p];
      P.crossers.push({ from, to, green: wait, kind: m.kind });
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
  feet?: readonly Foot[],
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
      if (c.len < STANDING) continue;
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
  yield;
  yield* P.join();
  yield;
  yield* P.cross();
  yield* P.walk();
  return P.life;
}
