import type { PalaceId } from '../../city/types';

export type LandmarkForm =
  | { kind: 'palace'; id: PalaceId; part: 'gate' | 'hall' | 'annex' | 'pavilion' }
  | { kind: 'cityGate' | 'station' | 'newHall' | 'oldHall' | 'ringTower' | 'mast' };

export interface LandmarkSeat {
  name: string;
  form: LandmarkForm;
  h: number; // m, 땅에서 지붕 끝까지. 지도의 높이는 처마까지거나 층수로 어림한 값이라 쓰지 않는다
  anchor?: number; // 윤곽이 부지 전체일 때 형태의 가운데가 될 부분의 OSM 번호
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
]);
