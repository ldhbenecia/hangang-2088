import type { LandmarkId, PalaceId } from '../../city/types';
import type { HeritageKind } from './heritage';

export type LandmarkForm =
  | { kind: 'palace'; id: PalaceId; part: 'gate' | 'hall' | 'annex' | 'pavilion' }
  | { kind: 'cityGate' | 'station' | 'newHall' | 'oldHall' | 'ringTower' | 'mast' }
  | { kind: HeritageKind }
  | { kind: 'old'; id: LandmarkId; scale?: number }; // 옛 도시의 형태. 작게 지어 scale배로 늘린다

export interface LandmarkSeat {
  name: string;
  form: LandmarkForm;
  h: number; // m, 땅에서 지붕 끝까지. 지도의 높이는 처마까지거나 층수로 어림한 값이라 쓰지 않는다
  anchor?: number; // 윤곽이 부지 전체일 때 형태의 가운데가 될 부분의 OSM 번호
  end?: true; // 짧은 변이 정면이다
  terrace?: true; // 비탈에 선 긴 건물. 가장 높은 땅에 맞추고 아래는 기단으로 채운다
  tone?: number; // 표면 색에 곱한다. 옛 형태의 색이 새 세계의 낮에 뜰 때 낮춘다
  podium?: number; // m, 윤곽 안에서 이보다 낮은 부분은 타일의 건물로 남긴다
  face: readonly [number, number]; // 정면이 보는 쪽(x 동쪽, z 남쪽)
}

const SOUTH = [0, 1] as const;

const palace = (
  name: string,
  id: PalaceId,
  part: 'gate' | 'hall' | 'annex' | 'pavilion',
  h: number,
  face: readonly [number, number] = SOUTH,
): LandmarkSeat => ({ name, form: { kind: 'palace', id, part }, h, face });

const EAST = [1, 0] as const;

const heritage = (
  name: string,
  kind: HeritageKind,
  h: number,
  face: readonly [number, number] = SOUTH,
  end?: true,
): LandmarkSeat => ({ name, form: { kind }, h, face, ...(end ? { end } : {}) });

const old = (
  name: string,
  id: LandmarkId,
  h: number,
  face: readonly [number, number],
  scale = 1,
): LandmarkSeat => ({ name, form: { kind: 'old', id, scale }, h, face });

// 옛 도시의 형태를 실제 윤곽에 앉히는 건물. 키는 OSM 번호다
export const LANDMARK_SEATS: ReadonlyMap<number, LandmarkSeat> = new Map([
  [170199440, palace('광화문', 'gwanghwamun', 'gate', 18.4)],
  [1583598361, palace('흥례문', 'heungnyemun', 'gate', 15)],
  [279958876, palace('근정문', 'geunjeongmun', 'gate', 14)],
  [170199428, palace('근정전', 'geunjeongjeon', 'hall', 25.4)],
  [170199423, palace('사정전', 'sajeongjeon', 'hall', 13)],
  [170199477, palace('강녕전', 'gangnyeongjeon', 'hall', 13)],
  [279961704, palace('교태전', 'gyotaejeon', 'hall', 12)],
  [170199467, palace('수정전', 'sujeongjeon', 'annex', 12)],
  [170199469, palace('경회루', 'gyeonghoeru', 'pavilion', 21)],
  [842192001, palace('향원정', 'hyangwonjeong', 'pavilion', 11)],
  [708772637, palace('보신각', 'heungnyemun', 'gate', 13, [-0.7, -0.7])], // 종각 네거리를 보는 2층 누각. 문의 형태를 빌린다
  // 형태는 경복궁의 같은 격 전각에서 빌린다. 높이는 어림한 값이다
  [170199455, palace('돈화문', 'heungnyemun', 'gate', 14)],
  [380863259, palace('인정전', 'geunjeongjeon', 'hall', 19)],
  [787987125, palace('선정전', 'sajeongjeon', 'hall', 10)],
  [380863260, palace('명정전', 'sajeongjeon', 'hall', 11, EAST)],
  [181574577, palace('중화전', 'sajeongjeon', 'hall', 13)],
  [377289797, palace('대한문', 'sajeongjeon', 'hall', 10, EAST)],
  [471352768, palace('우정총국', 'sajeongjeon', 'hall', 8)],
  [279963624, heritage('건춘문', 'wallGate', 12, EAST)],
  [18542359, heritage('영추문', 'wallGate', 12, [-1, 0])],
  [279963625, heritage('신무문', 'wallGate', 12, [0, -1])],
  [170403802, { ...heritage('종묘 정전', 'shrine', 11), terrace: true }],
  [170403828, { ...heritage('종묘 영녕전', 'shrine', 10), terrace: true }],
  [19357693, heritage('석조전', 'stoneHall', 17.5)],
  [210335697, heritage('명동대성당', 'gothic', 46.7, [-0.5, -0.87], true)], // 종탑이 북북서, 둥근 제단이 남남동
  [223418691, heritage('서울성공회교회당', 'romanesque', 27, [-0.92, -0.39], true)],
  [10776430, heritage('독립문', 'arch', 14.3)],
  [223158436, heritage('세종문화회관', 'artsHall', 30, EAST, true)],
  [64989671, { ...old('63빌딩', 'yeouido-gold', 250, [0.6, 0.8]), tone: 0.45 }], // 휘어 좁아지는 쪽이 동쪽이다
  [270596342, old('국회의사당', 'yeouido-assembly', 65, [-0.6, -0.8], 1.6)], // 이 형태는 로컬 -z가 정면이다
  [874639189, old('파크원 타워1', 'yeouido-parc1', 318, SOUTH)],
  [20348235, old('서울올림픽주경기장', 'jamsil-stadium', 45, SOUTH)],
  [10647068, old('동대문디자인플라자', 'dongdaemun-plaza', 29, [-1, 0])],
  [320783808, old('흥인지문', 'heunginjimun', 20, EAST)], // 옹성이 동쪽이다
  [10647050, { name: '숭례문', form: { kind: 'cityGate' }, h: 20, face: SOUTH }],
  [198561926, { name: '서울특별시청', form: { kind: 'newHall' }, h: 43.2, face: SOUTH }],
  [10757525, { name: '서울도서관', form: { kind: 'oldHall' }, h: 30, face: SOUTH }],
  [1206228046, { name: '종로타워', form: { kind: 'ringTower' }, h: 133, face: SOUTH }],
  [
    16474080,
    {
      name: '남산서울타워',
      form: { kind: 'mast' },
      h: 236.7,
      face: SOUTH,
      anchor: 370286010,
      podium: 8,
    },
  ],
  [759569673, { name: '문화역서울284', form: { kind: 'station' }, h: 26, face: [1, 0] }],
]);

// 랜드마크의 부분인데 가운데가 윤곽 밖이거나 이웃 타일에 담겨 윤곽으로는 거를 수 없는 것
export const STRAY_PARTS: ReadonlySet<number> = new Set([
  1203368744, // 종로타워의 기둥 둘
  1203371173,
  1203368740, // 서울도서관의 시계탑과 현관. 가운데가 윤곽의 오목한 자리에 있다
  1275728634,
  19358427, // 석조전의 계단과 박공. 이웃 타일에 있다
  19358511,
  ...Array.from({ length: 16 }, (_, i) => 19360995 + i),
  777660094, // 독립문의 지붕
  270594679, // 국회의사당의 돔 받침, 기둥, 날개. 이웃 타일에 있다
  ...Array.from({ length: 6 }, (_, i) => 608164568 + i),
  608164580,
  ...Array.from({ length: 5 }, (_, i) => 608164586 + i),
  875733799,
  ...Array.from({ length: 4 }, (_, i) => 877104966 + i),
  ...[877366976, 877366977, 877366980, 877366982, 877366983, 877366986],
]);

// 지도에 주택으로만 적힌 종묘의 월랑
export const PALACE_WINGS: ReadonlySet<number> = new Set([
  382428474, 382428476, 382428479, 382428480, 382428481,
]);
