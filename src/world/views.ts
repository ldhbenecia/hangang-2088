import type { SiteView } from '../core/site';

// 첫 화면은 맨 앞 것이다(앞에 옛 골목, 가운데 덱, 뒤에 타워). 지도에서 잰 실제 자리(m, 시청 기준)에 맞췄다
export const VIEWS: readonly SiteView[] = [
  {
    id: 'overview',
    name: '익선동 위',
    position: { x: 1080, y: 120, z: -960 },
    target: { x: 700, y: 115, z: -300 },
  },
  {
    id: 'gwanghwamun',
    name: '광화문',
    position: { x: -75, y: 75, z: -560 },
    target: { x: -90, y: 50, z: -1065 },
  },
  {
    id: 'palace',
    name: '경복궁',
    position: { x: -60, y: 190, z: -640 },
    target: { x: -85, y: 45, z: -1290 },
  },
  {
    id: 'cityhall',
    name: '시청',
    position: { x: -60, y: 150, z: 420 },
    target: { x: -10, y: 45, z: 0 },
  },
  {
    id: 'jongno',
    name: '종로',
    position: { x: 40, y: 110, z: -420 },
    target: { x: 800, y: 45, z: -440 },
  },
  {
    id: 'myeongdong',
    name: '명동',
    position: { x: 620, y: 190, z: 560 },
    target: { x: 860, y: 50, z: 250 },
  },
  {
    id: 'station',
    name: '서울역',
    position: { x: -300, y: 230, z: 960 },
    target: { x: -620, y: 50, z: 1300 },
  },
  {
    id: 'namsan',
    name: '남산에서',
    position: { x: 960, y: 330, z: 1560 },
    target: { x: 400, y: 80, z: 300 },
  },
  {
    id: 'all',
    name: '전체',
    position: { x: 380, y: 1110, z: 1150 },
    target: { x: 0, y: 40, z: -150 },
  },
];
