import { mixHex } from '../core/color';
import { MATERIAL, NEON } from '../core/palette';
import { createRng, type Rng } from '../core/random';
import { SIDEWALK } from '../city/constants';
import {
  riverFrame,
  riverWidthAt,
  surfaceHeight,
  waterSignedDistance,
  type BuildingSpec,
  type DistrictKind,
  type Layout,
} from '../city/layout';
import { pointSegmentDistance } from '../city/math';
import { parkWidthAt, waterClear } from '../city/river';
import { planRiverPark } from '../infra/riverPark';
import { RobotKind, RobotMode, YardKind, robotAccent, type Robot } from './robots';
import { roadGapIndex } from './roadIndex';
import type { V3 } from './sidewalks';

const SHELL: Record<YardKind, number> = {
  [YardKind.arm]: mixHex(MATERIAL.laneYellow, NEON.neonOrange.hex, 0.35),
  [YardKind.agv]: mixHex(MATERIAL.dongNumber, MATERIAL.laneWhite, 0.5),
  [YardKind.cargo]: mixHex(MATERIAL.archSteel, MATERIAL.dongNumber, 0.45),
  [YardKind.mower]: mixHex(MATERIAL.dongNumber, NEON.neonTeal.hex, 0.25),
  [YardKind.loader]: mixHex(MATERIAL.laneYellow, MATERIAL.dongNumber, 0.25),
  [YardKind.skimmer]: mixHex(MATERIAL.dongNumber, MATERIAL.laneWhite, 0.6),
  [YardKind.inspector]: mixHex(MATERIAL.archSteel, MATERIAL.dongNumber, 0.3),
  [YardKind.tank]: mixHex(MATERIAL.archSteel, MATERIAL.dongNumber, 0.6),
};

// 데이터센터 외벽 띠와 같은 청록이면 위에서 묻힌다
const accentOf = (kind: Robot['kind'], base: number): number =>
  kind === YardKind.inspector || kind === YardKind.agv ? NEON.neonAmber.hex : base;

interface YardRobots {
  yard: Robot[]; // 두 번째 메시(yardGeometry)
  street: Robot[]; // 인도 로봇 지오메트리로 그리는 것(둔치 배달 로봇)
}

interface Spot {
  x: number;
  z: number;
  nx: number; // 바깥 법선
  nz: number;
  tx: number; // 면을 따라
  tz: number;
}

interface Rect {
  x: number;
  z: number;
  w: number;
  d: number;
  rotY: number;
}

// 발자국 둘레를 off m 밖에서 step 간격으로 돈다. three rotation.y와 같은 회전
function aroundRect(r: Rect, off: number, step: number): Spot[] {
  const c = Math.cos(r.rotY);
  const s = Math.sin(r.rotY);
  const out: Spot[] = [];
  const world = (lx: number, lz: number): [number, number] => [
    r.x + c * lx + s * lz,
    r.z - s * lx + c * lz,
  ];
  for (const sz of [-1, 1]) {
    for (let lx = -r.w / 2 + step / 2; lx < r.w / 2; lx += step) {
      const [x, z] = world(lx, sz * (r.d / 2 + off));
      out.push({ x, z, nx: s * sz, nz: c * sz, tx: c, tz: -s });
    }
  }
  for (const sx of [-1, 1]) {
    for (let lz = -r.d / 2 + step / 2; lz < r.d / 2; lz += step) {
      const [x, z] = world(sx * (r.w / 2 + off), lz);
      out.push({ x, z, nx: c * sx, nz: -s * sx, tx: s, tz: c });
    }
  }
  return out;
}

const rectOf = (b: BuildingSpec): Rect | null => {
  const t = b.tiers[0];
  return t ? { x: t.x, z: t.z, w: t.w, d: t.d, rotY: b.rotY } : null;
};

function shuffle<T>(rng: Rng, list: T[]): T[] {
  for (let i = list.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    const t = list[i] as T;
    list[i] = list[j] as T;
    list[j] = t;
  }
  return list;
}

const MOWER_PARK_W = 30; // m, 산책로와 자전거길 사이가 이만큼은 벌어지는 둔치
const BRIDGE_CLEAR = 25; // m, 교각과 상판 그림자에서 떨어진다

// free는 소품, 건물, 차로를 피하는 검사(Obstacles.freeAt), claim은 자리를 막는다
export function* yardSteps(
  L: Layout,
  free: (x: number, z: number, r: number) => boolean,
  claim: (x: number, z: number, r: number) => void,
  seed = 0x7a2d,
): Generator<void, YardRobots> {
  const rng = createRng(seed);
  const gap = roadGapIndex(L, 12);
  const yard: Robot[] = [];
  const street: Robot[] = [];
  const add = (
    list: Robot[],
    kind: Robot['kind'],
    mode: RobotMode,
    district: DistrictKind,
    rest: Partial<Robot> & Pick<Robot, 'a'>,
  ): void => {
    list.push({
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
      shell: kind >= YardKind.arm ? SHELL[kind as YardKind] : MATERIAL.dongNumber,
      accent: accentOf(kind, robotAccent(district, rng.next())),
    });
  };
  const ground = (x: number, z: number): number => surfaceHeight(x, z);
  const flat = (x: number, z: number, r: number): boolean => {
    const y = ground(x, z);
    return [
      [r, 0],
      [-r, 0],
      [0, r],
      [0, -r],
    ].every(([dx = 0, dz = 0]) => Math.abs(ground(x + dx, z + dz) - y) < 0.2);
  };
  const ok = (x: number, z: number, r: number, d: DistrictKind): boolean =>
    gap(x, z) > (SIDEWALK[d] ?? 2) + r + 0.4 &&
    waterClear(x, z, r + 2) &&
    free(x, z, r) &&
    flat(x, z, r);
  const at = (x: number, z: number): V3 => [x, ground(x, z), z];
  const yawOut = (s: Spot, k: number): number => Math.atan2(s.nx * k, s.nz * k);

  // 면을 따라 len m 왕복 트랙. 돌아오는 차선은 바깥쪽
  const track = (s: Spot, len: number, shift: number, r: number, d: DistrictKind): boolean => {
    const pts: [number, number][] = [];
    for (let k = 0; k <= Math.ceil(len / 2); k++) {
      const u = Math.min(len, k * 2);
      for (const o of [0, shift]) pts.push([s.x + s.tx * u + s.nx * o, s.z + s.tz * u + s.nz * o]);
    }
    if (!pts.every(([x, z]) => ok(x, z, r, d))) return false;
    for (const [x, z] of pts) claim(x, z, r);
    return true;
  };
  const loop = (s: Spot, len: number, shift: number): Pick<Robot, 'a' | 'b' | 'side' | 'shift'> => {
    const bx = s.x + s.tx * len;
    const bz = s.z + s.tz * len;
    const side = -s.tz * s.nx + s.tx * s.nz >= 0 ? 1 : -1;
    return { a: at(s.x, s.z), b: at(bx, bz), side, shift };
  };

  let n = 0;
  for (const b of L.buildings) {
    if (++n % 48 === 0) yield;
    const d = b.district;
    if (d !== 'industrial' && d !== 'datacenter') continue;
    const rect = rectOf(b);
    if (!rect || b.tags.landmark) continue;
    if (d === 'industrial') {
      if (rng.chance(0.55)) {
        for (const s of shuffle(rng, aroundRect(rect, 3.2, 5))) {
          if (!ok(s.x, s.z, 1.9, d)) continue;
          claim(s.x, s.z, 2);
          add(yard, YardKind.arm, RobotMode.stay, d, { a: at(s.x, s.z), yaw: yawOut(s, -1) });
          break;
        }
      }
      if (rng.chance(0.45)) {
        for (const s of shuffle(rng, aroundRect(rect, 2.2, 6))) {
          if (!track(s, 10, 1.6, 0.9, d)) continue;
          add(yard, YardKind.cargo, RobotMode.track, d, {
            ...loop(s, 10, 1.6),
            speed: 0.7,
            phase: rng.next(),
          });
          break;
        }
      }
      continue;
    }
    if (rng.chance(0.55)) {
      for (const s of shuffle(rng, aroundRect(rect, 1.8, 6))) {
        if (!track(s, 14, 1.5, 0.8, d)) continue;
        const l = loop(s, 14, 1.5);
        const two = rng.chance(0.5) ? 2 : 1;
        const p0 = rng.next();
        for (let k = 0; k < two; k++)
          add(yard, YardKind.agv, RobotMode.track, d, { ...l, speed: 1.0, phase: p0 + k / two });
        break;
      }
    }
    const top = b.tiers[b.tiers.length - 1];
    if (top && b.h > 15 && rng.chance(0.6)) {
      const c = Math.cos(b.rotY);
      const s = Math.sin(b.rotY);
      const k = rng.chance(0.4) ? 2 : 1;
      for (let i = 0; i < k; i++) {
        const lx = (i === 0 ? -0.25 : 0.25) * top.w;
        const lz = rng.range(-0.25, 0.25) * top.d;
        const x = top.x + c * lx + s * lz;
        const z = top.z - s * lx + c * lz;
        add(yard, YardKind.inspector, RobotMode.stay, d, {
          a: [x, top.y1 + rng.range(3.5, 6), z],
          yaw: rng.range(0, 6.28),
        });
      }
    }
  }
  yield;

  const market = L.landmarks.find((m) => m.id === 'noryangjin-market');
  if (market) {
    const hall = market.buildingId === null ? null : L.buildings[market.buildingId];
    const rect = (hall && rectOf(hall)) ?? market;
    const d: DistrictKind = hall?.district ?? 'midtown';
    let k = 0;
    for (const s of shuffle(rng, aroundRect(rect, 2.4, 7))) {
      if (k >= 10) break;
      const len = 8;
      const pts = [0, len / 2, len].map((u) => [s.x + s.tx * u, s.z + s.tz * u] as const);
      if (!pts.every(([x, z]) => ok(x, z, 1.1, d))) continue;
      for (const [x, z] of pts) claim(x, z, 1.2);
      const [x1, z1] = pts[2] as readonly [number, number];
      add(yard, k % 2 === 0 ? YardKind.loader : YardKind.tank, RobotMode.cross, d, {
        a: at(s.x, s.z),
        b: at(x1, z1),
        speed: k % 2 === 0 ? 0.9 : 0.7,
      });
      k++;
    }
  }
  yield;

  const bridges = L.bridges;
  const nearBridge = (x: number, z: number): boolean =>
    bridges.some(
      (br) => pointSegmentDistance({ x, z }, br.landA, br.landB) < br.width / 2 + BRIDGE_CLEAR,
    );
  const park = planRiverPark(L);
  yield;
  const items = park.items;
  const clearOfItems = (x: number, z: number, r: number): boolean =>
    items.every((it) => Math.hypot(it.p[0] - x, it.p[2] - z) > it.size / 2 + r + 0.8);
  for (const path of park.paths) {
    if (path.kind !== 'walk') continue;
    yield;
    for (let i = 6; i + 4 < path.pts.length; i += 7) {
      const p = path.pts[i] as V3;
      const q = path.pts[i + 2] as V3;
      const len = Math.hypot(q[0] - p[0], q[2] - p[2]);
      if (len < 1e-3) continue;
      const tx = (q[0] - p[0]) / len;
      const tz = (q[2] - p[2]) / len;
      const f = riverFrame(p[0]);
      const toWater = (p[0] - f.p.x) * f.south.x + (p[2] - f.p.z) * f.south.z > 0 ? -1 : 1;
      const nx = f.south.x * toWater;
      const nz = f.south.z * toWater;
      if (nearBridge(p[0], p[2])) continue;
      const roll = rng.next();
      if (roll < 0.45 && parkWidthAt(p[0]) >= MOWER_PARK_W) {
        const o = path.width / 2 + 2.5; // 산책로와 자전거길 사이 잔디(물 반대쪽)
        const s: Spot = { x: p[0] - nx * o, z: p[2] - nz * o, nx: -nx, nz: -nz, tx, tz };
        const cells = [0, 6, 12].flatMap((u) =>
          [0, 1.2].map((w) => [s.x + tx * u + s.nx * w, s.z + tz * u + s.nz * w] as const),
        );
        if (!cells.every(([x, z]) => clearOfItems(x, z, 0.6))) continue;
        add(yard, YardKind.mower, RobotMode.track, 'riverside', {
          a: [s.x, p[1], s.z],
          b: [s.x + tx * 12, p[1], s.z + tz * 12],
          side: -tz * s.nx + tx * s.nz >= 0 ? 1 : -1,
          shift: 1.2,
          speed: 0.45,
          phase: rng.next(),
        });
      } else if (roll < 0.75) {
        const e = path.pts[Math.min(path.pts.length - 1, i + 4)] as V3;
        const el = Math.hypot(e[0] - p[0], e[2] - p[2]) || 1;
        const bow = ((q[2] - p[2]) * (e[0] - p[0]) - (q[0] - p[0]) * (e[2] - p[2])) / el; // 굽은 산책로를 따른다
        add(street, RobotKind.delivery, RobotMode.track, 'riverside', {
          a: [p[0] - nx * 0.2, p[1], p[2] - nz * 0.2],
          b: [e[0] - nx * 0.2, e[1], e[2] - nz * 0.2],
          side: -tz * nx + tx * nz >= 0 ? -1 : 1, // 돌아오는 차선은 제방 쪽
          shift: 0.6,
          bow,
          speed: 1.1,
          phase: rng.next(),
        });
      }
    }
  }
  yield;

  const x0 = L.river.centerline[0]?.x ?? 0;
  const x1 = L.river.centerline[L.river.centerline.length - 1]?.x ?? 0;
  for (let x = x0 + 80; x < x1 - 80; x += 130) {
    for (const side of [-1, 1]) {
      if (!rng.chance(0.6)) continue;
      const f = riverFrame(x);
      const k = side * (riverWidthAt(x) / 2 - rng.range(25, 60));
      const px = f.p.x + f.south.x * k;
      const pz = f.p.z + f.south.z * k;
      if (waterSignedDistance(px, pz) > -15 || nearBridge(px, pz)) continue;
      add(yard, YardKind.skimmer, RobotMode.stay, 'riverside', {
        a: [px, L.river.waterY + 0.02, pz],
        yaw: rng.range(0, 6.28),
      });
    }
  }
  return { yard, street };
}
