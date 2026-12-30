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
import { GridHash } from '../city/spatial';
import { serviceLane } from './lanes';
import { BigKind, ROBOT_SHELL, RobotKind, RobotMode, robotAccent, type Robot } from './robots';
import { planClimbers } from './robotsSite';

const BUS_SIDE = 14; // m, 이 안에 정류장이 있으면 그쪽 바깥 차로는 버스 몫이다
const ZONE_PAD = 10; // m, 교차로 구역에서 더 떨어진다(traffic과 약속한 값)
const DRONE_Y = 46; // m, 간선 위 화물 드론 고도의 아래 끝
const DRONE_R = 4.5; // m

export const BIG_SHELL: Record<BigKind, number> = {
  [BigKind.sweeper]: mixHex(MATERIAL.laneYellow, MATERIAL.dongNumber, 0.2),
  [BigKind.collector]: mixHex(
    mixHex(MATERIAL.archSteel, MATERIAL.dongNumber, 0.45),
    NEON.neonTeal.hex,
    0.12,
  ),
  [BigKind.hauler]: mixHex(MATERIAL.archSteel, MATERIAL.dongNumber, 0.55),
  [BigKind.pruner]: mixHex(MATERIAL.dongNumber, NEON.neonTeal.hex, 0.2),
  [BigKind.paver]: mixHex(MATERIAL.laneYellow, NEON.neonOrange.hex, 0.45),
  [BigKind.sentinel]: mixHex(MATERIAL.dongNumber, MATERIAL.laneWhite, 0.6),
  [BigKind.spider]: mixHex(MATERIAL.dongNumber, MATERIAL.laneWhite, 0.5),
  [BigKind.cargoDrone]: mixHex(MATERIAL.archSteel, MATERIAL.dongNumber, 0.5),
};

export const BIG_ACCENT: Record<BigKind, number> = {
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

function bigRobot(rng: Rng, kind: BigKind, mode: RobotMode, rest: Rest): Robot {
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
    shell: BIG_SHELL[kind],
    accent: BIG_ACCENT[kind],
  };
}

// 바깥 차로의 빈 구간: 교차로 구역을 빼고, 정류장이 있는 방향은 쓰지 않는다. l은 (-dz, dx) 쪽이 +
interface ServiceSpan {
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
      const n = Math.max(1, Math.round(len / 200));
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
    for (let k = 0; k < n * 2; k++) {
      const i = k >> 1;
      const [p, q] = [at(i), at(i + 1)];
      const [a, b] = side > 0 ? [p, q] : [q, p];
      out.push(
        bigRobot(rng, BigKind.cargoDrone, RobotMode.sweep, {
          a,
          b,
          side: 0, // 끝에서 사라지지 않는다
          speed: Math.hypot(b[0] - a[0], b[2] - a[2]) / (RIVER_STEP / 11),
          phase: (phase + (k % 2) / 2) % 1, // 마디마다 두 대
        }),
      );
    }
  }
  return out;
}

// 번화가에서 인도 띠 바깥의 빈터(건물 앞 빈 보도, 교차로 옆 남은 땅)를 채울 확률
const FILL: Partial<Record<DistrictKind, number>> = {
  nightlife: 1,
  megacore: 0.7,
  corridor: 1,
  core: 0.6,
  midtown: 0.35,
  sangga: 0.4,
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
const SENTINEL_GAP = 10; // m, 안내·경비는 띄엄띄엄 선다
const SMALL_STAY: readonly RobotKind[] = [
  RobotKind.strider,
  RobotKind.porter,
  RobotKind.guide,
  RobotKind.recycler,
  RobotKind.quad,
  RobotKind.hexa,
  RobotKind.delivery,
];
// 채운 자리 가운데 큰 로봇의 몫, 로봇 전체의 몫. 나머지는 사람
const FILL_SHARE: Partial<Record<DistrictKind, readonly [number, number]>> = {
  nightlife: [0.36, 0.6],
  corridor: [0.3, 0.56],
};
const FILL_STEP = 3.2; // m
const FILL_DEPTH = 14; // m, 인도 끝에서 이만큼 안쪽까지 본다
const SIDEWALK_H = 0.15; // m

interface Yard {
  walk(d: DistrictKind): number; // m, 인도 띠 폭
  paved(x: number, z: number, r: number): boolean;
  free(x: number, z: number, r: number): boolean;
  claim(x: number, z: number, r: number): void;
  near(x: number, z: number, r: number): boolean; // 거리 높이 카메라가 r 안에 있다
}

interface Standing {
  p: readonly [number, number, number];
  yaw: number;
}

function* fillLots(
  L: Layout,
  rng: Rng,
  y: Yard,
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
    const step = chance === 1 ? 2.2 : FILL_STEP; // 번화가와 업무 대로는 포장된 빈자리가 좁아 촘촘히 본다
    yield;
    const dx = (r.b.x - r.a.x) / len;
    const dz = (r.b.z - r.a.z) / len;
    for (const side of [1, -1]) {
      for (let s = 3; s < len - 3; s += step) {
        for (let o = 1.2; o < FILL_DEPTH; o += step) {
          if (!rng.chance(chance)) continue; // 지형 높이 계산이 비싸서 버릴 칸을 먼저 거른다
          const l0 = side * (r.width / 2 + o);
          const x0 = r.a.x + dx * s - dz * l0;
          const z0 = r.a.z + dz * s + dx * l0;
          if (!y.paved(x0, z0, 0.6)) continue;
          const l = l0 + side * y.walk(districtAt(x0, z0)); // 사람이 다니는 인도 띠 바깥
          const x = r.a.x + dx * s - dz * l;
          const z = r.a.z + dz * s + dx * l;
          if (!y.paved(x, z, 0.9) || y.near(x, z, CAM_BODY) || !y.free(x, z, 0.75)) continue;
          const ground = terrainHeight(x, z);
          if (Math.abs(terrainHeight(x0, z0) - ground) > 0.15) continue;
          const d = districtAt(x, z);
          const p = [x, ground + SIDEWALK_H, z] as const;
          const yaw = Math.atan2(dz * side, -dx * side) + rng.range(-0.4, 0.4); // 길을 본다
          const [large, robot] = FILL_SHARE[d] ?? [0.22, 0.5];
          const roll = rng.next();
          if (roll > robot) {
            const n = rng.int(2, 4); // 둘러서서 이야기하는 사람들
            const turn0 = rng.range(0, 6.28);
            for (let k = 0; k < n; k++) {
              const a = turn0 + (k / n) * 6.28;
              const px = x + Math.sin(a) * 0.5;
              const pz = z + Math.cos(a) * 0.5;
              if (!y.paved(px, pz, 0.2)) continue; // 판을 깔지 않는 구역과의 경계
              people.push({ p: [px, p[1], pz], yaw: a + Math.PI + rng.range(-0.4, 0.4) });
            }
            y.claim(x, z, 0.8);
            continue;
          }
          if (roll < large) {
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
                y.free(x, z, room) && !y.near(x, z, CAM_BIG) && y.paved(x, z, Math.min(room, 1.2))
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

interface BigRobots {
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
  const fill = yield* fillLots(L, rng, y);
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
