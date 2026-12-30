import type { PalaceId } from '../../city/types';

export type LandmarkForm =
  | { kind: 'palace'; id: PalaceId; part: 'gate' | 'hall' | 'annex' | 'pavilion' }
  | { kind: 'cityGate' | 'station' | 'newHall' | 'oldHall' };

export interface LandmarkSeat {
  name: string;
  form: LandmarkForm;
  h: number; // m, 땅에서 지붕 끝까지. 지도의 높이는 처마까지거나 층수로 어림한 값이라 쓰지 않는다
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
  [759569673, { name: '문화역서울284', form: { kind: 'station' }, h: 26, face: [1, 0] }],
]);
