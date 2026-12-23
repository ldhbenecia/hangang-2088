import { mixHex } from '../core/color';
import { MATERIAL, NEON } from '../core/palette';
import type { DistrictKind } from '../city/types';
import type { V3 } from './sidewalks';

export const RobotKind = {
  delivery: 0, // 바퀴 여섯 상자, 뚜껑 조명 띠
  cleaner: 1, // 연석을 따라 느리게
  patrol: 2, // 경광 표시등, 큰 교차로와 역 앞
  guide: 3, // 역 앞에 서서 천천히 돈다
  quad: 4, // 사족 보행
  biped: 5, // 이족 서비스
  dock: 6, // 바닥 충전 고리
  porter: 15, // 무한궤도 선반 짐꾼(7~14는 YardKind)
  ballbot: 16, // 공 하나로 서는 접객
  hover: 17, // 머리 위 저공 드론
  hexa: 18, // 여섯 다리 짐판
  strider: 19, // 바퀴 다리 화물
  recycler: 20, // 분리수거 통
} as const;
export type RobotKind = (typeof RobotKind)[keyof typeof RobotKind];
export const ROBOT_KINDS = 13;

// 구역 로봇: 따로 지오메트리(robotsDistrict.ts)로 두 번째 메시에 그린다. 번호는 RobotKind 뒤를 잇는다
export const YardKind = {
  arm: 7, // 공장 마당 산업 로봇 팔
  agv: 8, // 무인 운반차
  cargo: 9, // 화물 보행 로봇
  mower: 10, // 둔치 잔디 관리
  loader: 11, // 하역 로봇
  skimmer: 12, // 수상 청소 드론
  inspector: 13, // 옥상 냉각 설비 점검 드론
  tank: 14, // 수조 운반 카트
} as const;
export type YardKind = (typeof YardKind)[keyof typeof YardKind];

export const RobotMode = { track: 0, cross: 1, stay: 2 } as const;
export type RobotMode = (typeof RobotMode)[keyof typeof RobotMode];

export interface Robot {
  kind: RobotKind | YardKind;
  mode: RobotMode;
  a: V3; // track: 트랙 시작, cross: 출발 쪽, stay: 자리
  b: V3;
  speed: number; // m/s
  phase: number; // track: 0..1
  side: number;
  shift: number;
  yaw: number; // stay: 바라보는 방향(rotation.y)
  road: number; // cross: 건너는 도로 id
  s: number;
  seed: number; // 0..1
  shell: number;
  accent: number;
  size?: number; // 몸 배율, 없으면 1
}

export const ROBOT_LEN: Record<RobotKind, number> = {
  [RobotKind.delivery]: 1.0,
  [RobotKind.cleaner]: 1.35,
  [RobotKind.patrol]: 0.7,
  [RobotKind.guide]: 0.9,
  [RobotKind.quad]: 1.4,
  [RobotKind.biped]: 0.6,
  [RobotKind.dock]: 1.45,
  [RobotKind.porter]: 1.05,
  [RobotKind.ballbot]: 0.8,
  [RobotKind.hover]: 1.15,
  [RobotKind.hexa]: 1.2,
  [RobotKind.strider]: 0.85,
  [RobotKind.recycler]: 0.7,
}; // m, 진행 방향 길이

// 트랙 위 보행자 하나를 로봇으로 바꿀 확률(이족 5~10%가 사람 무리에 섞인다)
export interface RobotMix {
  biped: number;
  delivery: number;
  quad: number;
  cleaner: number; // 연석 쪽 트랙 하나를 청소 로봇 트랙으로 둘 확률
  patrol: number; // 간선 교차로 모서리에 순찰 로봇을 세울 확률
  per100: number; // 트랙 100 m마다 사람 수와 따로 더하는 로봇(밤에도 남는다)
  shop: number; // 가게 앞에 선 자리 하나를 서비스·배달 로봇으로 둘 확률
}

const NONE: RobotMix = {
  biped: 0,
  delivery: 0,
  quad: 0,
  cleaner: 0,
  patrol: 0,
  per100: 0,
  shop: 0,
};
const BUSY: RobotMix = {
  biped: 0.12,
  delivery: 0.12,
  quad: 0.05,
  cleaner: 0.35,
  patrol: 0.6,
  per100: 4,
  shop: 0.3,
};
const MID: RobotMix = {
  biped: 0.09,
  delivery: 0.09,
  quad: 0.04,
  cleaner: 0.3,
  patrol: 0.4,
  per100: 3,
  shop: 0.22,
};
const HOME: RobotMix = {
  biped: 0.04,
  delivery: 0.1,
  quad: 0.06,
  cleaner: 0.2,
  patrol: 0.15,
  per100: 1.5,
  shop: 0.15,
};
const WORK: RobotMix = {
  biped: 0.14,
  delivery: 0.1,
  quad: 0.08,
  cleaner: 0.4,
  patrol: 0.7,
  per100: 3,
  shop: 0.3,
};

const MIX: Partial<Record<DistrictKind, RobotMix>> = {
  core: MID,
  midtown: MID,
  megacore: BUSY,
  corridor: BUSY,
  nightlife: { ...BUSY, delivery: 0.16, per100: 5 },
  sangga: { ...MID, delivery: 0.13 },
  oldtown: { ...HOME, biped: 0.02 },
  brick: HOME,
  apartment: HOME,
  showroom: MID,
  campus: MID,
  industrial: { ...WORK, biped: 0.05, quad: 0.08 },
  datacenter: WORK,
  riverside: { ...HOME, quad: 0.02 },
  hillside: { ...NONE, delivery: 0.06, per100: 0.6 },
  palace: NONE, // 궁궐 둘레는 안내 로봇만
};

export function robotMix(d: DistrictKind): RobotMix {
  return MIX[d] ?? HOME;
}

// per100으로 더하는 로봇의 종류: mix 비율을 따르되 사람 몫이 없다
export function extraRobot(mix: RobotMix, roll: number): RobotKind {
  const sum = mix.biped + mix.quad + mix.delivery || 1;
  const x = roll * sum;
  if (x < mix.biped) return RobotKind.biped;
  if (x < mix.biped + mix.quad) return RobotKind.quad;
  return RobotKind.delivery;
}

const ACCENT: Partial<Record<DistrictKind, readonly number[]>> = {
  nightlife: [NEON.neonMagenta.hex, NEON.neonCyan.hex],
  megacore: [NEON.neonCyan.hex, NEON.neonWhite.hex],
  corridor: [NEON.neonCyan.hex, NEON.neonMagenta.hex],
  core: [NEON.neonTeal.hex, NEON.neonWhite.hex],
  midtown: [NEON.neonWhite.hex, NEON.neonCyan.hex],
  sangga: [NEON.neonAmber.hex, NEON.neonOrange.hex],
  oldtown: [NEON.neonAmber.hex, NEON.neonTeal.hex],
  industrial: [NEON.neonOrange.hex, NEON.neonAmber.hex],
  datacenter: [NEON.neonCyan.hex, NEON.neonTeal.hex],
  palace: [NEON.neonAmber.hex],
};

export function robotAccent(d: DistrictKind, roll: number): number {
  const list = ACCENT[d] ?? [NEON.neonTeal.hex, NEON.neonCyan.hex];
  return list[Math.min(list.length - 1, Math.floor(roll * list.length))] as number;
}

const LIGHT = MATERIAL.dongNumber;
export const ROBOT_SHELL: Record<RobotKind, number> = {
  [RobotKind.delivery]: mixHex(LIGHT, MATERIAL.laneWhite, 0.5),
  [RobotKind.cleaner]: mixHex(MATERIAL.laneYellow, LIGHT, 0.35),
  [RobotKind.patrol]: mixHex(MATERIAL.archSteel, LIGHT, 0.25),
  [RobotKind.guide]: LIGHT,
  [RobotKind.quad]: mixHex(MATERIAL.concrete, LIGHT, 0.3),
  [RobotKind.biped]: mixHex(LIGHT, MATERIAL.archSteel, 0.2),
  [RobotKind.dock]: MATERIAL.archSteel,
  [RobotKind.porter]: mixHex(MATERIAL.laneYellow, NEON.neonOrange.hex, 0.4),
  [RobotKind.ballbot]: mixHex(LIGHT, MATERIAL.laneWhite, 0.7),
  [RobotKind.hover]: mixHex(MATERIAL.archSteel, LIGHT, 0.5),
  [RobotKind.hexa]: mixHex(MATERIAL.concrete, NEON.neonTeal.hex, 0.25),
  [RobotKind.strider]: mixHex(LIGHT, MATERIAL.concrete, 0.4),
  [RobotKind.recycler]: mixHex(LIGHT, NEON.neonTeal.hex, 0.2),
};
// 비율(biped, quad, delivery)로 뽑은 자리를 같은 쓰임의 다른 종류로 나눈다. roll은 0..1
export function robotVariant(kind: RobotKind, roll: number): RobotKind {
  const pick = (list: readonly RobotKind[]): RobotKind =>
    list[Math.min(list.length - 1, Math.floor(roll * list.length))] as RobotKind;
  if (kind === RobotKind.delivery)
    return pick([
      kind,
      kind,
      kind,
      RobotKind.porter,
      RobotKind.strider,
      RobotKind.hover,
      RobotKind.recycler,
    ]);
  if (kind === RobotKind.quad) return pick([kind, RobotKind.hexa]);
  if (kind === RobotKind.biped) return pick([kind, kind, kind, RobotKind.ballbot]);
  return kind;
}
