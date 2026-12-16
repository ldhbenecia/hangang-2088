import type { Rng } from '../core/random';
import { toWorld } from './math';
import type {
  Archetype,
  Cantilever,
  DistrictKind,
  Side,
  Skybridge,
  Tier,
  TierShape,
} from './types';

export const FLOOR_H: Record<Archetype, [number, number]> = {
  // [보통 층고, 1층 층고] m
  setbackTower: [3.6, 6],
  cylinderTower: [3.6, 6],
  bracedTower: [3.6, 6],
  cantileverTower: [3.6, 6],
  twinTower: [3.6, 6],
  officeSlab: [3.6, 6],
  sangga: [3.3, 4.2],
  apartmentSlab: [2.8, 2.8],
  hillHouse: [2.7, 2.7],
  warehouse: [6, 6],
  pavilion: [3, 3],
  taperTower: [3.6, 6],
  mediaSlab: [3.6, 6],
  lowOffice: [3.4, 4.5],
  hanokRow: [3, 3.6],
  palaceHall: [6, 6],
  brickWarehouse: [4.5, 5],
  showroomBox: [5, 6],
};

export function floorsFor(h: number, floorH: number, groundH: number): number {
  return Math.max(1, Math.round((h - groundH) / floorH) + 1);
}

export function weighted<T>(rng: Rng, table: readonly (readonly [T, number])[]): T {
  const total = table.reduce((s, [, w]) => s + w, 0);
  let r = rng.next() * total;
  for (const [v, w] of table) {
    r -= w;
    if (r < 0) return v;
  }
  const last = table[table.length - 1];
  if (!last) throw new Error('weighted() on empty table');
  return last[0];
}

export interface Massing {
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  rotY: number;
  baseY: number;
  archetype: Archetype;
}

export interface TierResult {
  tiers: Tier[];
  twin?: Tier[];
  skybridge?: Skybridge;
  cantilever?: Cantilever;
  spireH: number;
}

const SIDES: readonly Side[] = ['px', 'nx', 'pz', 'nz'];

function tier(
  m: Massing,
  lx: number,
  w: number,
  d: number,
  y0: number,
  y1: number,
  shape: TierShape,
  chamfer: number,
): Tier {
  const o = toWorld(lx, 0, m.rotY);
  return { x: m.x + o.x, z: m.z + o.z, w, d, y0, y1, shape, chamfer };
}

function setbackStack(
  m: Massing,
  rng: Rng,
  lx: number,
  w0: number,
  d0: number,
  ratios: readonly number[],
  shape: TierShape,
  chamfer: number,
): Tier[] {
  const sum = ratios.reduce((s, r) => s + r, 0);
  const tiers: Tier[] = [];
  let w = w0;
  let d = d0;
  let y = m.baseY;
  ratios.forEach((r, i) => {
    if (i > 0) {
      const inset = rng.range(3, 8);
      if (w - 2 * inset >= 8 && d - 2 * inset >= 8) {
        w -= 2 * inset;
        d -= 2 * inset;
      }
    }
    const y1 = i === ratios.length - 1 ? m.baseY + m.h : y + (m.h * r) / sum;
    const c = shape === 'chamfer' ? Math.min(chamfer, w / 4, d / 4) : 0;
    tiers.push(tier(m, lx, w, d, y, y1, shape, c));
    y = y1;
  });
  return tiers;
}

const SETBACK_RATIOS = [0.4, 0.25, 0.2, 0.15] as const;

export function computeTiers(m: Massing, rng: Rng, district: string): TierResult {
  const top = m.baseY + m.h;
  const box = (shape: TierShape = 'box', chamfer = 0): Tier[] => [
    tier(m, 0, m.w, m.d, m.baseY, top, shape, chamfer),
  ];
  switch (m.archetype) {
    case 'setbackTower': {
      const n = district === 'midtown' ? 2 : m.h < 90 ? 3 : rng.int(3, 5);
      const ratios = n === 2 ? [0.7, 0.3] : [...SETBACK_RATIOS.slice(0, n - 1), 0.15];
      const chamfered = rng.chance(0.5);
      const tiers = setbackStack(
        m,
        rng,
        0,
        m.w,
        m.d,
        ratios,
        chamfered ? 'chamfer' : 'box',
        rng.range(1.5, 3),
      );
      return { tiers, spireH: rng.chance(0.5) ? m.h * rng.range(0.06, 0.12) : 0 };
    }
    case 'cylinderTower': {
      const y1 = m.baseY + m.h * 0.88;
      const dia = Math.min(m.w, m.d);
      return {
        tiers: [
          tier(m, 0, dia, dia, m.baseY, y1, 'cylinder', 0),
          tier(m, 0, dia * 0.7, dia * 0.7, y1, top, 'cylinder', 0),
        ],
        spireH: 0,
      };
    }
    case 'bracedTower':
      return { tiers: box(), spireH: rng.chance(0.3) ? m.h * rng.range(0.05, 0.1) : 0 };
    case 'cantileverTower': {
      const podiumH = Math.min(rng.range(20, 40), m.h * 0.3);
      const inset = Math.min(rng.range(10, 20), (Math.min(m.w, m.d) - 20) / 2);
      const bw = m.w - 2 * Math.max(inset, 0);
      const bd = m.d - 2 * Math.max(inset, 0);
      const tiers = [
        tier(m, 0, m.w, m.d, m.baseY, m.baseY + podiumH, 'box', 0),
        tier(m, 0, bw, bd, m.baseY + podiumH, top, 'box', 0),
      ];
      const side = rng.pick(SIDES);
      const faceW = side === 'px' || side === 'nx' ? bd : bw;
      const y0 = m.baseY + m.h * rng.range(0.45, 0.7);
      const out = Math.min(rng.range(8, 20), inset - 1);
      const y1 = Math.min(y0 + rng.range(12, 30), top - 4);
      if (out < 2 || y1 <= y0) return { tiers, spireH: 0 };
      const cant: Cantilever = { side, out, width: faceW * 0.6, y0, y1 };
      return { tiers, cantilever: cant, spireH: 0 };
    }
    case 'twinTower': {
      let gap = rng.range(20, 30);
      let tw = (m.w - gap) / 2;
      if (tw < 14) {
        gap = Math.max(8, m.w - 28);
        tw = (m.w - gap) / 2;
      }
      const off = (gap + tw) / 2;
      const stack = (lx: number): Tier[] => setbackStack(m, rng, lx, tw, m.d, [0.8, 0.2], 'box', 0);
      const y0 = m.baseY + m.h * 0.6;
      return {
        tiers: stack(-off),
        twin: stack(off),
        skybridge: { y0, y1: y0 + 7.2, width: 8 },
        spireH: 0,
      };
    }
    case 'taperTower': {
      const tiers: Tier[] = [];
      const n = 6;
      for (let i = 0; i < n; i++) {
        const k = 1 - 0.55 * Math.pow(i / n, 1.6);
        const y0 = m.baseY + (m.h * i) / n;
        const y1 = i === n - 1 ? top : m.baseY + (m.h * (i + 1)) / n;
        tiers.push(tier(m, 0, m.w * k, m.d * k, y0, y1, 'chamfer', Math.min(3, (m.w * k) / 4)));
      }
      return { tiers, spireH: m.h * rng.range(0.06, 0.1) };
    }
    case 'palaceHall': {
      const plinth = Math.min(rng.range(1.5, 2.5), m.h * 0.3);
      return {
        tiers: [
          tier(m, 0, m.w, m.d, m.baseY, m.baseY + plinth, 'box', 0),
          tier(m, 0, m.w * 0.84, m.d * 0.78, m.baseY + plinth, top, 'box', 0),
        ],
        spireH: 0,
      };
    }
    case 'officeSlab':
      return rng.chance(0.3)
        ? { tiers: box('chamfer', Math.min(2, m.w / 4, m.d / 4)), spireH: 0 }
        : { tiers: box(), spireH: 0 };
    default:
      return { tiers: box(), spireH: 0 };
  }
}

const SYL_A = ['대', '동', '삼', '한', '신', '태', '우', '성', '중', '세', '영', '일', '정', '천'];
const SYL_B = ['성', '양', '호', '일', '원', '아', '림', '진', '화', '영', '흥', '도'];
const OFFICE_SUFFIX = ['빌딩', '타워', '센터', '프라자', '회관', '트레이드센터'];
const SANGGA_SUFFIX = ['상가', '전자상가', '시장', '아케이드', '빌딩'];

export const CORPS = [
  '삼성',
  '현대',
  'LG',
  'SK',
  '롯데',
  '한화',
  '네이버',
  '카카오',
  '포스코',
  'KT',
  'CJ',
  '신세계',
  '두산',
  'GS',
  '쿠팡',
  '대한항공',
] as const;

export type Corp = (typeof CORPS)[number];
const CORP_SET: ReadonlySet<string> = new Set(CORPS);

// 메가타워 이름(높은 순 'ko|EN', 0번은 구역 랜드마크 탑). 지어낸 건물에는 기업 이름을 붙이지 않는다: 그 자리에 실제로 선 건물만 실명이고 나머지는 2088년 지명 이름
const MEGA_NAMES: Readonly<Record<string, readonly string[]>> = {
  yongsan: [
    '',
    '용산 국제업무지구 1타워|YONGSAN IBD ONE',
    '한강로 스카이타워|HANGANG-RO SKY',
    '용산 국제업무지구 2타워|YONGSAN IBD TWO',
    '이촌 게이트타워|ICHON GATE',
    '원효로 타워|WONHYO-RO TOWER',
    '용산 국제업무지구 3타워|YONGSAN IBD THREE',
  ],
  yeouido: [
    '',
    '국제금융로 타워|GUKJEGEUMYUNG-RO TOWER',
    '여의나루 스카이타워|YEOUINARU SKY',
    '샛강 게이트타워|SAETGANG GATE',
  ],
  jamsil: [
    '',
    '잠실 스카이타워|JAMSIL SKY',
    '신천 게이트타워|SINCHEON GATE',
    '석촌 타워|SEOKCHON TOWER',
    '송파대로 타워|SONGPA-DAERO TOWER',
  ],
};

export function megaName(
  zone: { id: string; name: string; nameEn: string },
  i: number,
): { name: string; en: string } {
  const [name, en] = (
    MEGA_NAMES[zone.id]?.[i] || `${zone.name} 스카이타워 ${i}|${zone.nameEn} SKY ${i}`
  ).split('|');
  return { name: name as string, en: en as string };
}

export const APT_BRANDS = [
  '래미안',
  '자이',
  '힐스테이트',
  '푸르지오',
  '아이파크',
  '롯데캐슬',
  'e편한세상',
  '더샵',
] as const;

export function aptComplexName(zoneId: string, zoneName: string, n: number): string {
  const place = zoneName.split(/[ ·]/)[0] ?? zoneName;
  let h = n * 7;
  for (const ch of zoneId) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return `${place}${APT_BRANDS[h % APT_BRANDS.length]} ${n}단지`;
}

const LOGISTICS = ['CJ대한통운', '한진', '롯데글로벌로지스', '쿠팡'] as const;
const OLDTOWN_SUFFIX = ['빌딩', '회관', '상사', '인쇄소', '귀금속', '악기상가'];
const NIGHTLIFE_SUFFIX = ['라운지', '클럽', '포차', '라이브홀', '빌딩'];
const BRICK_SUFFIX = [' 공방', ' 로스터리', ' 스튜디오', '제화', ' 창고'];
const SHOWROOM_SUFFIX = [' 쇼룸', ' 갤러리', ' 플래그십', ' 아틀리에'];

export function fictionalName(
  rng: Rng,
  archetype: Archetype,
  zone: { name: string; kind: DistrictKind },
): string {
  const first = rng.pick(SYL_A);
  const bi = rng.int(0, SYL_B.length - 1);
  const raw = `${first}${SYL_B[bi]}`;
  const stem = CORP_SET.has(raw) ? `${first}${SYL_B[(bi + 1) % SYL_B.length]}` : raw; // 삼성빌딩, 한화빌딩처럼 기업 건물로 읽히는 이름은 피한다
  const place = zone.name.split('·').at(-1) ?? zone.name;
  if (zone.kind === 'campus') return `${zone.name} ${rng.int(1, 140)}동`;
  switch (archetype) {
    case 'sangga':
      if (zone.kind === 'nightlife') return `${stem}${rng.pick(NIGHTLIFE_SUFFIX)}`;
      if (zone.kind === 'oldtown') return `${stem}${rng.pick(OLDTOWN_SUFFIX)}`;
      return `${stem}${rng.pick(SANGGA_SUFFIX)}`;
    case 'lowOffice':
      return `${stem}${rng.pick(OLDTOWN_SUFFIX)}`;
    case 'hillHouse':
      return `${place} ${rng.int(1, 300)}번지`;
    case 'hanokRow':
      return `${stem}${rng.pick(['상회', '약재상', '서점', '다방', '공방'])}`;
    case 'brickWarehouse':
      return `${stem}${rng.pick(BRICK_SUFFIX)}`;
    case 'showroomBox':
      return `${stem}${rng.pick(SHOWROOM_SUFFIX)}`;
    case 'palaceHall':
      return `${stem}전`;
    case 'warehouse': {
      const n = rng.int(1, 40); // 난수는 예전처럼 한 번만 쓴다: 회사도 이 번호로 고른다
      return `${LOGISTICS[n % LOGISTICS.length]} 제${n}창고`;
    }
    case 'pavilion':
      return `${stem} 강변 매점`;
    default:
      return `${stem}${rng.pick(OFFICE_SUFFIX)}`;
  }
}
