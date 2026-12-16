// 실제 상대 위치를 지도 특징에 맞춰 옮겨 놓는다(평면이 1:6으로 압축됨). buildings가 kind로 그리고, 모르는 kind는 fallback 원형으로 그린다
import { CHEONGWA_FLAT, CITYHALL_FLAT } from './mountains';
import { PLAZA } from './plaza';
import { islandObb } from './river';
import type { Archetype, LandmarkId, LandmarkKind, Vec2 } from './types';

export interface LandmarkDef {
  id: LandmarkId;
  name: string;
  kind: LandmarkKind;
  at: Vec2;
  w: number;
  d: number;
  h: number;
  rotY: number;
  fallback: Archetype | null; // null: 건물이 아님(수상 시설 등)
  zone?: string;
  corp?: string; // 기업 표기(고층 미디어는 영어로 바뀐다)
}

const NODEUL = islandObb('nodeul');

export const LANDMARK_DEFS: readonly LandmarkDef[] = [
  {
    id: 'yeouido-assembly',
    name: '국회의사당',
    kind: 'domeHall',
    at: { x: -1160, z: 200 }, // 섬 서쪽 끝(북쪽 강변 띠 때문에 좁다). 앞마당 포함 부지, 섬 축에 맞춰 돌린다
    w: 90,
    d: 70,
    h: 40,
    rotY: -0.5,
    fallback: 'officeSlab',
    zone: 'yeouido-west',
  },
  {
    id: 'yeouido-gold',
    name: '63빌딩',
    kind: 'steppedSlab',
    at: { x: -740, z: 540 }, // 섬 동쪽 끝 한강변. 실제 약 250 m, 63층
    w: 54,
    d: 32,
    h: 250,
    rotY: -0.5,
    fallback: 'setbackTower',
    zone: 'yeouido',
    corp: '한화',
  },
  {
    id: 'dongdaemun-plaza',
    name: 'DDP',
    kind: 'curvedHall',
    at: { x: 255, z: -712 },
    w: 120,
    d: 70,
    h: 28,
    rotY: 0,
    fallback: 'lowOffice',
  },
  {
    id: 'heunginjimun',
    name: '흥인지문',
    kind: 'cityGate',
    at: { x: 325, z: -665 },
    w: 26,
    d: 23, // 옹성이 들어갈 깊이
    h: 14,
    rotY: Math.PI / 2, // 옹성이 성 밖(동쪽)을 향함
    fallback: 'palaceHall',
  },
  {
    id: 'sungnyemun',
    name: '숭례문',
    kind: 'cityGate',
    at: { x: -400, z: -596 }, // 광화문광장 서쪽에서 꺾인 세종대로 북쪽 가, 서울역의 북동
    w: 26,
    d: 12,
    h: 14,
    rotY: -1.33, // 문 통로(로컬 z)를 세종대로 방향에 맞춘다
    fallback: 'palaceHall',
  },
  {
    id: 'seoul-station',
    name: '서울역',
    kind: 'stationHall',
    at: { x: -530, z: -520 }, // 숭례문의 남서, 한강대로가 시작하는 갈림길 서쪽
    w: 50,
    d: 24,
    h: 22,
    rotY: Math.PI / 2, // 정면(로컬 +z)이 동쪽 광장을 보고 긴 변이 남북
    fallback: 'lowOffice',
  },
  {
    id: 'gwanghwamun-plaza',
    name: '광화문광장',
    kind: 'plaza',
    at: { x: PLAZA.x, z: (PLAZA.z0 + PLAZA.z1) / 2 },
    w: PLAZA.w,
    d: PLAZA.z1 - PLAZA.z0,
    h: 20, // 칩 시점이 바닥 대신 동상 높이를 보게 한다
    rotY: 0,
    fallback: null,
  },
  {
    id: 'cheongwadae',
    name: '청와대',
    kind: 'residence',
    at: {
      x: (CHEONGWA_FLAT.x0 + CHEONGWA_FLAT.x1) / 2,
      z: (CHEONGWA_FLAT.z0 + CHEONGWA_FLAT.z1) / 2,
    },
    w: CHEONGWA_FLAT.x1 - CHEONGWA_FLAT.x0,
    d: CHEONGWA_FLAT.z1 - CHEONGWA_FLAT.z0,
    h: 22,
    rotY: 0,
    fallback: null,
  },
  {
    id: 'seoul-cityhall',
    name: '서울시청',
    kind: 'cityHall',
    at: { x: CITYHALL_FLAT.x, z: CITYHALL_FLAT.z },
    w: CITYHALL_FLAT.hw * 2,
    d: CITYHALL_FLAT.hd * 2,
    h: 30,
    rotY: CITYHALL_FLAT.rotY,
    fallback: null,
  },
  {
    id: 'jongno-tower',
    name: '종로타워',
    kind: 'ringTower',
    at: { x: -100, z: -650 },
    w: 34,
    d: 34,
    h: 133,
    rotY: 0,
    fallback: 'cylinderTower',
  },
  {
    id: 'yeongdong-hall',
    name: '코엑스',
    kind: 'convention',
    at: { x: 990, z: 545 },
    w: 140,
    d: 70,
    h: 30,
    rotY: 0,
    fallback: 'officeSlab',
  },
  {
    id: 'sangam-stadium',
    name: '서울월드컵경기장',
    kind: 'stadium',
    at: { x: -1350, z: -900 },
    w: 110,
    d: 90,
    h: 40,
    rotY: 0,
    fallback: 'lowOffice',
  },
  {
    id: 'jamsil-stadium',
    name: '잠실종합운동장',
    kind: 'stadium',
    at: { x: 1180, z: 430 },
    w: 110,
    d: 90,
    h: 40,
    rotY: 0,
    fallback: 'lowOffice',
  },
  {
    id: 'banpo-floating',
    name: '세빛섬',
    kind: 'floatingIslands',
    at: { x: 25, z: 440 },
    w: 80,
    d: 30,
    h: 18,
    rotY: 0,
    fallback: null,
  },
  {
    id: 'nodeul',
    name: '노들섬',
    kind: 'islandPark',
    at: { x: NODEUL.x, z: NODEUL.z }, // 한강대교와 한강철교가 지나는 강 가운데 섬(river.ts ISLANDS)
    w: NODEUL.hw * 2,
    d: NODEUL.hd * 2,
    h: 12,
    rotY: NODEUL.rotY,
    fallback: null,
  },
  {
    id: 'noryangjin-market',
    name: '노량진수산시장',
    kind: 'market',
    at: { x: -650, z: 610 }, // 한강대교 남단 서쪽, 노량진역 북쪽. 밤새 불이 켜진 넓은 지붕
    w: 96,
    d: 48,
    h: 15,
    rotY: 8 * (Math.PI / 180), // 동작 격자각
    fallback: 'marketHall',
    zone: 'dongjak',
  },
  {
    id: 'seokchon-lake',
    name: '석촌호수',
    kind: 'lake',
    at: { x: 1650, z: 630 }, // 롯데월드타워 남쪽, 잠실로(z 570) 건너. 가운데 x 1650으로 송파대로가 지나 서호·동호로 나뉜다
    w: 230,
    d: 90,
    h: 0,
    rotY: 0,
    fallback: null,
  },
];

const FIXED_SITE: ReadonlySet<LandmarkKind> = new Set([
  'floatingIslands',
  'plaza',
  'residence',
  'cityHall',
  'islandPark',
]); // 광장, 청와대, 시청 부지는 고정(generator/landmarks.ts), 섬은 강 위
export const LANDMARK_KEEPOUT = LANDMARK_DEFS.filter((d) => !FIXED_SITE.has(d.kind));
