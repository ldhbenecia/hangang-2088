import { mixHex } from '../core/color';
import { MATERIAL, NEON } from '../core/palette';
import { createRng, type Rng } from '../core/random';
import {
  buildingContaining,
  districtAt,
  terrainHeight,
  type Layout,
  type Road,
} from '../city/layout';
import { SIZE, type StreetProp } from '../buildings/streetProps';
import { planRiverPark } from '../infra/riverPark';
import type { DistrictKind } from '../city/types';
import { RobotMode, ShopKind, YardKind, robotAccent, type Robot } from './robots';
import type { V3 } from './sidewalks';

// 가게 안팎: 포장마차 조리 로봇, 무인 매장 픽업 로봇, 지하철 입구를 드나드는 사람, 로비 앞 하역 로봇

const SHELL: Partial<Record<Robot['kind'], number>> = {
  [ShopKind.chef]: mixHex(MATERIAL.dongNumber, MATERIAL.laneWhite, 0.5),
  [ShopKind.vendor]: mixHex(MATERIAL.dongNumber, NEON.neonTeal.hex, 0.12),
  [ShopKind.cart]: mixHex(MATERIAL.archSteel, MATERIAL.dongNumber, 0.45),
  [YardKind.loader]: mixHex(MATERIAL.laneYellow, MATERIAL.dongNumber, 0.25),
};

function shopRobot(
  rng: Rng,
  kind: ShopKind | typeof YardKind.loader,
  mode: RobotMode,
  d: DistrictKind,
  rest: Partial<Robot> & Pick<Robot, 'a'>,
): Robot {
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
    shell: SHELL[kind] ?? MATERIAL.dongNumber,
    accent: robotAccent(d, rng.next()),
  };
}

const SIDEWALK_H = 0.15; // m
const CHEF_X = 2.35; // m, 천막 옆. 카메라가 지면 2 m 위에 있어 천막 안쪽은 가려진다
const CHEF_Z = -0.3;
const LAMP_GAP = 1.6; // m
const STOOLS = [-0.6, 0.6] as const; // m, 의자(streetStalls.ts seats)
const STOOL_Z = -2.2;

export interface Seat {
  p: V3;
  yaw: number;
}

// 천막 옆에서 꼬치를 굽는 로봇과 탁자 앞 의자에 앉은 손님
export function stallLife(
  L: Pick<Layout, 'slots' | 'bridges' | 'landmarks'>,
  seed = 0xc4ef,
): { chefs: Robot[]; guests: Seat[] } {
  const rng = createRng(seed);
  const items = planRiverPark(L).items;
  const chefs: Robot[] = [];
  const guests: Seat[] = [];
  for (const s of L.slots) {
    if (s.kind !== 'pojangmacha') continue;
    const [c, n] = [Math.cos(s.rotY), Math.sin(s.rotY)];
    const at = (lx: number, lz: number, y: number): V3 => [
      s.x + c * lx + n * lz,
      s.y + y,
      s.z - n * lx + c * lz,
    ];
    const first = rng.chance(0.5) ? 1 : -1;
    const spot = [first, -first]
      .map((k) => at(k * CHEF_X, CHEF_Z, 0))
      .find((p) => items.every((i) => Math.hypot(i.p[0] - p[0], i.p[2] - p[2]) > LAMP_GAP));
    if (spot)
      chefs.push({
        ...shopRobot(rng, ShopKind.chef, RobotMode.stay, districtAt(s.x, s.z), {
          a: spot,
          yaw: s.rotY + Math.PI, // 손님 쪽을 본다
        }),
        accent: NEON.neonOrange.hex, // 숯불과 꼬치도 이 색이다
      });
    for (const lx of STOOLS)
      if (rng.chance(0.7))
        guests.push({ p: at(lx, STOOL_Z, 0), yaw: s.rotY + rng.range(-0.2, 0.2) });
  }
  return { chefs, guests };
}

export interface Ground {
  free(x: number, z: number, r: number): boolean;
  paved(x: number, z: number, r: number): boolean;
  claim(x: number, z: number, r: number): void;
  near(x: number, z: number, r: number): boolean; // 거리 높이 카메라가 r 안에 있다
}

export interface StairLoop {
  a: V3; // 계단 아래 끝
  b: V3; // 입구 밖
  side: number;
  shift: number;
  stairs: number; // m, a에서 이만큼이 내려가는 계단
}

export const STAIR_SHIFT = 0.75; // m, 내려가는 줄과 올라오는 줄 사이
const STAIR_X = [-1.0, 0.25] as const; // m, 계단 폭 2.8 m 안의 두 줄
const STAIR_TOP = -1.7; // m, 계단이 시작하는 로컬 z(streetFurniture.ts subway)
const STAIR_END = 1.6;

// 입구에서 나오고 들어가는 사람의 줄. 밖에서 도는 자리가 막혀 있으면 두지 않는다
export function stairLoops(p: StreetProp, g: Ground): StairLoop[] {
  const [c, n] = [Math.cos(p.yaw), Math.sin(p.yaw)];
  const at = (lx: number, lz: number): V3 => [p.x + c * lx + n * lz, p.y, p.z - n * lx + c * lz];
  const mouth = -SIZE.subway[1] / 2;
  const reach = [1.2, 0.9, 0.7].find((d) =>
    [-1, -0.5, 0, 0.5, 1].every((lx) => {
      const [x, , z] = at(lx, mouth - d - 0.05);
      return g.free(x, z, 0.4) && g.paved(x, z, 0.3) && !g.near(x, z, 3);
    }),
  );
  if (reach === undefined) return [];
  const level = [mouth - reach, STAIR_END].every((lz) =>
    [-1, 1].every((lx) => {
      const [x, , z] = at(lx, lz);
      return Math.abs(terrainHeight(x, z) + SIDEWALK_H - p.y) < 0.15;
    }),
  );
  if (!level) return []; // 비탈에 선 입구는 발이 뜨거나 묻힌다
  for (const lx of [-0.75, 0, 0.75]) {
    const [x, , z] = at(lx, mouth - reach - 0.15);
    g.claim(x, z, 0.75); // 도는 몸과 그 앞에 선 사람이 닿지 않는 거리
  }
  return STAIR_X.map((lx) => ({
    a: at(lx, STAIR_END),
    b: at(lx, mouth - reach),
    side: 1,
    shift: STAIR_SHIFT,
    stairs: STAIR_END - STAIR_TOP,
  }));
}

const VENDOR: Partial<Record<DistrictKind, number>> = {
  nightlife: 0.8,
  megacore: 0.7,
  corridor: 0.7,
  core: 0.5,
  midtown: 0.3,
  sangga: 0.15, // 길이 촘촘해 비율이 같으면 여기로 몰린다
  brick: 0.15,
  showroom: 0.5,
  campus: 0.4,
};
const VENDOR_R = 0.72; // m
const VENDOR_STEP = 60; // m
const VENDOR_DEPTH = 9; // m, 인도 띠 바깥 빈 보도까지 벽을 찾는 깊이

export interface Vendor {
  robot: Robot;
  buyers: Seat[];
}

// 가게 벽을 등지고 선 픽업 로봇과 물건을 받는 사람
export function* vendorSteps(
  L: Layout,
  roads: readonly Road[],
  walkOf: (d: DistrictKind) => number,
  g: Ground,
  seed = 0x5e11,
): Generator<void, Vendor[]> {
  const rng = createRng(seed);
  const out: Vendor[] = [];
  for (const r of roads) {
    yield;
    const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
    const d = districtAt((r.a.x + r.b.x) / 2, (r.a.z + r.b.z) / 2);
    const chance = VENDOR[d] ?? 0;
    if (chance === 0 || len < 24) continue;
    const dx = (r.b.x - r.a.x) / len;
    const dz = (r.b.z - r.a.z) / len;
    for (const side of [1, -1])
      for (let s0 = 9; s0 < len - 9; s0 += VENDOR_STEP) {
        if (!rng.chance(chance)) continue;
        const s = Math.min(s0 + rng.range(0, VENDOR_STEP - 6), len - 9);
        const at = (o: number, u = 0): [number, number] => {
          const l = side * (r.width / 2 + o);
          return [r.a.x + dx * (s + u) - dz * l, r.a.z + dz * (s + u) + dx * l];
        };
        const from = Math.max(walkOf(d) - 0.8, 1);
        for (let o = from; o < from + VENDOR_DEPTH; o += 0.4) {
          const [x, z] = at(o);
          if (!g.paved(x, z, 0.6)) break;
          const y = terrainHeight(x, z);
          const [wx, wz] = at(o + 1.25);
          if (buildingContaining(L, wx, y + 1.2, wz) === null) continue;
          if (!g.free(x, z, VENDOR_R) || g.near(x, z, 7)) break;
          g.claim(x, z, VENDOR_R + 0.05);
          const yaw = Math.atan2(dz * side, -dx * side); // 거리를 본다
          const robot = shopRobot(rng, ShopKind.vendor, RobotMode.stay, d, {
            a: [x, y + SIDEWALK_H, z],
            yaw,
          });
          const buyers: Vendor['buyers'] = [];
          for (const [u, k] of [
            [0.35, 1.1],
            [-0.45, 1.25],
          ] as const) {
            const [px, pz] = at(o - k, u);
            if (o - k < 0.6 || !rng.chance(0.6) || !g.free(px, pz, 0.25) || !g.paved(px, pz, 0.2))
              continue;
            g.claim(px, pz, 0.25);
            buyers.push({
              p: [px, terrainHeight(px, pz) + SIDEWALK_H, pz],
              yaw: yaw + Math.PI + rng.range(-0.2, 0.2),
            });
          }
          out.push({ robot, buyers });
          break;
        }
      }
  }
  return out;
}

const DOCK_CART = 4.8; // m, 로비 앞 안내 로봇에서 짐수레까지
const DOCK_FROM = 7.6; // m, 하역 로봇이 짐수레 앞에서 멈추는 자리(포크가 닿지 않는 거리)
const DOCK_TO = 12.4;

// 로비 옆 벽을 따라 짐수레와 로비 사이를 오가는 하역 로봇. at(u)는 로비 앞에서 길을 따라 u m
export function lobbyCargo(
  rng: Rng,
  d: DistrictKind,
  at: (u: number) => readonly [number, number],
  g: Ground,
): Robot[] {
  for (const k of rng.chance(0.5) ? [1, -1] : [-1, 1]) {
    const cells = [DOCK_CART - 0.6, DOCK_CART + 0.6, 7, 8.4, 9.8, 11.2, 12.6, 13.4].map((u) =>
      at(u * k),
    );
    const y = ([x, z]: readonly [number, number]): number => terrainHeight(x, z);
    const first = cells[0] as readonly [number, number];
    const ok = cells.every(
      (c) =>
        g.free(c[0], c[1], 0.85) &&
        g.paved(c[0], c[1], 0.7) &&
        !g.near(c[0], c[1], 7) &&
        Math.abs(y(c) - y(first)) < 0.12,
    );
    if (!ok) continue;
    for (const [x, z] of cells) g.claim(x, z, 0.9);
    const spot = (u: number): V3 => {
      const p = at(u * k);
      return [p[0], y(p) + SIDEWALK_H, p[1]];
    };
    const [a, b, cart] = [spot(DOCK_FROM), spot(DOCK_TO), spot(DOCK_CART)];
    return [
      shopRobot(rng, ShopKind.cart, RobotMode.stay, d, {
        a: cart,
        yaw: Math.atan2(b[0] - a[0], b[2] - a[2]),
      }),
      shopRobot(rng, YardKind.loader, RobotMode.cross, d, { a, b, speed: 0.8 }),
    ];
  }
  return [];
}
