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
  { lat: 37.5299, lon: 126.9648, reach: 620, pull: 0.42 }, // 용산역
  { lat: 37.5347, lon: 126.973, reach: 380, pull: 0.25 }, // 삼각지
  { lat: 37.5443, lon: 126.9516, reach: 480, pull: 0.32 }, // 공덕
  { lat: 37.5216, lon: 126.9243, reach: 700, pull: 0.44 }, // 여의도역
  { lat: 37.5198, lon: 126.94, reach: 480, pull: 0.36 }, // 여의도 동쪽 끝
  { lat: 37.5049, lon: 127.005, reach: 480, pull: 0.36 }, // 고속터미널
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
  { name: '용산 아크', form: 'terrace', height: 480, at: [37.5275, 126.9612], w: 220, d: 150 },
  { name: '노들 고리', form: 'ring', height: 190, at: [37.5176, 126.959], w: 330, d: 330 },
];

// 다리 위에서도 이어진 길로 보는 이름: 한강대교와 동작대교. 노들 고리가 이 길에 맞춰 선다
export const CROSSINGS: ReadonlySet<string> = new Set(['양녕로', '동작대로']);

// 튜브의 기둥을 세우지 않는 둘레. 광화문의 문과 월대, 그 앞의 네거리
export const OPEN_VIEWS: readonly { x: number; z: number; r: number }[] = [
  { ...project(37.57515, 126.9769), r: 62 },
];

interface PierSite {
  name: string;
  at: [lat: number, lon: number];
  w: number; // m, 물가를 따라가는 쪽
  d: number;
}

// 물 위에 뜨는 플랫폼의 자리. 다리 사이의 트인 물이다
export const PIER_SITES: readonly PierSite[] = [
  { name: '반포 수상 마당', at: [37.5135, 126.9905], w: 150, d: 70 },
  { name: '이촌 수상 마당', at: [37.5135, 126.9705], w: 130, d: 60 },
  { name: '여의도 수상 마당', at: [37.5285, 126.9395], w: 150, d: 70 },
];
