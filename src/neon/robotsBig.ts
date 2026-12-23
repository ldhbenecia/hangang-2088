import { createRng, type Rng } from '../core/random';
import { mixHex } from '../core/color';
import { MATERIAL, NEON } from '../core/palette';
import {
  buildingContaining,
  districtAt,
  riverFrame,
  terrainHeight,
  type Layout,
  type Road,
} from '../city/layout';
import type { DistrictKind } from '../city/types';
import { GridHash, segmentBounds } from '../city/spatial';
import { serviceLane } from './lanes';
import { BigKind, ROBOT_SHELL, RobotKind, RobotMode, robotAccent, type Robot } from './robots';
import { planClimbers } from './robotsSite';

const BUS_SIDE = 14; // m, 이 안에 정류장이 있으면 그쪽 바깥 차로는 버스 몫이다
const ZONE_PAD = 10; // m, 교차로 구역에서 더 떨어진다(traffic과 약속한 값)
const DRONE_Y = 46; // m, 간선 위 화물 드론 고도의 아래 끝
const DRONE_R = 4.5; // m

const SHELL: Record<BigKind, number> = {
  [BigKind.sweeper]: mixHex(MATERIAL.laneYellow, MATERIAL.dongNumber, 0.2),
  [BigKind.collector]: mixHex(MATERIAL.dongNumber, NEON.neonTeal.hex, 0.35),
  [BigKind.hauler]: mixHex(MATERIAL.archSteel, MATERIAL.dongNumber, 0.55),
  [BigKind.pruner]: mixHex(MATERIAL.dongNumber, NEON.neonTeal.hex, 0.2),
  [BigKind.paver]: mixHex(MATERIAL.laneYellow, NEON.neonOrange.hex, 0.45),
  [BigKind.sentinel]: mixHex(MATERIAL.dongNumber, MATERIAL.laneWhite, 0.6),
  [BigKind.spider]: mixHex(MATERIAL.dongNumber, MATERIAL.laneWhite, 0.5),
  [BigKind.cargoDrone]: mixHex(MATERIAL.archSteel, MATERIAL.dongNumber, 0.5),
};

const ACCENT: Record<BigKind, number> = {
  [BigKind.sweeper]: NEON.neonCyan.hex,
  [BigKind.collector]: NEON.neonTeal.hex,
  [BigKind.hauler]: NEON.neonOrange.hex,
  [BigKind.pruner]: NEON.neonTeal.hex,
  [BigKind.paver]: NEON.neonAmber.hex,
  [BigKind.sentinel]: NEON.neonCyan.hex,
  [BigKind.spider]: NEON.neonCyan.hex,
  [BigKind.cargoDrone]: NEON.neonAmber.hex,
};

type Rest = Partial<Robot> & Pick<Robot, 'a'>;

export function bigRobot(rng: Rng, kind: BigKind, mode: RobotMode, rest: Rest): Robot {
  return {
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
    seed: rng.next(),
    shell: SHELL[kind],
    accent: ACCENT[kind],
  };
}

// 바깥 차로의 빈 구간: 교차로 구역을 빼고, 정류장이 있는 방향은 쓰지 않는다. l은 (-dz, dx) 쪽이 +
export interface ServiceSpan {
  r: Road;
  s0: number;
  s1: number;
  l: number;
}

export function serviceSpans(
  L: Layout,
  cutsOf: (r: Road, pad: number) => [number, number][],
  spansOf: (s0: number, s1: number, cuts: [number, number][], min: number) => [number, number][],
): ServiceSpan[] {
  const stops = L.slots.filter((s) => s.kind === 'busStop');
  const out: ServiceSpan[] = [];
  for (const r of L.roads) {
    const lane = serviceLane(r);
    if (lane === undefined) continue;
    const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
    const dx = (r.b.x - r.a.x) / len;
    const dz = (r.b.z - r.a.z) / len;
    const cuts = cutsOf(r, ZONE_PAD);
    for (const side of [1, -1]) {
      if (L.taxiStands.some((t) => L.roads[t.roadId] === r && t.dir === side)) continue; // 로보택시가 드나드는 방향
      const bus = stops.some((p) => {
        const s = (p.x - r.a.x) * dx + (p.z - r.a.z) * dz;
        const l = -(p.x - r.a.x) * dz + (p.z - r.a.z) * dx;
        return s > -5 && s < len + 5 && l * side > 0 && Math.abs(l) < r.width / 2 + BUS_SIDE;
      });
      if (bus) continue;
      for (const [s0, s1] of spansOf(ZONE_PAD, len - ZONE_PAD, cuts, 14))
        out.push({ r, s0, s1, l: side * lane });
    }
  }
  return out;
}

const WORK: ReadonlySet<DistrictKind> = new Set(['industrial', 'datacenter', 'megacore', 'core']);

function* laneRobots(L: Layout, rng: Rng, spans: readonly ServiceSpan[]): Generator<void, Robot[]> {
  const out: Robot[] = [];
  const trees = L.slots.filter((s) => s.kind === 'tree');
  for (const { r, s0, s1, l } of spans) {
    yield;
    const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
    const dx = (r.b.x - r.a.x) / len;
    const dz = (r.b.z - r.a.z) / len;
    const at = (s: number): [number, number, number] => {
      const x = r.a.x + dx * s - dz * l;
      const z = r.a.z + dz * s + dx * l;
      return [x, terrainHeight(x, z) + ROAD_Y, z];
    };
    const [a, b] = l > 0 ? [s0, s1] : [s1, s0]; // 진행 방향 오른쪽 차로
    const d = districtAt((r.a.x + r.b.x) / 2, (r.a.z + r.b.z) / 2);
    const roll = rng.next();
    if (roll < 0.17 && s1 - s0 >= 16) {
      // 가지치기: 이 차로에서 가장 가까운 가로수 옆에 선다
      let best: { s: number; d: number; x: number; z: number } | null = null;
      for (const t of trees) {
        const s = (t.x - r.a.x) * dx + (t.z - r.a.z) * dz;
        const tl = -(t.x - r.a.x) * dz + (t.z - r.a.z) * dx;
        const gap = Math.abs(tl - l);
        if (s < s0 + 3 || s > s1 - 3 || tl * l < 0 || gap > 7) continue;
        if (!best || gap < best.d) best = { s, d: gap, x: t.x, z: t.z };
      }
      if (best) {
        const p = at(best.s);
        out.push(
          bigRobot(rng, BigKind.pruner, RobotMode.stay, {
            a: p,
            yaw: Math.atan2(best.x - p[0], best.z - p[2]),
          }),
        );
        continue;
      }
    }
    if (roll < 0.27) {
      const s = rng.range(s0 + 5, s1 - 5);
      out.push(
        bigRobot(rng, BigKind.paver, RobotMode.stay, {
          a: at(s),
          yaw: Math.atan2(dx * Math.sign(l), dz * Math.sign(l)),
        }),
      );
      continue;
    }
    const kinds: BigKind[] = WORK.has(d)
      ? [BigKind.hauler, BigKind.collector, BigKind.hauler, BigKind.sweeper]
      : [BigKind.sweeper, BigKind.hauler, BigKind.collector];
    const n = Math.min(3, Math.max(1, Math.round((s1 - s0) / 70)));
    const speed = rng.range(1.0, 1.4); // 한 차로에서는 같은 속도라 서로 따라잡지 않는다
    const p0 = rng.next();
    const k0 = rng.int(0, kinds.length - 1);
    for (let i = 0; i < n; i++)
      out.push(
        bigRobot(rng, kinds[(k0 + i) % kinds.length] as BigKind, RobotMode.sweep, {
          a: at(a),
          b: at(b),
          speed,
          phase: (p0 + i / n) % 1,
          road: r.id,
        }),
      );
  }
  return out;
}
const ROAD_Y = 0.02; // m

const SENTINEL_R = 0.8; // m
const CORNER: Partial<Record<DistrictKind, number>> = {
  nightlife: 0.6,
  megacore: 0.7,
  corridor: 0.7,
  core: 0.6,
  midtown: 0.5,
  sangga: 0.4,
  industrial: 0.3,
  datacenter: 0.3,
  showroom: 0.4,
  oldtown: 0.15,
  campus: 0.3,
};

export interface Corner {
  p: readonly [number, number, number];
  yaw: number;
  d: DistrictKind;
}

const AIR_STREET: ReadonlySet<DistrictKind> = new Set(['nightlife', 'megacore']);

// 간선 위를 따라 나는 대형 화물 드론. 도로 위 하늘이 비지 않으면(고가, 구름다리) 더 높이 난다
function droneRoutes(L: Layout, rng: Rng): Robot[] {
  const out: Robot[] = [];
  const clearAt = (r: Road, y: number, l: number): boolean => {
    const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
    const dx = (r.b.x - r.a.x) / len;
    const dz = (r.b.z - r.a.z) / len;
    for (let s = 0; s <= len; s += 4)
      for (const o of [-DRONE_R, 0, DRONE_R])
        for (const h of [-3, 0, 2]) {
          const x = r.a.x + dx * s - dz * (l + o);
          const z = r.a.z + dz * s + dx * (l + o);
          if (terrainHeight(x, z) + 20 > y || buildingContaining(L, x, y + h, z) !== null)
            return false;
        }
    return true;
  };
  for (const r of L.roads) {
    const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
    const busy =
      r.kind === 'street' && AIR_STREET.has(districtAt((r.a.x + r.b.x) / 2, (r.a.z + r.b.z) / 2));
    if (!(r.kind === 'arterial' && len >= 220) && !(busy && len >= 120)) continue;
    if (!rng.chance(busy ? 0.5 : 0.6)) continue;
    const l = busy ? 0 : Math.min(6, r.width / 4);
    for (const side of busy ? [1] : [1, -1]) {
      const y = [0, 14, 28, 44]
        .map((k) => DRONE_Y + k + side * 4)
        .find((h) => clearAt(r, h, side * l));
      if (y === undefined) continue;
      const dx = (r.b.x - r.a.x) / len;
      const dz = (r.b.z - r.a.z) / len;
      const at = (s: number): [number, number, number] => [
        r.a.x + dx * s - dz * l * side,
        y,
        r.a.z + dz * s + dx * l * side,
      ];
      const n = Math.max(1, Math.round(len / 320));
      const p0 = rng.next();
      for (let i = 0; i < n; i++)
        out.push(
          bigRobot(rng, BigKind.cargoDrone, RobotMode.sweep, {
            a: side > 0 ? at(0) : at(len),
            b: side > 0 ? at(len) : at(0),
            speed: 9,
            phase: (p0 + i / n) % 1,
          }),
        );
    }
  }
  return out;
}

const RIVER_STEP = 260; // m, 강 위 항로 한 마디이자 드론 간격
const RIVER_Y = 92; // m, 다리 탑보다 위, 드론 군집보다 아래

// 한강을 따라 양방향으로 이어 나는 화물 드론 줄. 마디마다 한 대가 같은 박자로 날아, 앞 마디가 끝나는 자리에서 다음 마디가 이어받는다
function riverRoute(L: Layout, rng: Rng): Robot[] {
  const cl = L.river.centerline;
  const x0 = (cl[0]?.x ?? 0) + 60;
  const x1 = (cl[cl.length - 1]?.x ?? 0) - 60;
  const n = Math.floor((x1 - x0) / RIVER_STEP);
  const out: Robot[] = [];
  for (const side of [1, -1]) {
    const at = (i: number): [number, number, number] => {
      const f = riverFrame(x0 + i * RIVER_STEP);
      const o = side * 48;
      return [f.p.x + f.south.x * o, RIVER_Y + side * 7, f.p.z + f.south.z * o];
    };
    const phase = rng.next();
    for (let i = 0; i < n; i++) {
      const [p, q] = [at(i), at(i + 1)];
      const [a, b] = side > 0 ? [p, q] : [q, p];
      out.push(
        bigRobot(rng, BigKind.cargoDrone, RobotMode.sweep, {
          a,
          b,
          side: 0, // 끝에서 사라지지 않는다
          speed: Math.hypot(b[0] - a[0], b[2] - a[2]) / (RIVER_STEP / 11),
          phase,
        }),
      );
    }
  }
  return out;
}

// 번화가에서 인도 띠 바깥의 빈터(건물 앞 빈 보도, 교차로 옆 남은 땅)를 채울 확률
const FILL: Partial<Record<DistrictKind, number>> = {
  nightlife: 0.85,
  megacore: 0.4,
  corridor: 0.75,
  core: 0.4,
  midtown: 0.25,
  sangga: 0.3,
  showroom: 0.25,
  industrial: 0.12,
  datacenter: 0.15,
};
const BIG_STAY: readonly (readonly [BigKind, number])[] = [
  [BigKind.hauler, 2.3],
  [BigKind.sentinel, SENTINEL_R],
  [BigKind.pruner, 1.6],
  [BigKind.collector, 2.7],
];
const CAM_BODY = 7; // m, 프리셋 카메라 코앞을 막지 않는다
const CAM_BIG = 14; // m
const SENTINEL_GAP = 18; // m, 안내·경비는 띄엄띄엄 선다
const ROAD_PAD = 1.6; // m, 빈 땅에 설 때 차도와 횡단보도에서 더 떨어진다
const SMALL_STAY: readonly RobotKind[] = [
  RobotKind.strider,
  RobotKind.porter,
  RobotKind.guide,
  RobotKind.recycler,
  RobotKind.ballbot,
  RobotKind.quad,
  RobotKind.biped,
  RobotKind.hexa,
  RobotKind.delivery,
];
// 그려진 차도 위인지. 도로 끝은 교차로에서 반폭만큼 더 나가 그려진다
function roadTest(L: Layout): (x: number, z: number, pad: number) => boolean {
  const grid = new GridHash(64);
  const roads = L.roads.filter((r) => r.kind !== 'stair');
  roads.forEach((r, id) => grid.insert(id, segmentBounds(r.a, r.b, r.width + 6)));
  return (x, z, pad) => {
    for (const id of grid.query({ minX: x, minZ: z, maxX: x, maxZ: z })) {
      const r = roads[id] as Road;
      const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z) || 1;
      const dx = (r.b.x - r.a.x) / len;
      const dz = (r.b.z - r.a.z) / len;
      const s = (x - r.a.x) * dx + (z - r.a.z) * dz;
      const l = -(x - r.a.x) * dz + (z - r.a.z) * dx;
      const h = r.width / 2 + pad;
      if (Math.abs(l) < h && s > -h && s < len + h) return true;
    }
    return false;
  };
}

const FILL_STEP = 3.2; // m
const FILL_DEPTH = 14; // m, 인도 끝에서 이만큼 안쪽까지 본다
const SIDEWALK_H = 0.15; // m

export interface Yard {
  walk(d: DistrictKind): number; // m, 인도 띠 폭
  paved(x: number, z: number, r: number): boolean;
  free(x: number, z: number, r: number): boolean;
  claim(x: number, z: number, r: number): void;
  near(x: number, z: number, r: number): boolean; // 거리 높이 카메라가 r 안에 있다
}

export interface Standing {
  p: readonly [number, number, number];
  yaw: number;
}

function* fillLots(
  L: Layout,
  rng: Rng,
  y: Yard,
  onRoad: (x: number, z: number, pad: number) => boolean,
): Generator<void, { big: Robot[]; street: Robot[]; people: Standing[] }> {
  const big: Robot[] = [];
  const street: Robot[] = [];
  const people: Standing[] = [];
  const guards = new GridHash(32);
  let turn = rng.int(0, 3);
  let small = 0;
  for (const r of L.roads) {
    if (r.kind !== 'arterial' && r.kind !== 'street') continue;
    const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
    const chance = FILL[districtAt((r.a.x + r.b.x) / 2, (r.a.z + r.b.z) / 2)] ?? 0;
    if (chance === 0 || len < 20) continue;
    yield;
    const dx = (r.b.x - r.a.x) / len;
    const dz = (r.b.z - r.a.z) / len;
    for (const side of [1, -1]) {
      for (let s = 3; s < len - 3; s += FILL_STEP) {
        for (let o = 1.2; o < FILL_DEPTH; o += FILL_STEP) {
          if (!rng.chance(chance)) continue; // 지형 높이 계산이 비싸서 버릴 칸을 먼저 거른다
          const l0 = side * (r.width / 2 + o);
          const x0 = r.a.x + dx * s - dz * l0;
          const z0 = r.a.z + dz * s + dx * l0;
          const island = !y.paved(x0, z0, 0.6);
          const l = island ? l0 : l0 + side * y.walk(districtAt(x0, z0)); // 보도에서는 사람이 다니는 띠 바깥
          const x = r.a.x + dx * s - dz * l;
          const z = r.a.z + dz * s + dx * l;
          if (island === y.paved(x, z, 0.6) || y.near(x, z, CAM_BODY)) continue;
          if (!y.free(x, z, 0.75) || (island && onRoad(x, z, ROAD_PAD))) continue;
          const ground = terrainHeight(x, z);
          if (Math.abs(terrainHeight(x0, z0) - ground) > 0.15) continue;
          const d = districtAt(x, z);
          const p = [x, ground + (island ? 0.03 : SIDEWALK_H), z] as const;
          const yaw = Math.atan2(dz * side, -dx * side) + rng.range(-0.4, 0.4); // 길을 본다
          const roll = rng.next();
          if (roll > 0.42) {
            const n = rng.int(2, 4); // 둘러서서 이야기하는 사람들
            const turn0 = rng.range(0, 6.28);
            for (let k = 0; k < n; k++) {
              const a = turn0 + (k / n) * 6.28;
              people.push({
                p: [x + Math.sin(a) * 0.5, p[1], z + Math.cos(a) * 0.5],
                yaw: a + Math.PI + rng.range(-0.4, 0.4),
              });
            }
            y.claim(x, z, 0.8);
            continue;
          }
          if (roll < 0.16) {
            const at = [0, 1, 2, 3].find((n) => {
              const [k, room] = BIG_STAY[(turn + n) % BIG_STAY.length] as readonly [
                BigKind,
                number,
              ];
              if (
                k === BigKind.sentinel &&
                guards.query({ minX: x, minZ: z, maxX: x, maxZ: z }).length > 0
              )
                return false;
              return (
                y.free(x, z, room) && !y.near(x, z, CAM_BIG) && !onRoad(x, z, room + ROAD_PAD - 0.8)
              );
            });
            if (at === undefined) continue;
            const [k, room] = BIG_STAY[(turn + at) % BIG_STAY.length] as readonly [BigKind, number];
            turn += at + 1;
            y.claim(x, z, room + 0.6);
            if (k === BigKind.sentinel)
              guards.insert(big.length, {
                minX: x - SENTINEL_GAP,
                minZ: z - SENTINEL_GAP,
                maxX: x + SENTINEL_GAP,
                maxZ: z + SENTINEL_GAP,
              });
            big.push(bigRobot(rng, k, RobotMode.stay, { a: p, yaw }));
            continue;
          }
          const kind = SMALL_STAY[small++ % SMALL_STAY.length] as RobotKind;
          y.claim(x, z, 0.8);
          street.push({
            ...bigRobot(rng, BigKind.sentinel, RobotMode.stay, { a: p, yaw }),
            kind,
            shell: ROBOT_SHELL[kind],
            accent: robotAccent(d, rng.next()),
          });
        }
      }
    }
  }
  return { big, street, people };
}

export interface BigRobots {
  street: Robot[]; // 빈터에 선 인도 로봇
  ground: Robot[];
  sky: Robot[]; // 외벽과 하늘: 멀리서도 고른다
  people: Standing[]; // 빈터에 둘러선 사람
}

export function* bigSteps(
  L: Layout,
  corners: readonly Corner[],
  spans: readonly ServiceSpan[],
  y: Yard,
  seed = 0xb166,
): Generator<void, BigRobots> {
  const rng = createRng(seed);
  const ground = yield* laneRobots(L, rng, spans);
  for (const c of corners) {
    if (!rng.chance(CORNER[c.d] ?? 0) || !y.free(c.p[0], c.p[2], SENTINEL_R)) continue;
    if (y.near(c.p[0], c.p[2], CAM_BIG)) continue;
    y.claim(c.p[0], c.p[2], SENTINEL_R + 0.1);
    ground.push(bigRobot(rng, BigKind.sentinel, RobotMode.stay, { a: c.p, yaw: c.yaw }));
  }
  const fill = yield* fillLots(L, rng, y, roadTest(L));
  ground.push(...fill.big);
  yield;
  const sky: Robot[] = [];
  for (const c of planClimbers(L)) {
    const { face } = c;
    const x = face.center.x + face.tangent.x * c.u;
    const z = face.center.z + face.tangent.z * c.u;
    sky.push(
      bigRobot(rng, BigKind.spider, RobotMode.climb, {
        a: [x, c.y0, z],
        b: [x, c.y1, z],
        speed: 0.6,
        yaw: Math.atan2(face.normal.x, face.normal.z),
      }),
    );
  }
  yield;
  sky.push(...droneRoutes(L, rng), ...riverRoute(L, rng));
  return { ground, sky, street: fill.street, people: fill.people };
}
