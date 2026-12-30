import type { NeonName } from '../core/palette';
import type { FontRole } from './fonts';

// 네온 관, 라이트박스, LED 판, 천 간판, 낡은 아크릴
export type BandStyle = 'tube' | 'box' | 'led' | 'cloth' | 'acryl';
export type Icon =
  | 'bowl'
  | 'mic'
  | 'hand'
  | 'brain'
  | 'drone'
  | 'pill'
  | 'fish'
  | 'cup'
  | 'eye'
  | 'moon'
  | 'octopus'
  | 'battery'
  | 'robot'
  | 'bed'
  | 'chicken'
  | 'star';

interface WallShop {
  text: string;
  sub: string;
  icon: Icon;
  style: BandStyle;
  color: NeonName;
  font: FontRole;
}

const shop = (
  text: string,
  sub: string,
  icon: Icon,
  style: BandStyle,
  color: NeonName,
  font: FontRole,
): WallShop => ({ text, sub, icon, style, color, font });

// 지금 있는 업종과 2088년의 업종을 섞는다. 상호가 아니라 업종 이름이다
export const WALL_BANDS: readonly WallShop[] = [
  shop('의체 정비', '당일 수리', 'hand', 'tube', 'neonCyan', 'sign'),
  shop('신경 접속방', '24시', 'brain', 'led', 'neonMagenta', 'title'),
  shop('기억 백업', '평생 보관', 'brain', 'box', 'neonTeal', 'gothic'),
  shop('배터리 국밥', '충전 무료', 'bowl', 'acryl', 'neonRed', 'hand'),
  shop('드론 수리', '3층', 'drone', 'led', 'neonOrange', 'gothic'),
  shop('합성육 구이', '새벽 5시', 'fish', 'tube', 'neonRed', 'title'),
  shop('수면 캡슐', '1시간부터', 'bed', 'box', 'neonCyan', 'round'),
  shop('홀로 노래방', '지하 2층', 'mic', 'tube', 'neonMagenta', 'title'),
  shop('인공눈 안과', '예약 없이', 'eye', 'box', 'neonWhite', 'gothic'),
  shop('산소 카페', '백두대간', 'cup', 'tube', 'neonTeal', 'round'),
  shop('중고 로봇', '매입 판매', 'robot', 'acryl', 'neonAmber', 'title'),
  shop('감정 약국', '처방 조제', 'pill', 'led', 'neonTeal', 'gothic'),
  shop('달빛 포차', '옥상', 'moon', 'cloth', 'neonAmber', 'hand'),
  shop('배양 치킨', '반반', 'chicken', 'box', 'neonOrange', 'round'),
  shop('문어 숙회', '한강 양식', 'octopus', 'cloth', 'neonRed', 'hand'),
  shop('수소 떡볶이', '아주 매움', 'bowl', 'cloth', 'neonRed', 'hand'),
];

// 창을 가린 짧은 간판(가로세로 약 3:1)
export const WALL_TAGS: readonly {
  text: string;
  style: BandStyle;
  color: NeonName;
  font: FontRole;
}[] = [
  { text: '꿈 대여', style: 'box', color: 'neonMagenta', font: 'round' },
  { text: '궤도 택배', style: 'led', color: 'neonAmber', font: 'gothic' },
  { text: '뇌파 타로', style: 'tube', color: 'neonMagenta', font: 'hand' },
  { text: '외골격', style: 'led', color: 'neonCyan', font: 'sign' },
  { text: '충전 여관', style: 'tube', color: 'neonRed', font: 'title' },
  { text: '기억 사진', style: 'acryl', color: 'neonCyan', font: 'sign' },
  { text: '로봇 목욕', style: 'box', color: 'neonOrange', font: 'title' },
  { text: '홀로 사주', style: 'acryl', color: 'neonMagenta', font: 'hand' },
  { text: '임대', style: 'cloth', color: 'neonRed', font: 'gothic' },
  { text: '네일', style: 'tube', color: 'neonMagenta', font: 'round' },
  { text: '당구', style: 'box', color: 'neonTeal', font: 'title' },
  { text: '팔 수리', style: 'acryl', color: 'neonRed', font: 'sign' },
  { text: '심야 학원', style: 'led', color: 'neonTeal', font: 'gothic' },
  { text: '냉면', style: 'cloth', color: 'neonCyan', font: 'hand' },
  { text: '무릎 교체', style: 'box', color: 'neonAmber', font: 'gothic' },
  { text: '우주 화물', style: 'tube', color: 'neonCyan', font: 'title' },
];

export const WALL_BLADES: readonly { text: string; color: NeonName; box: boolean }[] = [
  { text: '의체', color: 'neonCyan', box: false },
  { text: '국밥', color: 'neonRed', box: true },
  { text: '접속방', color: 'neonMagenta', box: false },
  { text: '기억', color: 'neonTeal', box: true },
  { text: '노래방', color: 'neonOrange', box: false },
  { text: '충전', color: 'neonAmber', box: true },
  { text: '드론', color: 'neonCyan', box: true },
  { text: '포차', color: 'neonRed', box: false },
  { text: '수면', color: 'neonWhite', box: true },
  { text: '약국', color: 'neonTeal', box: false },
  { text: '합성육', color: 'neonRed', box: true },
  { text: '여관', color: 'neonMagenta', box: false },
  { text: '인공눈', color: 'neonCyan', box: false },
  { text: '로봇', color: 'neonAmber', box: false },
  { text: '사주', color: 'neonOrange', box: true },
  { text: '산소', color: 'neonTeal', box: true },
  { text: '목욕탕', color: 'neonRed', box: false },
  { text: '대여점', color: 'neonOrange', box: false },
];

export const WALL_POSTERS: readonly {
  text: string;
  sub: string;
  icon: Icon;
  color: NeonName;
  ground: NeonName;
}[] = [
  { text: '새 손', sub: '열 손가락 보증', icon: 'hand', color: 'neonCyan', ground: 'neonMagenta' },
  { text: '잠은 내일', sub: '각성 음료', icon: 'moon', color: 'neonAmber', ground: 'neonCyan' },
  {
    text: '기억을 팝니다',
    sub: '1994년 여름',
    icon: 'brain',
    color: 'neonAmber',
    ground: 'neonRed',
  },
  { text: '한강 문어', sub: '오늘 잡음', icon: 'octopus', color: 'neonOrange', ground: 'neonTeal' },
  {
    text: '눈을 바꾸세요',
    sub: '밤눈 특가',
    icon: 'eye',
    color: 'neonTeal',
    ground: 'neonMagenta',
  },
  { text: '로봇도 쉽니다', sub: '일요일', icon: 'robot', color: 'neonAmber', ground: 'neonTeal' },
  { text: '달 여행', sub: '왕복 3일', icon: 'star', color: 'neonAmber', ground: 'neonOrange' },
  { text: '맵다', sub: '수소 떡볶이', icon: 'bowl', color: 'neonAmber', ground: 'neonRed' },
];

// 두 장을 번갈아 보이는 그림 간판
export const WALL_MOVERS: readonly { icon: Icon; color: NeonName; accent: NeonName }[] = [
  { icon: 'bowl', color: 'neonOrange', accent: 'neonWhite' },
  { icon: 'mic', color: 'neonMagenta', accent: 'neonCyan' },
  { icon: 'octopus', color: 'neonRed', accent: 'neonAmber' },
  { icon: 'robot', color: 'neonCyan', accent: 'neonOrange' },
  { icon: 'fish', color: 'neonTeal', accent: 'neonWhite' },
  { icon: 'chicken', color: 'neonAmber', accent: 'neonRed' },
  { icon: 'eye', color: 'neonCyan', accent: 'neonMagenta' },
];

export const WALL_HOLOS: readonly { text: string; icon: Icon; color: NeonName }[] = [
  { text: '접속', icon: 'brain', color: 'neonMagenta' },
  { text: '국밥', icon: 'bowl', color: 'neonOrange' },
  { text: '의체', icon: 'hand', color: 'neonCyan' },
  { text: '노래', icon: 'mic', color: 'neonMagenta' },
  { text: '산소', icon: 'cup', color: 'neonTeal' },
  { text: '운세', icon: 'moon', color: 'neonAmber' },
];

export const WALL_TICKERS: readonly { text: string; color: NeonName }[] = [
  { text: '오늘 밤 한강 물길 개통  ·  막차는 하늘로 01:20', color: 'neonAmber' },
  { text: '의체 무상 점검 3층  ·  왼팔 오른팔 함께', color: 'neonCyan' },
  { text: '기억 백업 반값  ·  잊기 전에 오세요', color: 'neonRed' },
  { text: '로봇 손님 환영  ·  충전석 있음  ·  빈자리 7', color: 'neonTeal' },
];

export const WALL_ROOFS: readonly {
  text: string;
  sub: string;
  icon: Icon;
  color: NeonName;
  accent: NeonName;
}[] = [
  {
    text: '기억 백업',
    sub: '잊어도 됩니다',
    icon: 'brain',
    color: 'neonCyan',
    accent: 'neonMagenta',
  },
  {
    text: '한강 문어',
    sub: '여덟 다리 모두 신선',
    icon: 'octopus',
    color: 'neonRed',
    accent: 'neonAmber',
  },
  {
    text: '새 몸 새 아침',
    sub: '의체 상담',
    icon: 'robot',
    color: 'neonAmber',
    accent: 'neonCyan',
  },
  { text: '달 여행', sub: '김포 출발', icon: 'moon', color: 'neonAmber', accent: 'neonOrange' },
];
