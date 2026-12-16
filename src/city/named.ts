import { TEHERAN } from './districts';
import { JONGNO_X0, SAJIK, SEJONG, sajikPoints, sejongPoints } from './plaza';
import type { Bridge, NamedRoad, Vec2 } from './types';

function landing(bridges: readonly Bridge[], id: string, side: 'north' | 'south'): Vec2 {
  const br = bridges.find((b) => b.id === id);
  if (!br) throw new Error(`named road needs bridge ${id}`);
  return side === 'north' ? { ...br.landA } : { ...br.landB };
}

export function makeNamedRoads(bridges: readonly Bridge[]): NamedRoad[] {
  const seoulStation = { x: -480, z: -520 }; // 실제 투영(-282, -456)은 남산 위라 비탈 아래로 옮겼다
  return [
    { id: 'rd-sejong', name: '세종대로', width: SEJONG.width, points: sejongPoints(seoulStation) },
    { id: 'rd-sajik', name: '사직로', width: SAJIK.width, points: sajikPoints() },
    {
      id: 'rd-jongno',
      name: '종로',
      width: 30,
      points: [
        { x: JONGNO_X0, z: -690 },
        { x: 290, z: -640 },
      ],
    },
    {
      id: 'rd-hangang',
      name: '한강대로',
      width: 40,
      points: [seoulStation, landing(bridges, 'br-hangang', 'north')],
    },
    {
      id: 'rd-mapo',
      name: '마포대로',
      width: 36,
      points: [landing(bridges, 'br-mapo', 'north'), { x: -573, z: -300 }, seoulStation],
    },
    {
      id: 'rd-yanghwa',
      name: '양화로',
      width: 30,
      points: [landing(bridges, 'br-yanghwa', 'north'), { x: -985, z: -481 }, { x: -800, z: -640 }],
    },
    {
      id: 'rd-gangnam',
      name: '강남대로',
      width: 50,
      points: [landing(bridges, 'br-dongho', 'south'), TEHERAN[0], { x: 600, z: 1250 }], // 한남대교가 없어 동호대교 남단에서 시작
    },
    { id: 'rd-teheran', name: '테헤란로', width: 50, points: [TEHERAN[0], TEHERAN[1]] },
    {
      id: 'rd-yeongdong',
      name: '영동대로',
      width: 50,
      points: [landing(bridges, 'br-cheongdam', 'south'), TEHERAN[1], { x: 1100, z: 800 }], // 영동대교가 없어 청담대교 남단에서 시작
    },
    {
      id: 'rd-banpo',
      name: '반포대로',
      width: 40,
      points: [landing(bridges, 'br-banpo', 'south'), { x: 60, z: 900 }],
    },
    {
      id: 'rd-olympic-ro',
      name: '올림픽로',
      width: 40,
      points: [
        { x: 1300, z: 400 },
        { x: 1990, z: 400 },
      ],
    },
  ];
}
