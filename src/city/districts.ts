// zoneAt 분류: 강변 띠가 먼저, 그다음 정의 순서에서 처음 포함하는 구역(다각형은 겹쳐도 된다). 강둑 띠는 강까지 거리로 판정해 polygon은 윤곽일 뿐이다
import { CALLS } from './calls';
import { CORE_HALF_X } from './constants';
import { DEG, clamp, pointInPolygon, pointSegmentDistance } from './math';
import {
  HALF_X,
  HALF_Z,
  ISLANDS,
  PALACE_RECT,
  RIVER,
  isNorthOfRiver,
  riverFrame,
  riverOffset,
  riverBeyondBounds,
  riverSignedDistance,
  riverWidthAt,
  riverZ,
} from './river';
import type { DistrictKind, DistrictZone, RoadKind, Vec2, ZoneHeights } from './types';

export function riversideHalfAt(x: number): number {
  return riverWidthAt(x) / 2 + RIVER.bandWidth;
}

export function bandEdgeZ(x: number, side: -1 | 1): number {
  const inBand = (z: number): boolean => riverSignedDistance(x, z) < RIVER.bandWidth;
  let lo = riverZ(x);
  let hi = lo;
  while (inBand(hi) && Math.abs(hi - lo) < 3000) hi += side * 10;
  lo = hi - side * 10;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (inBand(mid)) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

type Side = 'north' | 'south';

interface BankStrip {
  x0: number;
  x1: number;
  o0: number;
  o1: number;
  avenueClear?: number;
}

interface ZoneDef {
  id: string;
  kind: DistrictKind;
  name: string;
  nameEn: string;
  side: Side;
  polygon: Vec2[];
  gridBounds?: Vec2[];
  bank?: BankStrip;
  gridAngle: number;
  origin: Vec2;
  pitch: [number, number];
  roadWidth: number;
  roadKind: RoadKind;
  heights: ZoneHeights;
  coverage: number;
  litScale: number;
}

const rect = (x0: number, x1: number, z0: number, z1: number): Vec2[] => [
  { x: x0, z: z0 },
  { x: x1, z: z0 },
  { x: x1, z: z1 },
  { x: x0, z: z1 },
];

function circle(cx: number, cz: number, r: number): Vec2[] {
  const n = 32;
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    return { x: cx + Math.cos(a) * r, z: cz + Math.sin(a) * r };
  });
}

function bankStrip(x0: number, x1: number, side: Side, o0: number, o1: number): Vec2[] {
  const s = side === 'north' ? -1 : 1;
  const n = Math.max(2, Math.ceil((x1 - x0) / 25) + 1);
  const inner: Vec2[] = [];
  const outer: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const x = x0 + ((x1 - x0) * i) / (n - 1);
    const bank = riverWidthAt(x) / 2;
    inner.push(riverOffset(x, s * (bank + o0)));
    outer.push(riverOffset(x, s * (bank + o1)));
  }
  return [...inner, ...outer.reverse()];
}

function sideBand(a: Vec2, b: Vec2, o0: number, o1: number, extA = 0, extB = extA): Vec2[] {
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  const ux = (b.x - a.x) / len;
  const uz = (b.z - a.z) / len;
  const p = (q: Vec2, s: number, o: number): Vec2 => ({
    x: q.x + ux * s - uz * o,
    z: q.z + uz * s + ux * o,
  });
  return [p(a, -extA, o0), p(b, extB, o0), p(b, extB, o1), p(a, -extA, o1)];
}

function corridor(a: Vec2, b: Vec2, half: number, ext: number): Vec2[] {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const len = Math.hypot(dx, dz);
  const ux = dx / len;
  const uz = dz / len;
  const nx = -uz * half;
  const nz = ux * half;
  const a2 = { x: a.x - ux * ext, z: a.z - uz * ext };
  const b2 = { x: b.x + ux * ext, z: b.z + uz * ext };
  return [
    { x: a2.x + nx, z: a2.z + nz },
    { x: b2.x + nx, z: b2.z + nz },
    { x: b2.x - nx, z: b2.z - nz },
    { x: a2.x - nx, z: a2.z - nz },
  ];
}

function riverAngle(x: number): number {
  const { along } = riverFrame(x);
  return Math.atan2(-along.z, along.x);
}

function angleOf(a: Vec2, b: Vec2): number {
  return Math.atan2(-(b.z - a.z), b.x - a.x);
}

export const TEHERAN: readonly [Vec2, Vec2] = [
  { x: 559, z: 592 },
  { x: 1073, z: 389 },
];
const TEHERAN_MID: Vec2 = {
  x: (TEHERAN[0].x + TEHERAN[1].x) / 2,
  z: (TEHERAN[0].z + TEHERAN[1].z) / 2,
};

const H = (min: number, max: number, tallShare = 0, tallMax = max): ZoneHeights => ({
  min,
  max,
  tallShare,
  tallMax,
});

const yeouido = ISLANDS.find((i) => i.id === 'yeouido');
if (!yeouido) throw new Error('yeouido island missing');
// 실제처럼 서쪽 끝 국회, 가운데 남북 여의도공원 띠, 동쪽 절반 금융가와 동쪽 끝(한강변) 63빌딩
const YEOUIDO_PARK = [-1050, -975] as const; // x
export const YEOUIDO_PEAK: Vec2 = { x: -880, z: 400 }; // 파크원 자리: 공원 동쪽 여의대로 쪽
// 섬 다각형은 북쪽 기슭(x 증가) 다음 남쪽 기슭(x 감소) 순서라 x로 잘라도 이어진다
function islandSlice(x0: number, x1: number): Vec2[] {
  const pts = (yeouido as NonNullable<typeof yeouido>).polygon;
  const half = pts.length / 2;
  const keep = (p: Vec2): boolean => p.x >= x0 && p.x <= x1;
  return [...pts.slice(0, half).filter(keep), ...pts.slice(half).filter(keep)];
}

// 채움 구역은 분류에서 남는 자리를 받는 마지막 구역이라 다각형은 윤곽일 뿐이다: 강 중심선에서 잘라 제 쪽만 덮는다
function fillHalf(side: Side): Vec2[] {
  const edge = side === 'north' ? -HALF_Z : HALF_Z;
  const river: Vec2[] = [];
  for (let x = -CORE_HALF_X; x <= CORE_HALF_X + 1e-6; x += 50) river.push({ x, z: riverZ(x) });
  return [{ x: -CORE_HALF_X, z: edge }, { x: CORE_HALF_X, z: edge }, ...river.reverse()];
}

const DEFS: ZoneDef[] = [
  {
    id: 'namsan',
    kind: 'park',
    name: '남산',
    nameEn: 'NAMSAN',
    side: 'north',
    polygon: circle(-176, -389, 170),
    gridAngle: 0,
    origin: { x: -176, z: -389 },
    pitch: [0, 0],
    roadWidth: 0,
    roadKind: 'alley',
    heights: H(0, 0),
    coverage: 0,
    litScale: 0,
  },
  {
    id: 'palace',
    kind: 'palace',
    name: '경복궁',
    nameEn: 'GYEONGBOKGUNG',
    side: 'north',
    polygon: rect(PALACE_RECT.x0, PALACE_RECT.x1, PALACE_RECT.z0, PALACE_RECT.z1),
    gridAngle: 0,
    origin: { x: (PALACE_RECT.x0 + PALACE_RECT.x1) / 2, z: PALACE_RECT.z0 },
    pitch: [210, 200],
    roadWidth: 8,
    roadKind: 'street',
    heights: H(6, 18),
    coverage: 0.12,
    litScale: 0,
  },
  {
    id: 'bugak',
    kind: 'park',
    name: '북악·인왕',
    nameEn: 'BUGAK',
    side: 'north',
    polygon: rect(-760, 200, -1300, -1050),
    gridAngle: 0,
    origin: { x: -200, z: -1180 },
    pitch: [0, 0],
    roadWidth: 0,
    roadKind: 'alley',
    heights: H(0, 0),
    coverage: 0,
    litScale: 0,
  },
  {
    id: 'dongdaemun',
    kind: 'oldtown',
    name: '동대문',
    nameEn: 'DONGDAEMUN',
    side: 'north',
    polygon: rect(180, 440, -890, -580), // 흥인지문과 DDP. 종로 격자를 그대로 이어 쓴다
    gridAngle: 0,
    origin: { x: -190, z: -820 },
    pitch: [48, 48],
    roadWidth: 6,
    roadKind: 'street',
    heights: H(8, 30, 0.05, 70),
    coverage: 0.55,
    litScale: 0.5,
  },
  {
    id: 'jongno',
    kind: 'oldtown',
    name: '종로·광화문',
    nameEn: 'JONGNO',
    side: 'north',
    polygon: rect(-520, 320, -890, -580),
    gridAngle: 0,
    origin: { x: -190, z: -820 },
    pitch: [48, 48],
    roadWidth: 6,
    roadKind: 'street',
    heights: H(8, 30, 0.05, 70),
    coverage: 0.55,
    litScale: 0.5,
  },
  {
    id: 'apt-ichon',
    kind: 'apartment',
    name: '이촌',
    nameEn: 'ICHON',
    side: 'north',
    polygon: bankStrip(-110, 140, 'north', 0, 230), // 용산 타워 군이 x -110까지 쓴다
    bank: { x0: -110, x1: 140, o0: 0, o1: 230 },
    gridAngle: riverAngle(-265),
    origin: riverOffset(-265, -(riverWidthAt(-265) / 2 + 60)),
    pitch: [130, 120],
    roadWidth: 10,
    roadKind: 'street',
    heights: H(70, 100),
    coverage: 0.25,
    litScale: 1,
  },
  {
    id: 'itaewon',
    kind: 'hillside',
    name: '이태원·해방촌',
    nameEn: 'ITAEWON',
    side: 'north',
    polygon: rect(-110, 300, -400, 260),
    gridAngle: 4 * DEG,
    origin: { x: 0, z: -200 },
    pitch: [48, 48],
    roadWidth: 3,
    roadKind: 'alley',
    heights: H(6, 16),
    coverage: 0.65,
    litScale: 0.8,
  },
  {
    id: 'mapo',
    kind: 'midtown',
    name: '마포·공덕',
    nameEn: 'MAPO',
    side: 'north',
    // 용산보다 먼저 분류: 북쪽 공덕과 x -760 서쪽 마포 강변. 그 동쪽 강변은 용산 타워 군 몫
    polygon: [
      { x: -900, z: -900 },
      { x: -560, z: -900 },
      { x: -560, z: -500 },
      { x: -760, z: -500 },
      { x: -760, z: 260 },
      { x: -900, z: 260 },
    ],
    gridAngle: -15 * DEG,
    origin: { x: -573, z: -259 },
    pitch: [90, 90],
    roadWidth: 16,
    roadKind: 'street',
    heights: H(30, 140, 0.15, 210),
    coverage: 0.4,
    litScale: 1,
  },
  {
    id: 'yongsan',
    kind: 'megacore',
    name: '용산 국제업무지구',
    nameEn: 'YONGSAN',
    side: 'north',
    polygon: rect(-760, -110, -560, 260),
    gridAngle: -20 * DEG,
    origin: { x: -380, z: -80 },
    pitch: [240, 240],
    roadWidth: 24,
    roadKind: 'arterial',
    heights: H(80, 260, 0.1, 600),
    coverage: 0.3,
    litScale: 0.9,
  },
  {
    id: 'hongdae',
    kind: 'nightlife',
    name: '홍대·마포',
    nameEn: 'HONGDAE',
    side: 'north',
    polygon: rect(-1400, -840, -820, 260),
    gridAngle: 12 * DEG,
    origin: { x: -990, z: -480 },
    pitch: [56, 56],
    roadWidth: 10,
    roadKind: 'street',
    heights: H(9, 30, 0.1, 60),
    coverage: 0.7,
    litScale: 0.7,
  },

  {
    id: 'seongsu',
    kind: 'brick',
    name: '성수',
    nameEn: 'SEONGSU',
    side: 'north',
    polygon: rect(760, 1300, -760, 260),
    gridAngle: 8 * DEG,
    origin: { x: 980, z: -420 },
    pitch: [70, 70],
    roadWidth: 16,
    roadKind: 'street',
    heights: H(8, 24, 0.1, 90),
    coverage: 0.6,
    litScale: 0.6,
  },
  {
    id: 'apt-gwangjin',
    kind: 'apartment',
    name: '광진',
    nameEn: 'GWANGJIN',
    side: 'north',
    polygon: bankStrip(1300, 2000, 'north', 0, 300),
    bank: { x0: 1300, x1: 2000, o0: 0, o1: 300 },
    gridAngle: riverAngle(1650),
    origin: riverOffset(1650, -(riverWidthAt(1650) / 2 + 60)),
    pitch: [130, 120],
    roadWidth: 10,
    roadKind: 'street',
    heights: H(40, 90),
    coverage: 0.25,
    litScale: 1,
  },
  {
    id: 'wangsimni',
    kind: 'sangga',
    name: '왕십리·옥수',
    nameEn: 'WANGSIMNI',
    side: 'north',
    polygon: rect(290, 760, -1000, 260),
    gridAngle: 5 * DEG,
    origin: { x: 450, z: -500 },
    pitch: [72, 72],
    roadWidth: 12,
    roadKind: 'street',
    heights: H(12, 40, 0.1, 70),
    coverage: 0.5,
    litScale: 1,
  },
  {
    id: 'seodaemun',
    kind: 'sangga',
    name: '서대문·신촌',
    nameEn: 'SEODAEMUN',
    side: 'north',
    polygon: rect(-1300, -640, -HALF_Z, -880),
    gridAngle: -8 * DEG,
    origin: { x: -970, z: -1000 },
    pitch: [64, 64],
    roadWidth: 12,
    roadKind: 'street',
    heights: H(12, 36, 0.1, 60),
    coverage: 0.5,
    litScale: 1,
  },
  {
    id: 'seongbuk',
    kind: 'sangga',
    name: '성북',
    nameEn: 'SEONGBUK',
    side: 'north',
    polygon: rect(50, 650, -HALF_Z, -980),
    gridAngle: -12 * DEG,
    origin: { x: 350, z: -1100 },
    pitch: [58, 58],
    roadWidth: 10,
    roadKind: 'street',
    heights: H(9, 24, 0.05, 40),
    coverage: 0.45,
    litScale: 0.9,
  },
  {
    id: 'dongdaemun-gu',
    kind: 'sangga',
    name: '동대문·청량리',
    nameEn: 'DONGDAEMUN',
    side: 'north',
    polygon: rect(650, 1300, -HALF_Z, -980),
    gridAngle: -4 * DEG,
    origin: { x: 950, z: -1100 },
    pitch: [72, 72],
    roadWidth: 12,
    roadKind: 'street',
    heights: H(12, 40, 0.15, 130),
    coverage: 0.5,
    litScale: 1,
  },
  {
    id: 'sangam',
    kind: 'sangga',
    name: '상암',
    nameEn: 'SANGAM',
    side: 'north',
    polygon: rect(-1640, -1140, -1140, -660), // 서울월드컵경기장 둘레. 강북권 격자를 그대로 쓴다
    gridAngle: -6 * DEG,
    origin: { x: 0, z: -900 },
    pitch: [72, 72],
    roadWidth: 12,
    roadKind: 'street',
    heights: H(12, 40, 0.1, 60),
    coverage: 0.5,
    litScale: 1,
  },
  {
    id: 'fill-north',
    kind: 'sangga',
    name: '강북권',
    nameEn: 'GANGBUK',
    side: 'north',
    polygon: fillHalf('north'),
    gridBounds: rect(-CORE_HALF_X, CORE_HALF_X, -HALF_Z, HALF_Z),
    gridAngle: -6 * DEG,
    origin: { x: 0, z: -900 },
    pitch: [72, 72],
    roadWidth: 12,
    roadKind: 'street',
    heights: H(12, 40, 0.1, 60),
    coverage: 0.5,
    litScale: 1,
  },
  {
    id: 'yeouido-west',
    kind: 'campus',
    name: '여의도 국회',
    nameEn: 'NATIONAL ASSEMBLY',
    side: 'south',
    polygon: islandSlice(-Infinity, YEOUIDO_PARK[0]),
    gridAngle: riverAngle(-1150),
    origin: { x: -1150, z: 165 },
    pitch: [110, 110],
    roadWidth: 14,
    roadKind: 'street',
    heights: H(10, 24, 0, 30),
    coverage: 0.25,
    litScale: 0.6,
  },
  {
    id: 'yeouido-park',
    kind: 'park',
    name: '여의도공원',
    nameEn: 'YEOUIDO PARK',
    side: 'south',
    polygon: islandSlice(YEOUIDO_PARK[0], YEOUIDO_PARK[1]),
    gridAngle: 0,
    origin: { x: (YEOUIDO_PARK[0] + YEOUIDO_PARK[1]) / 2, z: 300 },
    pitch: [0, 0],
    roadWidth: 0,
    roadKind: 'alley',
    heights: H(0, 0),
    coverage: 0,
    litScale: 0,
  },
  {
    id: 'yeouido',
    kind: 'megacore',
    name: '여의도',
    nameEn: 'YEOUIDO',
    side: 'south',
    polygon: islandSlice(YEOUIDO_PARK[1], Infinity),
    gridAngle: riverAngle(-760),
    origin: YEOUIDO_PEAK,
    pitch: [420, 420],
    roadWidth: 24,
    roadKind: 'arterial',
    heights: H(120, 250, 0.1, 430),
    coverage: 0.35,
    litScale: 0.9,
  },
  {
    id: 'apt-banpo',
    kind: 'apartment',
    name: '반포',
    nameEn: 'BANPO',
    side: 'south',
    polygon: bankStrip(-320, 440, 'south', 0, 300),
    bank: { x0: -320, x1: 440, o0: 0, o1: 300 },
    gridAngle: riverAngle(90),
    origin: riverOffset(90, riverWidthAt(90) / 2 + 60),
    pitch: [130, 120],
    roadWidth: 10,
    roadKind: 'street',
    heights: H(70, 100, 0.1, 120),
    coverage: 0.25,
    litScale: 1,
  },
  {
    id: 'apt-apgu',
    kind: 'apartment',
    name: '압구정',
    nameEn: 'APGUJEONG',
    side: 'south',
    polygon: bankStrip(440, 1000, 'south', 0, 260),
    bank: { x0: 440, x1: 1000, o0: 0, o1: 260, avenueClear: 80 },
    gridAngle: riverAngle(660),
    origin: riverOffset(660, riverWidthAt(660) / 2 + 60),
    pitch: [130, 120],
    roadWidth: 10,
    roadKind: 'street',
    heights: H(40, 70),
    coverage: 0.25,
    litScale: 1,
  },
  {
    id: 'apt-jamsil',
    kind: 'apartment',
    name: '잠실 강변',
    nameEn: 'JAMSIL RIVERSIDE',
    side: 'south',
    polygon: bankStrip(1120, 1480, 'south', 0, 260),
    bank: { x0: 1120, x1: 1480, o0: 0, o1: 260 },
    gridAngle: riverAngle(1300),
    origin: riverOffset(1300, riverWidthAt(1300) / 2 + 60),
    pitch: [130, 120],
    roadWidth: 10,
    roadKind: 'street',
    heights: H(70, 100),
    coverage: 0.25,
    litScale: 1,
  },

  {
    id: 'cheongdam',
    kind: 'showroom',
    name: '압구정·청담',
    nameEn: 'CHEONGDAM',
    side: 'south',
    polygon: sideBand(TEHERAN_MID, TEHERAN[1], 160, 380, 60, 0),
    gridAngle: angleOf(TEHERAN[0], TEHERAN[1]),
    origin: sideBand(TEHERAN_MID, TEHERAN[1], 160, 160)[0] as Vec2,
    pitch: [70, 70],
    roadWidth: 20,
    roadKind: 'street',
    heights: H(6, 18, 0.5, 70),
    coverage: 0.4,
    litScale: 1,
  },
  {
    id: 'gangnam',
    kind: 'corridor',
    name: '강남·테헤란로',
    nameEn: 'TEHERAN-RO',
    side: 'south',
    polygon: corridor(TEHERAN[0], TEHERAN[1], 160, 40),
    gridAngle: angleOf(TEHERAN[0], TEHERAN[1]),
    origin: TEHERAN[0],
    pitch: [90, 90],
    roadWidth: 14,
    roadKind: 'street',
    heights: H(30, 80, 0.4, 245), // MEGA_MIN_H(250) 미만: 메가타워는 메가코어 몫
    coverage: 0.45,
    litScale: 1,
  },

  {
    id: 'jamsil',
    kind: 'megacore',
    name: '잠실',
    nameEn: 'JAMSIL',
    side: 'south',
    polygon: rect(1400, 2000, -400, 760),
    gridAngle: 0,
    origin: { x: 1650, z: 330 },
    pitch: [240, 240],
    roadWidth: 24,
    roadKind: 'arterial',
    heights: H(80, 160, 0, 500),
    coverage: 0.25,
    litScale: 0.9,
  },
  {
    id: 'gwanaksan',
    kind: 'park',
    name: '관악산',
    nameEn: 'GWANAKSAN',
    side: 'south',
    polygon: rect(-1000, -200, 1180, HALF_Z),
    gridAngle: 0,
    origin: { x: -480, z: 1300 },
    pitch: [0, 0],
    roadWidth: 0,
    roadKind: 'alley',
    heights: H(0, 0),
    coverage: 0,
    litScale: 0,
  },
  {
    id: 'hyeonchungwon',
    kind: 'park',
    name: '국립서울현충원',
    nameEn: 'NATIONAL CEMETERY',
    side: 'south',
    polygon: rect(-430, -250, 620, 860), // 동작 동쪽 끝 너른 녹지(실제는 동작대교 남단). 서쪽 변은 동작 격자 끝에 맞춘다
    gridAngle: 0,
    origin: { x: -335, z: 740 },
    pitch: [0, 0],
    roadWidth: 0,
    roadKind: 'alley',
    heights: H(0, 0),
    coverage: 0,
    litScale: 0,
  },
  {
    id: 'dongjak',
    kind: 'sangga',
    name: '동작·노량진',
    nameEn: 'DONGJAK',
    side: 'south',
    polygon: rect(-900, -250, 560, 880),
    gridAngle: 8 * DEG,
    origin: { x: -560, z: 700 },
    pitch: [64, 64],
    roadWidth: 12,
    roadKind: 'street',
    heights: H(12, 40, 0.35, 70), // tallShare: 고시원 빌딩
    coverage: 0.5,
    litScale: 1.4, // 고시촌과 수산시장은 밤새 불이 켜져 있다
  },
  {
    id: 'gwanak-campus',
    kind: 'campus',
    name: '관악 캠퍼스',
    nameEn: 'GWANAK CAMPUS',
    side: 'south',
    polygon: rect(-700, -380, 880, 1070),
    gridAngle: 6 * DEG,
    origin: { x: -540, z: 975 },
    pitch: [80, 80],
    roadWidth: 10,
    roadKind: 'street',
    heights: H(12, 28, 0.15, 40),
    coverage: 0.3,
    litScale: 0.7,
  },
  {
    id: 'gwanak',
    kind: 'hillside',
    name: '관악·신림',
    nameEn: 'GWANAK',
    side: 'south',
    polygon: rect(-1000, -250, 880, HALF_Z),
    gridAngle: 6 * DEG,
    origin: { x: -850, z: 1000 },
    pitch: [56, 56],
    roadWidth: 4,
    roadKind: 'alley',
    heights: H(8, 16, 0.35, 16), // tallShare: 산비탈에 쌓아 올린 5층 캡슐 주거 더미
    coverage: 0.6,
    litScale: 1.3, // 좁은 골목에 촘촘한 불빛
  },
  {
    id: 'guro',
    kind: 'datacenter', // 2088년: 사람이 떠난 디지털단지를 서버가 채웠다
    name: '구로·가산',
    nameEn: 'GURO',
    side: 'south',
    polygon: rect(-CORE_HALF_X, -1000, 760, HALF_Z),
    gridAngle: -4 * DEG,
    origin: { x: -1500, z: 1000 },
    pitch: [72, 72],
    roadWidth: 16,
    roadKind: 'street',
    heights: H(18, 42, 0, 42),
    coverage: 0.5,
    litScale: 0.2, // 사람 사는 불빛은 거의 없다. 빛은 벽의 상태등 띠
  },
  {
    id: 'yangcheon',
    kind: 'apartment',
    name: '양천·목동',
    nameEn: 'YANGCHEON',
    side: 'south',
    polygon: rect(-CORE_HALF_X, -1750, 100, 760),
    gridAngle: -4 * DEG,
    origin: { x: -1880, z: 400 },
    pitch: [90, 90],
    roadWidth: 14,
    roadKind: 'street',
    heights: H(40, 60, 0.2, 75),
    coverage: 0.35,
    litScale: 1,
  },
  {
    id: 'gangdong',
    kind: 'apartment',
    name: '강동',
    nameEn: 'GANGDONG',
    side: 'south',
    polygon: rect(1850, HALF_X, 760, HALF_Z),
    gridBounds: rect(CORE_HALF_X, HALF_X, -HALF_Z, HALF_Z), // 옛 자리에는 필지가 없었다(모두 x 2000 너머). 동쪽 끝 띠(고덕·천호)를 맡는다
    gridAngle: 0,
    origin: { x: 2007, z: 1000 },
    pitch: [96, 215],
    roadWidth: 14,
    roadKind: 'street',
    heights: H(14, 65, 0.2, 80),
    coverage: 0.35,
    litScale: 1,
  },
  {
    id: 'seocho',
    kind: 'midtown',
    name: '서초',
    nameEn: 'SEOCHO',
    side: 'south',
    polygon: rect(-900, 520, 560, HALF_Z),
    gridAngle: 10 * DEG,
    origin: { x: -200, z: 800 },
    pitch: [90, 90],
    roadWidth: 16,
    roadKind: 'street',
    heights: H(30, 120, 0.1, 160),
    coverage: 0.35,
    litScale: 1,
  },
  {
    id: 'yeongdeungpo',
    kind: 'industrial', // 2088년: 공장이 떠난 철공소 골목과 짓다 만 재개발 골조
    name: '영등포·문래',
    nameEn: 'YEONGDEUNGPO',
    side: 'south',
    polygon: rect(-CORE_HALF_X, -700, -1000, HALF_Z),
    gridAngle: -4 * DEG,
    origin: { x: -1100, z: 450 },
    pitch: [72, 72],
    roadWidth: 12,
    roadKind: 'street',
    heights: H(7, 16, 0, 150), // tallMax는 미완공 골조
    coverage: 0.55,
    litScale: 0.35, // 조감에서 어두운 얼룩으로 읽히게
  },
  {
    id: 'fill-south',
    kind: 'midtown',
    name: '강남권',
    nameEn: 'GANGNAM',
    side: 'south',
    polygon: fillHalf('south'),
    gridBounds: rect(-CORE_HALF_X, CORE_HALF_X, -HALF_Z, HALF_Z),
    gridAngle: 6 * DEG,
    origin: { x: 0, z: 900 },
    pitch: [110, 110],
    roadWidth: 16,
    roadKind: 'street',
    heights: H(30, 100, 0.1, 140),
    coverage: 0.4,
    litScale: 1,
  },
];

// 확장한 동서 끝 띠(강 남쪽만, 북쪽은 둔치 너머가 바로 지도 끝이다). 기존 필지가 서쪽 x -2087, 동쪽 남안 1970까지
// 넘어와 있어 그 너머를 맡고, 첫 격자 도로도 경계 안쪽에 둔다. 목록 순서대로 판정하고 마지막이 나머지를 받는다
export const WEST_EDGE_X = -2120;
export const EAST_EDGE_X = CORE_HALF_X;
// 강서만 지도 끝 너머로 75 m 줄 셋을 더 짓는다: 끝 띠가 80 m뿐이라 얇아 보였다. 끝은 안개에 묻힌다
export const GANGSEO_REACH = 210; // m
export const edgeHalfX = (zoneId: string): number =>
  zoneId === 'gangseo' ? HALF_X + GANGSEO_REACH : HALF_X;
const OUT = HALF_X + 80; // 지도 밖으로 조금 더 채워 끝이 안개에 묻히게
const EDGE = {
  side: 'south',
  roadWidth: 14,
  roadKind: 'street',
  litScale: 1,
  gridAngle: 0,
} as const;
const WEST_DEFS: ZoneDef[] = [
  {
    ...EDGE,
    id: 'botanic',
    kind: 'park',
    name: '서울식물원',
    nameEn: 'SEOUL BOTANIC PARK',
    polygon: rect(-OUT, WEST_EDGE_X, -640, -200), // 실제처럼 강가
    origin: { x: -2200, z: -420 },
    pitch: [0, 0],
    roadWidth: 0,
    heights: H(0, 0),
    coverage: 0,
    litScale: 0,
  },
  {
    ...EDGE,
    id: 'magok',
    kind: 'midtown', // 연구단지 업무
    name: '마곡',
    nameEn: 'MAGOK',
    polygon: rect(-OUT, WEST_EDGE_X, -200, 350),
    gridAngle: -4 * DEG,
    origin: { x: -2127, z: 0 },
    pitch: [75, 80],
    heights: H(12, 60, 0.15, 75),
    coverage: 0.45,
  },
  {
    ...EDGE,
    id: 'gangseo',
    kind: 'apartment',
    name: '강서',
    nameEn: 'GANGSEO',
    polygon: rect(-OUT, WEST_EDGE_X, 350, HALF_Z),
    gridBounds: rect(-(HALF_X + GANGSEO_REACH), WEST_EDGE_X, 350, HALF_Z),
    origin: { x: -2127, z: 400 },
    pitch: [75, 215],
    heights: H(14, 65, 0.2, 80),
    coverage: 0.35,
  },
];
export const EDGE_ZONE_IDS: ReadonlySet<string> = new Set([
  ...WEST_DEFS.map((d) => d.id),
  'gangdong',
]);

function bandPolygon(): Vec2[] {
  const north: Vec2[] = [];
  const south: Vec2[] = [];
  for (let x = -HALF_X; x <= HALF_X + 1e-6; x += 25) {
    north.push(riverOffset(x, -riversideHalfAt(x)));
    south.push(riverOffset(x, riversideHalfAt(x)));
  }
  return [...north, ...south.reverse()];
}

const riversideZone: DistrictZone = {
  id: 'riverside',
  kind: 'riverside',
  name: '한강공원',
  nameEn: 'HANGANG PARK',
  polygon: bandPolygon(),
  gridAngle: 0,
  origin: { x: 0, z: 0 },
  roadPitch: 0,
  roadPitchV: 0,
  roadWidth: 0,
  roadKind: 'street',
  heights: H(0, 8),
  coverage: 0.05,
  litScale: 1,
};

const ALL_DEFS = [...DEFS, ...WEST_DEFS];
const SIDE_OF = new Map<string, Side>(ALL_DEFS.map((d) => [d.id, d.side]));
const BANK_OF = new Map<string, BankStrip>(
  DEFS.flatMap((d) => (d.bank ? [[d.id, d.bank] as const] : [])),
);

export function zoneBank(id: string): Readonly<BankStrip> | undefined {
  return BANK_OF.get(id);
}

export const ZONES: readonly DistrictZone[] = [
  riversideZone,
  ...ALL_DEFS.map((d): DistrictZone => ({
    id: d.id,
    kind: d.kind,
    name: d.name,
    nameEn: d.nameEn,
    polygon: d.polygon,
    ...(d.gridBounds ? { gridBounds: d.gridBounds } : {}),
    gridAngle: d.gridAngle,
    origin: d.origin,
    roadPitch: d.pitch[0],
    roadPitchV: d.pitch[1],
    roadWidth: d.roadWidth,
    roadKind: d.roadKind,
    heights: d.heights,
    coverage: d.coverage,
    litScale: d.litScale,
  })),
];

const WEST_IDS = new Set(WEST_DEFS.map((d) => d.id));
const byIds = (defs: readonly ZoneDef[]): DistrictZone[] => defs.map((d) => zoneById(d.id));
const NORTH = ZONES.filter((z) => SIDE_OF.get(z.id) === 'north' && !WEST_IDS.has(z.id)); // 마지막이 채움 구역이라 순서를 지킨다
const SOUTH = ZONES.filter((z) => SIDE_OF.get(z.id) === 'south' && !WEST_IDS.has(z.id));
let edgeLists: { west: DistrictZone[]; east: DistrictZone[] } | null = null;

const ZONE_BY_ID = new Map(ZONES.map((z) => [z.id, z]));

export function zoneById(id: string): DistrictZone {
  const z = ZONE_BY_ID.get(id);
  if (!z) throw new Error(`unknown zone ${id}`);
  return z;
}

export function zoneSide(id: string): Side | null {
  return SIDE_OF.get(id) ?? null;
}

// 16 m 셀의 네 모서리가 한 구역이면 캐시로 답하고, 경계 셀은 정확한 판정으로 넘긴다
const ZONE_CELL = 16;
const ZC_PAD = ZONE_CELL * Math.ceil((HALF_X - CORE_HALF_X) / ZONE_CELL); // 셀 경계를 확장 전 격자에 맞춘다
const ZC_X0 = -CORE_HALF_X - ZC_PAD;
const ZC_NX = Math.ceil((2 * (CORE_HALF_X + ZC_PAD)) / ZONE_CELL);
const ZC_NZ = Math.ceil((2 * HALF_Z) / ZONE_CELL);
const UNKNOWN = -1;
const MIXED = -2;
let zoneGrid: Int16Array | null = null;

export function zoneAt(x: number, z: number): DistrictZone {
  const e = 1e-6;
  const px = clamp(x, -HALF_X + e, HALF_X - e);
  const pz = clamp(z, -HALF_Z + e, HALF_Z - e);
  const i = Math.floor((px - ZC_X0) / ZONE_CELL);
  const k = Math.floor((pz + HALF_Z) / ZONE_CELL);
  zoneGrid ??= new Int16Array(ZC_NX * ZC_NZ).fill(UNKNOWN);
  const idx = k * ZC_NX + i;
  let v = zoneGrid[idx] as number;
  if (v === UNKNOWN) {
    const c = cornerZone(i, k);
    let same = true;
    for (const [dx, dz] of CORNERS) {
      if (cornerZone(i + dx, k + dz) !== c) {
        same = false;
        break;
      }
    }
    v = same && !needsExact(i, k) ? c : MIXED;
    zoneGrid[idx] = v;
  }
  return v >= 0 ? (ZONES[v] as DistrictZone) : zoneExact(px, pz);
}

// 네 모서리가 같아도 셀 안에 다각형 꼭짓점이 있거나 강남 축 둘레 원호가 지나가면 경계가 셀 안을 파고든다
let exactCells: Set<number> | null = null;

function needsExact(i: number, k: number): boolean {
  if (!exactCells) {
    exactCells = new Set();
    for (const zone of ZONES) {
      if (zone.kind === 'riverside') continue;
      for (const q of zone.polygon) {
        const ci = Math.floor((q.x - ZC_X0) / ZONE_CELL);
        const ck = Math.floor((q.z + HALF_Z) / ZONE_CELL);
        if (ci >= 0 && ci < ZC_NX && ck >= 0 && ck < ZC_NZ) exactCells.add(ck * ZC_NX + ci);
      }
    }
  }
  if (exactCells.has(k * ZC_NX + i)) return true;
  const c = { x: ZC_X0 + (i + 0.5) * ZONE_CELL, z: -HALF_Z + (k + 0.5) * ZONE_CELL };
  const d = pointSegmentDistance(c, TEHERAN[0], TEHERAN[1]);
  for (const bank of BANK_OF.values()) {
    if (bank.avenueClear && Math.abs(d - bank.avenueClear) < ZONE_CELL * Math.SQRT1_2) return true;
  }
  return false;
}

let cornerGrid: Int16Array | null = null;

function cornerZone(i: number, k: number): number {
  cornerGrid ??= new Int16Array((ZC_NX + 1) * (ZC_NZ + 1)).fill(UNKNOWN);
  const idx = k * (ZC_NX + 1) + i;
  let v = cornerGrid[idx] as number;
  if (v === UNKNOWN) {
    v = zoneIndex(zoneExact(ZC_X0 + i * ZONE_CELL, -HALF_Z + k * ZONE_CELL));
    cornerGrid[idx] = v;
  }
  return v;
}

const CORNERS = [
  [1, 0],
  [0, 1],
  [1, 1],
] as const;
const ZONE_INDEX = new Map(ZONES.map((zn, i) => [zn, i]));
const zoneIndex = (zn: DistrictZone): number => ZONE_INDEX.get(zn) as number;

export function zoneExact(x: number, z: number): DistrictZone {
  CALLS.zoneExact++;
  const e = 1e-6;
  const south = !isNorthOfRiver(x, z);
  const west = south && x < WEST_EDGE_X;
  const east = south && x > EAST_EDGE_X;
  // 기존 구역은 확장 전처럼 옛 지도 끝으로 눌러 판정한다
  const p = {
    x: clamp(x, (west ? -HALF_X : -CORE_HALF_X) + e, (east ? HALF_X : CORE_HALF_X) - e),
    z: clamp(z, -HALF_Z + e, HALF_Z - e),
  };
  const b = riverBeyondBounds(p.x, p.z);
  let exact: number | null = null;
  const beyond = (): number => {
    exact ??= riverSignedDistance(p.x, p.z);
    return exact;
  };
  const atMost = (t: number): boolean => (b.hi <= t ? true : b.lo > t ? false : beyond() <= t);
  const below = (t: number): boolean => (b.hi < t ? true : b.lo >= t ? false : beyond() < t);
  if (atMost(RIVER.bandWidth)) return riversideZone;
  const north = isNorthOfRiver(p.x, p.z);
  edgeLists ??= { west: byIds(WEST_DEFS), east: [zoneById('gangdong')] };
  const list = west ? edgeLists.west : east ? edgeLists.east : north ? NORTH : SOUTH;
  for (const zone of list) {
    const bank = BANK_OF.get(zone.id);
    if (bank) {
      if (
        p.x >= bank.x0 &&
        p.x <= bank.x1 &&
        !below(bank.o0) &&
        below(bank.o1) &&
        !(bank.avenueClear && pointSegmentDistance(p, TEHERAN[0], TEHERAN[1]) < bank.avenueClear)
      ) {
        return zone;
      }
    } else if (pointInPolygon(p, zone.polygon)) {
      return zone;
    }
  }
  return list[list.length - 1] as DistrictZone;
}

export function districtAt(x: number, z: number): DistrictKind {
  return zoneAt(x, z).kind;
}
