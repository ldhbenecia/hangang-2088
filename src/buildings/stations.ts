import { zoneAt } from '../city/layout';

// 구역 id별 실제 역 이름. 입구를 서쪽부터 차례로 붙이므로 동서로 늘어선 역은 서쪽부터 적는다
export const ZONE_STATIONS: Readonly<Record<string, readonly string[]>> = {
  namsan: ['회현역', '명동역'],
  palace: ['경복궁역', '안국역'],
  bugak: ['독립문역', '경복궁역'],
  dongdaemun: ['동대문역사문화공원역', '동대문역'],
  jongno: ['광화문역', '시청역', '종각역', '종로3가역'],
  'apt-ichon': ['이촌역', '서빙고역'],
  itaewon: ['녹사평역', '이태원역', '한강진역'],
  mapo: ['애오개역', '공덕역', '마포역'],
  yongsan: ['서울역', '삼각지역', '신용산역', '용산역'],
  hongdae: ['합정역', '홍대입구역', '상수역'],
  seongsu: ['서울숲역', '뚝섬역', '성수역'],
  'apt-gwangjin': ['건대입구역', '구의역', '광나루역'],
  wangsimni: ['옥수역', '행당역', '왕십리역'],
  seodaemun: ['신촌역', '이대역', '서대문역'],
  seongbuk: ['한성대입구역', '성신여대입구역'],
  'dongdaemun-gu': ['제기동역', '청량리역', '회기역'],
  sangam: ['디지털미디어시티역', '월드컵경기장역'],
  'fill-north': ['아현역', '충정로역', '신당역'],
  'yeouido-west': ['국회의사당역'],
  'yeouido-park': ['여의도역'],
  yeouido: ['여의도역', '여의나루역', '샛강역'],
  'apt-banpo': ['고속터미널역', '신반포역', '반포역'],
  'apt-apgu': ['신사역', '압구정역'],
  'apt-jamsil': ['잠실새내역', '잠실나루역'],
  cheongdam: ['압구정로데오역', '강남구청역', '청담역'],
  gangnam: ['강남역', '역삼역', '선릉역', '삼성역', '신논현역'],
  jamsil: ['잠실역', '석촌역', '종합운동장역'],
  gwanaksan: ['서울대입구역'],
  dongjak: ['노량진역', '노들역', '동작역'],
  'gwanak-campus': ['서울대입구역', '낙성대역'],
  gwanak: ['신림역', '봉천역'],
  guro: ['구로역', '구로디지털단지역', '대림역'],
  yangcheon: ['목동역', '오목교역'],
  gangdong: ['천호역', '강동역', '고덕역'],
  seocho: ['교대역', '서초역', '양재역'],
  yeongdeungpo: ['당산역', '영등포구청역', '영등포역'],
  'fill-south': ['이수역', '사당역', '논현역'],
  botanic: ['마곡나루역'],
  magok: ['발산역', '마곡역'],
  gangseo: ['송정역', '공항시장역'],
};

const FALLBACK = '여의나루역';
const NEAR = 600; // m, 역이 없는 구역(한강공원 등)은 이 안의 가장 가까운 입구 이름을 빌린다

interface Placed {
  x: number;
  z: number;
}

// 입구를 구역별로 모아 서쪽부터 역 목록을 돌려 붙인다. 순수 함수, 입력 순서와 같은 길이를 낸다
export function nameEntrances(points: readonly Placed[]): string[] {
  const zone = points.map((p) => zoneAt(p.x, p.z).id);
  const byZone = new Map<string, number[]>();
  points.forEach((_, i) => {
    const id = zone[i] ?? '';
    if (!ZONE_STATIONS[id]) return;
    const list = byZone.get(id) ?? [];
    list.push(i);
    byZone.set(id, list);
  });
  const out: (string | null)[] = points.map(() => null);
  for (const [id, idx] of byZone) {
    const names = ZONE_STATIONS[id] ?? [];
    idx.sort((a, b) => (points[a]?.x ?? 0) - (points[b]?.x ?? 0));
    idx.forEach((i, k) => (out[i] = names[k % names.length] ?? FALLBACK));
  }
  return points.map((p, i) => out[i] ?? nearestName(p, points, out) ?? FALLBACK);
}

function nearestName(
  p: Placed,
  points: readonly Placed[],
  names: readonly (string | null)[],
): string | null {
  let best: string | null = null;
  let bestD = NEAR;
  points.forEach((q, i) => {
    const n = names[i];
    if (!n) return;
    const d = Math.hypot(q.x - p.x, q.z - p.z);
    if (d < bestD) {
      bestD = d;
      best = n;
    }
  });
  return best;
}
