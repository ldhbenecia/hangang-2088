import { project } from '../format/projection';
import type { ArcForm } from './plan';

// 굽는 단계에서만 읽는 도시계획 표다. 자리는 위경도로 적고 블록은 자료에서 찾는다
interface Centre {
  lat: number;
  lon: number;
  reach: number; // m
  pull: number; // -1..1, 블록 점수에 더한다. 음수면 옛 골목을 지킨다
}

const CENTRES: readonly Centre[] = [
  { lat: 37.5663, lon: 126.983, reach: 620, pull: 0.42 }, // 을지로입구
  { lat: 37.5702, lon: 126.9815, reach: 420, pull: 0.34 }, // 종각
  { lat: 37.5563, lon: 126.9745, reach: 520, pull: 0.42 }, // 서울역 앞
  { lat: 37.5605, lon: 126.968, reach: 420, pull: 0.2 }, // 서소문
  { lat: 37.566, lon: 126.998, reach: 330, pull: 0.3 }, // 을지로4가
  { lat: 37.5637, lon: 126.985, reach: 230, pull: -0.45 }, // 명동: 낮은 네온 골목으로 남긴다
  { lat: 37.5673, lon: 126.9915, reach: 330, pull: -0.3 }, // 을지로3가 공구 골목
  { lat: 37.5732, lon: 126.989, reach: 330, pull: -0.4 }, // 익선동
];

export function centrePull(x: number, z: number): number {
  let up = 0;
  let down = 0;
  for (const c of CENTRES) {
    const p = project(c.lat, c.lon);
    const d = Math.hypot(x - p.x, z - p.z) / c.reach;
    const pull = c.pull * Math.exp(-d * d);
    up = Math.max(up, pull);
    down = Math.min(down, pull);
  }
  return up + down;
}

export interface ArcSite {
  name: string;
  form: ArcForm;
  height: number; // m
  at: [lat: number, lon: number];
  to?: [lat: number, lon: number]; // 긴 축의 다른 끝. 없으면 가까운 큰길의 방향을 따른다
  w: number; // m, 큰길을 따라가는 쪽. to가 있으면 두 점 사이의 거리
  d: number;
}

export const ARC_SITES: readonly ArcSite[] = [
  {
    name: '세운 아크',
    form: 'spine',
    height: 170,
    at: [37.5686, 126.995],
    to: [37.5614, 126.9949],
    w: 0,
    d: 52,
  },
  { name: '을지 아크', form: 'terrace', height: 430, at: [37.5669, 126.9853], w: 190, d: 130 },
  { name: '서울역 고리', form: 'ring', height: 210, at: [37.5556, 126.9726], w: 330, d: 330 },
  { name: '종로 게이트', form: 'bridge', height: 320, at: [37.57022, 126.98605], w: 56, d: 170 },
  { name: '남산 스파이어', form: 'spire', height: 330, at: [37.55117, 126.98822], w: 60, d: 60 },
];
