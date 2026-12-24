// 광화문광장: 궁 남쪽 담 앞 사직로를 건너 정문 축을 따라 남쪽으로 뻗는다.
// 남산 자락이 축 남쪽을 막아 세종대로는 광장 서쪽에 붙어 내려가다 낮은 땅을 따라 서울역으로 꺾는다(광장을 가로지르지 않는다)
import { toWorld, type Obb } from './math';
import { CHEONGWA_FLAT, CITYHALL_FLAT, PALACE_RECT, PLAZA_FLAT } from './mountains';
import { PALACE_AXIS_X } from './palace';
import type { Vec2 } from './types';

const WALL_Z = PALACE_RECT.z1;
const PITCH = 48; // m, 종로 격자 간격: 세종대로와 종로 시작점이 격자선 위에 온다
export const SAJIK = { z: WALL_Z + 14, width: 16 }; // 담 앞 보도 6 m
export const PLAZA = { x: PALACE_AXIS_X, z0: WALL_Z + 30, z1: PLAZA_FLAT.z1, w: 40 }; // 사직로 남쪽 보도와 횡단보도 8 m
export const SEJONG = { x: PALACE_AXIS_X - PITCH, width: 32, turnZ: -580 }; // 꺾는 자리는 종로 구역 남쪽 끝
export const JONGNO_X0 = PALACE_AXIS_X + PITCH;

const rect = (x0: number, x1: number, z0: number, z1: number): Obb => ({
  x: (x0 + x1) / 2,
  z: (z0 + z1) / 2,
  hw: (x1 - x0) / 2,
  hd: (z1 - z0) / 2,
  rotY: 0,
});

export function plazaSite(): Obb {
  return rect(PLAZA.x - PLAZA.w / 2, PLAZA.x + PLAZA.w / 2, PLAZA.z0, PLAZA.z1);
}

const WEST = { x0: SEJONG.x - PITCH + 5, x1: SEJONG.x - SEJONG.width / 2 - 3 }; // 세종대로 건너 서측(세종문화회관 쪽)
const EAST = { x0: PLAZA.x + PLAZA.w / 2 + 5, x1: JONGNO_X0 - 5 }; // 광장 동측(정부청사·대사관 쪽), 뒤로 격자 골목

export function cheongwadaeSite(): Obb {
  const c = CHEONGWA_FLAT;
  return rect(c.x0, c.x1, c.z0, c.z1);
}

export function cityHallSite(): Obb {
  const { x, z, hw, hd, rotY } = CITYHALL_FLAT;
  return { x, z, hw, hd, rotY };
}

// 광장을 향한 중층 매스 필지. 사직로, 종로 시작점, 꺾인 세종대로, 구역 남쪽 끝(z -580)을 피한다
export function plazaWallLots(): { obb: Obb; name: string }[] {
  return [
    { obb: rect(WEST.x0, WEST.x1, WALL_Z + 26, WALL_Z + 80), name: '정부서울청사' },
    { obb: rect(WEST.x0, WEST.x1, WALL_Z + 86, WALL_Z + 122), name: '세종문화회관' },
    { obb: rect(EAST.x0, EAST.x1, WALL_Z + 48, WALL_Z + 90), name: '대한민국역사박물관' },
    { obb: rect(EAST.x0, EAST.x1, WALL_Z + 96, WALL_Z + 134), name: '교보생명빌딩' },
  ];
}

// 세종대로, 광장, 가로벽 자리에 격자 골목이 들어오지 않게 하는 칸. 양옆 격자 골목(±96, +48)은 남긴다
export function plazaRoadKeepout(): Obb {
  return rect(WEST.x0 - 0.5, EAST.x1, WALL_Z - 2, PLAZA.z1);
}

// 광장에서 보이는 거리(m) 안의 건물에는 옥상 십자가를 두지 않는다
export function nearPlaza(x: number, z: number): boolean {
  const margin = 70;
  const o = plazaSite();
  return Math.abs(x - o.x) <= o.hw + margin && Math.abs(z - o.z) <= o.hd + margin;
}

const BEND_END = 60; // m, 서울역 갈림길 앞에서 멈춘다(용산 격자 간선을 자르지 않게)

function bendFrame(station: Vec2): { a: Vec2; ux: number; uz: number; len: number } {
  const a = { x: SEJONG.x, z: SEJONG.turnZ };
  const len = Math.hypot(station.x - a.x, station.z - a.z);
  return { a, ux: (station.x - a.x) / len, uz: (station.z - a.z) / len, len };
}

// 꺾인 세종대로 안쪽에 겹치는 격자 골목 토막을 지운다. 차도 가장자리 3 m 안쪽까지라 닿는 골목은 그대로 이어진다(도로 전용)
export function sejongBendKeepout(station: Vec2): Obb {
  const { a, ux, uz, len } = bendFrame(station);
  const l = len - BEND_END;
  return {
    x: a.x + (ux * l) / 2,
    z: a.z + (uz * l) / 2,
    hw: l / 2,
    hd: SEJONG.width / 2 - 3,
    rotY: Math.atan2(-uz, ux),
  };
}

// 꺾인 세종대로 옆(중심선에서 40 m 안)에 남은 25 m 미만 골목 토막. 어느 길에도 이어지지 않고 떠 보인다
export function bendStub(station: Vec2, p: Vec2, q: Vec2): boolean {
  if (Math.hypot(q.x - p.x, q.z - p.z) >= 25) return false;
  const { a, ux, uz, len } = bendFrame(station);
  return [p, q].every((e) => {
    const t = (e.x - a.x) * ux + (e.z - a.z) * uz;
    const n = Math.abs((e.x - a.x) * -uz + (e.z - a.z) * ux);
    return t > 0 && t < len - BEND_END && n < 40;
  });
}

const BEND_R = 30; // m, 꺾임 모서리를 둥글린 중심선 반지름. 더 키우면 세종문화회관 필지에 닿는다
const BEND_SEGS = 4; // 토막마다 8 m 이상이어야 roads.ts clipped에서 살아남는다

// 남북 토막과 서울역 쪽 토막을 원호로 잇는다. 꼭짓점에서 만나면 교차 면이 차선 없는 민짜 아스팔트와 쐐기 끝으로 남는다
export function sejongPoints(station: Vec2): Vec2[] {
  const { a: c, ux, uz } = bendFrame(station);
  const turn = Math.acos(Math.max(-1, Math.min(1, uz)));
  const t = BEND_R * Math.tan(turn / 2);
  const side = Math.sign(ux) || 1;
  const o = { x: c.x + side * BEND_R, z: c.z - t };
  const a0 = Math.atan2(-t - o.z + c.z, c.x - o.x);
  const pts: Vec2[] = [{ x: SEJONG.x, z: SAJIK.z }];
  for (let i = 0; i <= BEND_SEGS; i++) {
    const a = a0 - side * turn * (i / BEND_SEGS);
    pts.push({ x: o.x + Math.cos(a) * BEND_R, z: o.z + Math.sin(a) * BEND_R });
  }
  pts.push(station);
  return pts;
}

export function sajikPoints(): Vec2[] {
  return [
    { x: PALACE_RECT.x0 - 14, z: SAJIK.z },
    { x: JONGNO_X0, z: SAJIK.z },
  ];
}

// 숭례문 둘레 섬 광장: 문에서 세종대로 쪽(로컬 +x)으로 넓힌 돌 포장과 잔디. 격자 골목 토막과 필지가 들어오지 않는다
export function sungnyemunIsland(gate: { x: number; z: number; rotY: number }): Obb {
  const o = toWorld(12, 0, gate.rotY);
  return { x: gate.x + o.x, z: gate.z + o.z, hw: 24, hd: 22, rotY: gate.rotY };
}
