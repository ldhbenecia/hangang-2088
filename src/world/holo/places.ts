import { project } from '../format';
import type { CloudData } from './cloud';
import { cranes, lotus, moonRabbits, sunMoonPeaks, tiger, whale } from './figures';

export interface HoloPlace {
  id: string;
  at: { x: number; z: number };
  lift: number; // m, 땅에서 원점까지
  turn: number; // rad, y축. 0이면 앞이 남쪽(+z)
  size: number; // 배율
  point: number; // m, 점 하나의 지름(배율을 곱한 뒤)
  build: () => CloudData;
  beam: number; // m, 바닥에 놓인 투사기 고리의 반지름. 0이면 없다
  path?: { length: number; speed: number }; // at을 가운데로 앞쪽으로 곧게 흘러간다. m, m/s
  watch?: boolean; // 보는 사람 쪽으로 천천히 돈다
}

const FADE = 180; // m, 길의 양 끝에서 옅어지는 구간

// 자리는 위경도로 적는다. 서울의 이야기를 그 이야기가 있는 곳에 세운다
export const HOLO_PLACES: readonly HoloPlace[] = [
  {
    id: 'tiger', // 광화문광장
    at: project(37.5727, 126.9769),
    lift: 1.5,
    turn: 0,
    size: 1,
    point: 0.34,
    build: tiger,
    beam: 19,
  },
  {
    id: 'peaks', // 경복궁 뒤, 어좌 뒤의 병풍처럼
    at: project(37.5813, 126.977),
    lift: 130,
    turn: 0,
    size: 1.9,
    point: 0.7,
    build: sunMoonPeaks,
    beam: 0,
  },
  {
    id: 'lotus', // 청계광장
    at: project(37.5692, 126.978),
    lift: 9,
    turn: 0,
    size: 1,
    point: 0.3,
    build: lotus,
    beam: 15,
  },
  {
    id: 'cranes', // 세운상가 축
    at: project(37.565, 126.99495),
    lift: 232,
    turn: Math.PI / 2,
    size: 1,
    point: 0.42,
    build: cranes,
    beam: 0,
    path: { length: 1100, speed: 11 },
  },
  {
    id: 'whale', // 용산 쪽에서 철길을 따라 서울역으로
    at: { x: -623, z: 1552 },
    lift: 262,
    turn: (87.5 * Math.PI) / 180,
    size: 1,
    point: 0.5,
    build: whale,
    beam: 0,
    path: { length: 1500, speed: 6 },
  },
  {
    id: 'moon', // 남산 위
    at: project(37.5522, 126.9858),
    lift: 470,
    turn: 0,
    size: 1.15,
    point: 0.75,
    build: moonRabbits,
    beam: 0,
    watch: true,
  },
];

// elapsed초일 때의 자리와 방향. fade는 길 끝에서 사라지는 정도
export function poseAt(
  p: HoloPlace,
  elapsed: number,
): { x: number; z: number; turn: number; fade: number } {
  if (!p.path) return { ...p.at, turn: p.turn, fade: 1 };
  const { length, speed } = p.path;
  const s = (elapsed * speed + length * 0.4) % length;
  const d = s - length / 2;
  const end = Math.min(s, length - s) / FADE;
  return {
    x: p.at.x + Math.cos(p.turn) * d,
    z: p.at.z - Math.sin(p.turn) * d,
    turn: p.turn,
    fade: Math.min(1, end),
  };
}
