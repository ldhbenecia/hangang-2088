import {
  riverFrame,
  riverWidthAt,
  surfaceHeight,
  waterSignedDistance,
  type Layout,
} from '../city/layout';
import { pointSegmentDistance } from '../city/math';
import { riverSites } from '../infra/riverworks';
import { swarmAnchor } from './droneSwarm';
import type { Loop, V3 } from './sidewalks';

export interface Frame {
  o: readonly [number, number, number];
  ax: readonly [number, number]; // 로컬 x의 수평 방향
  az: readonly [number, number]; // 로컬 z, ax × up = az
}

const VERTIPORT_X: readonly [number, number] = [120, 420]; // m, 반포와 동호 사이 강에서 고른다
const VERTIPORT_R = 13; // m, 떠 있는 승강장 반지름
export const VERTIPORT_Y = 1.2; // m, 수면 위 상판
const SWARM_CLEAR = 260; // m, 드론 군집 대형과 수평으로 이만큼 떨어진 곳에 내린다
export const HALL = [13.5, 23] as const; // m, 대합실의 로컬 z
export const DOCK = 26; // m, 연결 다리가 시작하는 로컬 z

// 한강 위 떠 있는 승강장 자리: 다리와 드론 군집에서 가장 먼 강 가운데
export function vertiport(L: Layout): [number, number, number] {
  const anchor = swarmAnchor(L);
  let best: [number, number, number] = [0, 0, 0];
  let score = -Infinity;
  for (let x = VERTIPORT_X[0]; x <= VERTIPORT_X[1]; x += 10) {
    const f = riverFrame(x);
    for (const k of [-0.15, 0, 0.15]) {
      const px = f.p.x + f.south.x * k * riverWidthAt(x);
      const pz = f.p.z + f.south.z * k * riverWidthAt(x);
      if (waterSignedDistance(px, pz) > -VERTIPORT_R - 25) continue;
      if (Math.hypot(px - anchor.x, pz - anchor.z) < SWARM_CLEAR) continue;
      let gap = Infinity;
      for (const b of L.bridges)
        gap = Math.min(gap, pointSegmentDistance({ x: px, z: pz }, b.landA, b.landB) - b.width / 2);
      if (gap > score) [score, best] = [gap, [px, L.river.waterY + VERTIPORT_Y, pz]];
    }
  }
  return best;
}

// 승강장의 방향과 연결 다리: 로컬 z가 가까운 둔치 쪽, x는 강을 따라간다
export interface Port {
  f: Frame;
  bank: number; // m, 다리가 둔치에 닿는 z
  pads: readonly (readonly [number, number, number])[]; // 착륙장 상판 가운데(월드): 가운데, 강 양옆
}

export const PADS = [
  [0, 0, VERTIPORT_R],
  [-23, 3, 9],
  [23, 3, 9],
] as const; // 로컬 x, z, 반지름

export function portPlan(L: Layout): Port {
  const [x, y, z] = vertiport(L);
  const water = y - VERTIPORT_Y;
  const sites = riverSites(L);
  const taken = (px: number, pz: number): boolean =>
    sites.some(({ edge, along }) => {
      const [dx, dz] = [px - edge[0], pz - edge[2]];
      return Math.hypot(dx, dz) < 40 && Math.abs(dx * along[0] + dz * along[2]) < 18;
    });
  let bank = Infinity;
  let az: readonly [number, number] = [0, 1];
  for (let k = 0; k < 72; k++) {
    const a = (k / 72) * Math.PI * 2;
    const [dx, dz] = [Math.sin(a), Math.cos(a)];
    for (let d = 30; d < bank; d += 1) {
      const [px, pz] = [x + dx * d, z + dz * d];
      if (surfaceHeight(px, pz) <= L.river.parkY - 0.05) continue;
      if (!taken(px, pz)) {
        bank = d;
        az = [dx, dz];
      }
      break;
    }
  }
  const ax = [az[1], -az[0]] as const;
  return {
    f: { o: [x, water, z], ax, az },
    bank: bank + 3,
    pads: PADS.map(([lx, lz]) => [x + ax[0] * lx + az[0] * lz, y, z + ax[1] * lx + az[1] * lz]),
  };
}

export interface PortLife {
  waiting: { p: V3; yaw: number }[]; // 지붕 밑과 옆 착륙장으로 가는 길에서 기다리는 사람
  walk: Loop; // 연결 다리를 오가는 줄
  guide: { p: V3; yaw: number }; // 문 옆 안내 로봇
  porters: { a: V3; b: V3 }[]; // 대합실과 옆 착륙장 사이로 짐을 나르는 로봇
}

const WAITING = [
  [-5.6, 12.2, 0.2],
  [-4.7, 12.5, -0.4],
  [-3.2, 11.9, 0],
  [3.4, 12.4, 0.3],
  [4.3, 12.1, -0.5],
  [5.9, 12.3, -0.1],
  [-13.2, 1.8, 1.4],
  [-12.6, 2.6, 1.1],
  [13.4, 4.4, -1.5],
  [-5.2, 24.3, 3.0],
  [4.8, 24.5, 3.4],
] as const; // 로컬 x, z와 강 쪽(-z)에서 돌아선 각

export function planPortLife(L: Layout): PortLife {
  const { f, bank } = portPlan(L);
  const y = f.o[1] + VERTIPORT_Y;
  const at = (x: number, z: number, h = y): V3 => [
    f.o[0] + f.ax[0] * x + f.az[0] * z,
    h,
    f.o[2] + f.ax[1] * x + f.az[1] * z,
  ];
  const out = Math.atan2(-f.az[0], -f.az[1]);
  const end = L.river.parkY + 0.06;
  const last = bank - 1.2;
  const rise = ((end - y) * (last - DOCK)) / (bank - DOCK);
  return {
    waiting: WAITING.map(([x, z, turn]) => ({ p: at(x, z), yaw: out + turn })),
    walk: {
      a: at(-0.6, DOCK),
      b: at(-0.6, last, y + rise),
      side: -f.az[1] * f.ax[0] + f.az[0] * f.ax[1] >= 0 ? 1 : -1,
      shift: 1.2,
    },
    guide: { p: at(2.7, 12.4), yaw: out },
    porters: [
      { a: at(-7.4, 12.6), b: at(-7.4, 24.4) },
      { a: at(7.4, 12.8), b: at(7.4, 23.4) },
    ],
  };
}
