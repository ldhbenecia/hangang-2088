import { CORPS } from '../city/layout';
import type { NeonName } from '../core/palette';

export type CellKind =
  | 'band'
  | 'blade'
  | 'vtext'
  | 'crown'
  | 'panel'
  | 'ring'
  | 'line'
  | 'info'
  | 'words'
  | 'floors'
  | 'ad'
  | 'tent'
  | 'logo'
  | 'koi'
  | 'holo'
  | 'paint'
  | 'sheet'
  | 'menu';

export interface Shop {
  name: string;
  sub: string;
  kind: CellKind;
  color: NeonName;
}

// 고층은 영어(아파트 단지명 제외), 저층은 한글 85% 이상, 상호는 실존 체인과 지명: tests/neonCopy.test.ts
export const SHOPS: readonly Shop[] = [
  { name: '노량진수산', sub: '', kind: 'vtext', color: 'neonCyan' },
  { name: '올리브영', sub: '', kind: 'band', color: 'neonMagenta' },
  { name: '용산전자상가', sub: '', kind: 'vtext', color: 'neonOrange' },
  { name: '명동교자', sub: '칼국수', kind: 'band', color: 'neonAmber' },
  { name: 'PC방', sub: '', kind: 'blade', color: 'neonTeal' },
  { name: '온누리약국', sub: '', kind: 'band', color: 'neonTeal' },
  { name: '세운상가', sub: '', kind: 'vtext', color: 'neonRed' },
  { name: '김밥천국', sub: '', kind: 'band', color: 'neonOrange' },
  { name: '약국', sub: '', kind: 'blade', color: 'neonCyan' },
  { name: '스피드메이트', sub: '정비', kind: 'band', color: 'neonRed' },
  { name: '포장마차', sub: '', kind: 'tent', color: 'neonOrange' },
  { name: '오락실', sub: '', kind: 'blade', color: 'neonMagenta' },
  { name: '파리바게뜨', sub: '', kind: 'band', color: 'neonCyan' },
  { name: '다이소', sub: '', kind: 'band', color: 'neonCyan' },
  { name: '노래방', sub: '', kind: 'blade', color: 'neonOrange' },
  { name: '이디야커피', sub: '', kind: 'band', color: 'neonAmber' },
  { name: '스타벅스', sub: '', kind: 'blade', color: 'neonMagenta' },
  { name: '찜질방', sub: '', kind: 'vtext', color: 'neonRed' },
  { name: '교촌치킨', sub: '', kind: 'band', color: 'neonOrange' },
  { name: '전주콩나물국밥', sub: '24시', kind: 'band', color: 'neonRed' },
];

export const CORP_EN: Readonly<Record<(typeof CORPS)[number], { name: string; tag: string }>> = {
  삼성: { name: 'SAMSUNG', tag: 'SEOCHO CAMPUS' },
  현대: { name: 'HYUNDAI', tag: 'SAMSEONG-DONG' },
  LG: { name: 'LG', tag: 'YEOUIDO TWIN' },
  SK: { name: 'SK', tag: 'SEORIN HQ' },
  롯데: { name: 'LOTTE', tag: 'JAMSIL' },
  한화: { name: 'HANWHA', tag: 'YEOUIDO' },
  네이버: { name: 'NAVER', tag: 'GREEN FACTORY' },
  카카오: { name: 'KAKAO', tag: 'PANGYO LINK' },
  포스코: { name: 'POSCO', tag: 'TEHERAN-RO' },
  KT: { name: 'KT', tag: 'GWANGHWAMUN' },
  CJ: { name: 'CJ', tag: 'NAMSAN' },
  신세계: { name: 'SHINSEGAE', tag: 'MYEONG-DONG' },
  두산: { name: 'DOOSAN', tag: 'DONGDAEMUN' },
  GS: { name: 'GS', tag: 'YEOKSAM' },
  쿠팡: { name: 'COUPANG', tag: 'SONGPA' },
  대한항공: { name: 'KOREAN AIR', tag: 'GIMPO GATE' },
};

export const CARGO_CROWN = { name: 'HANJIN', tag: 'LOGISTICS' } as const;

// 마곡 연구단지: 절제된 기업 연구소 사인(로고 그림 없이 글자만)
export const MAGOK_CAMPUS: readonly { name: string; tag: string }[] = [
  { name: 'LG', tag: 'SCIENCE PARK' },
  { name: 'KOLON', tag: 'ONE & ONLY' },
  { name: 'LOTTE', tag: 'R&D CENTER' },
  { name: 'E-LAND', tag: 'R&D' },
];
export const campusKey = (name: string): string => `campus:${name}`;

export const GENERIC_BANDS: readonly { name: string; sub: string }[] = [
  { name: 'GS25', sub: '24H' },
  { name: 'CU', sub: '' },
  { name: '세븐일레븐', sub: '' },
  { name: '이마트24', sub: '' },
  { name: '배스킨라빈스', sub: '' },
  { name: '뚜레쥬르', sub: '' },
  { name: '롯데리아', sub: '' },
  { name: '맘스터치', sub: '' },
  { name: 'BBQ치킨', sub: '' },
  { name: '본죽', sub: '' },
  { name: '빽다방', sub: '' },
  { name: '메가커피', sub: '' },
  { name: '투썸플레이스', sub: '' },
  { name: '설빙', sub: '' },
  { name: '홍콩반점', sub: '' },
  { name: '새마을식당', sub: '' },
  { name: '역전할머니맥주', sub: '' },
  { name: '명랑핫도그', sub: '' },
  { name: '크린토피아', sub: '' },
  { name: '아트박스', sub: '' },
  { name: '국민은행', sub: '' },
  { name: '신한은행', sub: '' },
  { name: '공인중개사', sub: '' },
  { name: '코인노래방', sub: '' },
  { name: '당구장', sub: '' },
  { name: '치과', sub: '' },
  { name: '안경원', sub: '' },
  { name: '을지로 공구상가', sub: '' },
];

export const LIGHTBOX_NOTES: readonly string[] = [
  '24시',
  '2층',
  '배달 가능',
  '연중무휴',
  '3층',
  '주차 가능',
];

// 층별 안내판: 위층부터
export const FLOOR_DIRECTORIES: readonly (readonly string[])[] = [
  ['5F 당구장', '4F 코인노래방', '3F PC방', '2F 호프'],
  ['5F 필라테스', '4F 영어학원', '3F 치과', '2F 안경원'],
  ['4F 스터디카페', '3F 네일', '2F 미용실', '1F 편의점'],
  ['5F 노래방', '4F 보드게임', '3F 고깃집', '2F 카페'],
];

// 2~4층 유리창 시트 글자(학원, 미용, 임대)
export const SHEET_COPY: readonly string[] = [
  '임대 문의',
  '네일',
  '스터디카페',
  '속눈썹 연장',
  '필라테스',
  '영어 회화',
  '수학 전문',
  '당구',
  '피부 관리',
  '세무 회계',
  '보드게임',
  '코인 노래',
  '헤어',
  '태권도',
];

// 가게 앞 입간판: 머리말과 줄마다 품목·값
export const MENU_BOARDS: readonly { head: string; rows: readonly string[] }[] = [
  { head: '오늘의 메뉴', rows: ['김치찌개 9,000', '제육볶음 10,000', '된장찌개 9,000'] },
  { head: '영업 중', rows: ['오전 11시', '새벽 2시까지'] },
  { head: '커피', rows: ['아메리카노 2,500', '카페라떼 3,500', '레몬에이드 4,000'] },
  { head: '점심 특선', rows: ['순대국밥 8,900', '물냉면 9,500'] },
  { head: '치킨', rows: ['후라이드 19,000', '양념 21,000', '생맥주 4,500'] },
  { head: '분식', rows: ['떡볶이 4,500', '순대 5,000', '튀김 3,000'] },
];

export const PAINT_COPY: readonly string[] = [
  '성수 수제화',
  '성수 인쇄',
  '성수 공업사',
  '뚝섬 철공',
  '성수 방직',
  '뚝섬 정밀',
  '서울숲 목공',
  '성수 피혁',
  '성수 주물',
  '성수 제본',
];

export const GENERIC_BLADES: readonly string[] = [
  '노래방',
  '여관',
  '당구장',
  '호프',
  '약국',
  '분식',
  '만화카페',
  '사우나',
  '수리',
  '부동산',
  '24시',
  '찜질방',
  '다방',
  '국밥',
  '세탁',
  '오락실',
  '모텔',
  '편의점',
  'PC방',
  '치킨',
  '해장국',
];

export const GENERIC_VTEXT: readonly string[] = [
  '광장시장',
  '전자상가',
  '낙원상가',
  '남대문시장',
  '동대문시장',
  '청계천',
];

export const PANEL_WORDS: readonly string[] = [
  '노래방',
  '호프',
  '분식',
  '약국',
  '24시',
  '당구',
  '국밥',
  '수리',
  'PC',
  '세탁',
  '안경',
  '치킨',
  '다방',
  '포차',
  '여관',
  '꽃집',
];

export const HOLO_COPY: readonly string[] = [
  // 거리 눈높이 홀로그램(저층이라 한글)
  '노래방',
  '맛집',
  '카페',
  '약국',
  '편의점',
  '포차',
  '환전',
  '안내',
  '공연',
  '24시',
];

export const RING_COPY: readonly string[] = [
  '• SAMSUNG • SEOUL 2088',
  '• HYUNDAI • MOBILITY FOR TOMORROW',
  '• SK • HANGANG NETWORK',
  '• LG • LIFE IN LIGHT',
  '• NAVER • SEARCH THE CITY',
  '• KAKAO • TALK ALL NIGHT',
  '• HANWHA • SPACE AND SOLAR',
  '• LOTTE • JAMSIL WORLD',
];

// 고층 전광판 헤드라인(영어). 한 화면이 두 문구를 번갈아 밀어 넣는다
export interface ScreenAd {
  line: string; // 흐르는 띠
  words: readonly [string, string, string]; // 화면을 채우는 큰 낱말, 차례로 밀려 들어온다
  product: number; // 제품 실루엣: 0 운동화, 1 캔, 2 차, 3 기기, -1 없음(추상 그래픽)
}

export const SCREEN_ADS: readonly ScreenAd[] = [
  { line: 'WELCOME TO SEOUL 2088', words: ['SEOUL', '2088', 'WELCOME'], product: -1 },
  { line: 'HANGANG NEVER SLEEPS', words: ['HANGANG', 'NEVER', 'SLEEPS'], product: -1 },
  { line: 'KT 6G UNLIMITED', words: ['KT 6G', 'UNLIMITED', 'DATA'], product: 3 },
  { line: 'MBC FM4U 91.9', words: ['FM4U', '91.9', 'ON AIR'], product: 3 },
  { line: 'HYUNDAI AIR MOBILITY', words: ['HYUNDAI', 'AIR', 'MOBILITY'], product: 2 },
  { line: 'COUPANG ROCKET DELIVERY', words: ['COUPANG', 'ROCKET', 'DELIVERY'], product: -1 },
  { line: 'GALAXY FOLD 30', words: ['GALAXY', 'FOLD 30', 'UNFOLD'], product: 3 },
  { line: 'RUN THE BRIDGES', words: ['RUN', 'THE', 'BRIDGES'], product: 0 },
  { line: 'ZERO SUGAR NIGHT', words: ['ZERO', 'SUGAR', 'NIGHT'], product: 1 },
  { line: 'FIREWORKS SAT 21:00', words: ['FIREWORKS', 'SAT', '21:00'], product: -1 },
];

export const SCREEN_LINES: readonly string[] = SCREEN_ADS.map((a) => a.line);

// 정보 화면 머리글: 날씨, 미세먼지, 수온, 지하철, 환율
export const INFO_LINES: readonly string[] = [
  'SEOUL 18°C CLEAR',
  'PM2.5 12 GOOD',
  'HANGANG 14.2°C',
  'LINE 2 · 2 MIN',
  'USD 1,182 ▲0.4',
  'RAIN 82% AFTER 23',
];

export const AD_COPY: readonly { name: string; sub: string }[] = [
  { name: '삼성전자', sub: '새 갤럭시 체험' },
  { name: 'SK텔레콤', sub: '6G 무제한' },
  { name: '현대자동차', sub: '하늘택시 시승' },
  { name: '한강 불꽃축제', sub: '토요일 밤' },
  { name: '카카오뱅크', sub: '26주 적금' },
  { name: '서울시립미술관', sub: '이번 주 전시' },
];

export const TENT_COPY: readonly string[] = ['포장마차', '한강 포차', '꼼장어', '떡볶이 순대'];

export const GENERIC_COLORS: readonly NeonName[] = [
  'neonRed',
  'neonOrange',
  'neonOrange',
  'neonAmber',
  'neonRed',
  'neonCyan',
  'neonTeal',
  'neonCyan',
  'neonWhite',
  'neonMagenta',
];

export function hasHanja(s: string): boolean {
  return Array.from(s).some((ch) => {
    const c = ch.codePointAt(0) ?? 0;
    return (
      (c >= 0x3400 && c <= 0x4dbf) || (c >= 0x4e00 && c <= 0x9fff) || (c >= 0xf900 && c <= 0xfaff)
    );
  });
}

export function hasHangul(s: string): boolean {
  return /[가-힣ᄀ-ᇿ㄰-㆏]/u.test(s);
}
