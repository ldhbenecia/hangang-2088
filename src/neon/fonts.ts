// 간판 글꼴: public/assets/fonts/의 서브셋 woff2(scripts/fonts.ts가 만든다). 못 받으면 기기 기본 고딕으로 굽는다
export type FontRole =
  'title' | 'sign' | 'round' | 'hand' | 'gothic' | 'display' | 'tech' | 'place';

export const FALLBACK_FONT = '"Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", sans-serif';

export const FONT_FILES: Readonly<Record<FontRole, { family: string; file: string }>> = {
  title: { family: 'HG Title', file: 'title.woff2' }, // Black Han Sans: 술집, 노래방, 굵은 세로 간판
  sign: { family: 'HG Sign', file: 'sign.woff2' }, // Do Hyeon: 각진 응축 간판체, 기본
  round: { family: 'HG Round', file: 'round.woff2' }, // Jua: 카페, 빵집, 치킨, 거리 홀로그램
  hand: { family: 'HG Hand', file: 'hand.woff2' }, // Gaegu Bold: 포차, 분식
  gothic: { family: 'HG Gothic', file: 'gothic.woff2' }, // Gothic A1 Bold: 약국, 은행, 역명, 아파트 단지
  display: { family: 'HG Display', file: 'display.woff2' }, // Bebas Neue: 크라운, 링, 전광판 헤드라인
  tech: { family: 'HG Tech', file: 'tech.woff2' }, // Chakra Petch Bold: 부제, 정보 화면, 로고 글자
  place: { family: 'HG Place', file: 'place.woff2' }, // Do Hyeon: 새 세계의 실제 상호. 글자가 많아 따로 받는다
};

export const FONT_ROLES = (Object.keys(FONT_FILES) as FontRole[]).filter((r) => r !== 'place');
export const WORLD_FONT_ROLES: readonly FontRole[] = [...FONT_ROLES, 'place'];

export function fontStack(role: FontRole): string {
  return `"${FONT_FILES[role].family}", ${FALLBACK_FONT}`;
}

const SHOP_ROLES: readonly (readonly [RegExp, FontRole])[] = [
  [/포차|포장마차|떡볶이|순대|분식|꼼장어|김밥|국밥|해장국|핫도그|칼국수|식당|교자/, 'hand'],
  [
    /카페|커피|다방|설빙|배스킨|뚜레쥬르|파리바게뜨|맘스터치|롯데리아|치킨|BBQ|만화|꽃집|맛집/,
    'round',
  ],
  [
    /약국|은행|치과|안경|중개사|부동산|세탁|크린토피아|올리브영|다이소|편의점|이마트|세븐|GS25|CU|수리|정비|환전|안내|시장|상가|청계천/,
    'gothic',
  ],
  [/노래|호프|맥주|당구|오락실|PC|모텔|여관|사우나|찜질방|공구|수산|24시|공연/, 'title'],
];

export function shopFont(text: string): FontRole {
  return SHOP_ROLES.find(([re]) => re.test(text))?.[1] ?? 'sign';
}

const COMPLEX = /\d+단지$/;

// 셀의 본문과 부제 글꼴. scripts/fonts.ts가 같은 함수로 서브셋 글자를 모은다
export function cellFonts(c: { kind: string; text: string }): { text: FontRole; sub: FontRole } {
  switch (c.kind) {
    case 'crown':
      return { text: COMPLEX.test(c.text) ? 'gothic' : 'display', sub: 'tech' };
    case 'ring':
    case 'line':
    case 'words':
      return { text: 'display', sub: 'tech' };
    case 'info':
    case 'logo':
    case 'koi':
      return { text: 'tech', sub: 'tech' };
    case 'tent':
      return { text: 'hand', sub: 'hand' };
    case 'paint':
      return { text: 'sign', sub: 'sign' };
    case 'ad':
    case 'floors':
    case 'sheet':
      return { text: 'gothic', sub: 'gothic' };
    case 'menu':
      return { text: 'hand', sub: 'hand' };
    case 'holo':
      return { text: 'round', sub: 'round' };
    default: {
      const r = shopFont(c.text);
      return { text: r, sub: r };
    }
  }
}

export const STATION_FONT: FontRole = 'gothic';
export const SKY_COLUMN_FONT: FontRole = 'title';
export const DRONE_FONT: FontRole = 'title'; // drones.ts 대형 글자
export const SKY_BAND_FONT: FontRole = 'tech';

const FONT_DIR = 'assets/fonts/'; // 문서 기준 상대 경로라 BASE_PATH 배포에서도 맞다

// 모든 글꼴을 받거나 timeoutMs가 지나면 끝난다. 실패는 기본 글꼴로 떨어진다
export async function loadSignFonts(
  timeoutMs: number,
  roles: readonly FontRole[] = FONT_ROLES,
): Promise<boolean> {
  if (typeof document === 'undefined' || typeof FontFace === 'undefined') return false;
  const all = Promise.all(
    roles.map(async (role) => {
      const f = FONT_FILES[role];
      const face = new FontFace(f.family, `url(${FONT_DIR}${f.file}) format("woff2")`, {
        weight: '100 900', // 한 굵기 파일이라 요청한 굵기마다 가짜 굵게를 만들지 않게
        display: 'block',
      });
      document.fonts.add(await face.load());
    }),
  ).then(
    () => true,
    () => false,
  );
  const late = new Promise<boolean>((r) => setTimeout(() => r(false), timeoutMs));
  return Promise.race([all, late]);
}
