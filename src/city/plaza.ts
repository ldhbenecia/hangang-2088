// 광화문광장: 궁 남쪽 담 앞 사직로를 건너 정문 축을 따라 남쪽으로 뻗는다.
// 남산 자락이 축 남쪽을 막아 세종대로는 광장 서쪽에 붙어 내려가다 낮은 땅을 따라 서울역으로 꺾는다(광장을 가로지르지 않는다)
import type { Obb } from './math';
import { PALACE_RECT, PLAZA_FLAT } from './mountains';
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
export function nearPlaza(x: number, z: number, margin = 70): boolean {
  const o = plazaSite();
  return Math.abs(x - o.x) <= o.hw + margin && Math.abs(z - o.z) <= o.hd + margin;
}

export function sejongPoints(station: Vec2): Vec2[] {
  return [{ x: SEJONG.x, z: SAJIK.z }, { x: SEJONG.x, z: SEJONG.turnZ }, station];
}

export function sajikPoints(): Vec2[] {
  return [
    { x: PALACE_RECT.x0 - 14, z: SAJIK.z },
    { x: JONGNO_X0, z: SAJIK.z },
  ];
}
