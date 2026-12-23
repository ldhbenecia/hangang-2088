import { NEON } from '../core/palette';
import { createRng } from '../core/random';
import { districtAt, isUnbuilt } from '../city/layout';
import { closestSegmentPoint } from '../city/math';
import { GridHash, segmentBounds } from '../city/spatial';
import type { DistrictKind, Layout } from '../city/types';
import { SIDEWALK_H } from './roads';
import { Kit, METAL, glow, plain } from './streetKit';
import type { NearItem } from './streetNear';

// 가로등의 기둥과 팔, 등은 neon/street.ts가 어디서나 같은 형태로 그린다. 여기서는 가까운 것에만 구역별 받침과 부착물을 입힌다
export type LampStyle = 'smart' | 'classic' | 'banner' | 'home' | 'works';

const STYLE: Readonly<Partial<Record<DistrictKind, LampStyle>>> = {
  core: 'smart',
  megacore: 'smart',
  corridor: 'smart',
  midtown: 'smart',
  showroom: 'smart',
  campus: 'home',
  apartment: 'home',
  riverside: 'home',
  oldtown: 'classic',
  palace: 'classic',
  park: 'classic',
  hillside: 'classic',
  sangga: 'banner',
  nightlife: 'banner',
  brick: 'banner',
  industrial: 'works',
  datacenter: 'works',
};

export const lampStyle = (kind: DistrictKind): LampStyle => STYLE[kind] ?? 'smart';

const SILVER = plain(0x565c60, 0.35);
const IRON = plain(0x16241e, 0.5); // 짙은 녹색 주물
const DARK = plain(0x14181b, 0.4);

function footing(K: Kit, st: typeof METAL): void {
  K.box(0, -0.2, 0, 0.46, 0.25, 0.46, plain(0x4a4c4c, 0.9));
  K.post(0, 0.05, 0, 0.17, 0.17, 0.04, 8, st);
  for (const [x, z] of [
    [-0.17, -0.17],
    [0.17, -0.17],
    [0.17, 0.17],
    [-0.17, 0.17],
  ] as const)
    K.box(x, 0.05, z, 0.05, 0.05, 0.05, SILVER); // 앵커 볼트
}

const EMIT: Readonly<Record<LampStyle, (K: Kit, rng: ReturnType<typeof createRng>) => void>> = {
  // 새 업무 지구: 센서와 충전 단자를 품은 네모 기둥
  smart(K, rng) {
    footing(K, SILVER);
    K.box(0, 0.05, 0, 0.26, 3.1, 0.26, SILVER);
    K.box(0, 3.15, 0, 0.2, 0.05, 0.2, DARK);
    K.box(0, 3.2, 0, 0.27, 0.05, 0.27, glow(NEON.neonTeal.hex, 0.7));
    K.panel(0, 1.3, -0.133, 0.18, 0.55, DARK);
    K.panel(0, 1.52, -0.136, 0.14, 0.28, glow(NEON.neonCyan.hex, 0.6));
    K.panel(0, 1.36, -0.136, 0.08, 0.08, glow(NEON.neonAmber.hex, 0.6)); // 충전 단자
    K.post(0, 5.2, 0, 0.15, 0.15, 0.16, 8, DARK);
    if (rng.chance(0.6)) {
      K.box(-0.32, 5.24, 0, 0.5, 0.05, 0.05, METAL);
      K.post(-0.55, 5.06, 0, 0.09, 0.09, 0.18, 8, SILVER); // 카메라
    }
  },
  // 오래된 도심: 마디가 있는 주물 기둥과 보도 쪽 등롱
  classic(K) {
    footing(K, IRON);
    K.post(0, 0.09, 0, 0.17, 0.13, 0.5, 8, IRON);
    K.post(0, 0.59, 0, 0.16, 0.16, 0.06, 8, IRON);
    K.post(0, 0.65, 0, 0.115, 0.1, 2.3, 8, IRON);
    for (const y of [2.95, 3.9]) K.post(0, y, 0, 0.14, 0.14, 0.07, 8, IRON);
    K.box(-0.32, 3.72, 0, 0.56, 0.05, 0.05, IRON);
    K.box(-0.5, 3.22, 0, 0.26, 0.4, 0.26, glow(NEON.windowWarm.hex, 0.8));
    for (const y of [3.18, 3.62]) K.box(-0.5, y, 0, 0.34, 0.05, 0.34, IRON);
  },
  // 번화가: 색 현수기와 분전함
  banner(K, rng) {
    footing(K, METAL);
    K.post(0, 0.09, 0, 0.14, 0.125, 1.2, 8, METAL);
    const cloth = plain(rng.pick([0x9a2c34, 0x1f6a66, 0x2c4a86, 0xa86a1c]), 0.8);
    for (const y of [3.3, 4.75]) K.box(0, y, 0, 0.05, 0.04, 1.4, METAL);
    for (const z of [-0.4, 0.4]) K.box(0, 3.36, z, 0.025, 1.36, 0.52, cloth);
    if (rng.chance(0.5)) {
      K.box(-0.24, 0.9, 0, 0.2, 0.6, 0.34, plain(0x5c6460, 0.6));
      K.box(-0.24, 1.5, 0, 0.24, 0.03, 0.38, METAL);
    }
  },
  // 주거지: 보도 쪽으로 낮은 등 하나 더
  home(K) {
    footing(K, METAL);
    K.post(0, 0.09, 0, 0.13, 0.115, 0.9, 8, METAL);
    K.box(-0.45, 4.3, 0, 0.8, 0.05, 0.06, METAL);
    K.box(-0.75, 4.2, 0, 0.42, 0.08, 0.2, DARK);
    K.box(-0.75, 4.17, 0, 0.36, 0.03, 0.15, glow(NEON.windowWarm.hex, 1.0));
  },
  // 공장과 데이터센터: 충돌 주의 띠와 배관
  works(K) {
    footing(K, SILVER);
    for (let k = 0; k < 6; k++)
      K.post(0, 0.3 + k * 0.17, 0, 0.12, 0.12, 0.17, 8, k % 2 ? DARK : plain(0x9a7412, 0.7));
    K.box(0, 1.6, 0.16, 0.24, 0.42, 0.14, plain(0x5c6460, 0.6));
    K.box(0, 2.02, 0.13, 0.05, 3.4, 0.05, SILVER);
  },
};

const ROAD_REACH = 30; // m, 가장 넓은 도로의 반폭과 보도 폭보다 넉넉하게

// 자리와 방향은 neon/streetPlan.ts와 같다(테스트가 확인). 슬롯의 rotY는 도로 방향일 뿐 어느 쪽 보도인지는 모른다
export function lampDetails(L: Layout): NearItem[] {
  const roads = L.roads.filter((r) => r.kind !== 'stair');
  const grid = new GridHash(32);
  roads.forEach((r, id) => grid.insert(id, segmentBounds(r.a, r.b, ROAD_REACH)));
  const armYaw = (x: number, z: number, along: number): number => {
    let best = Infinity;
    let yaw = along - Math.PI / 2;
    for (const id of grid.query({ minX: x, minZ: z, maxX: x, maxZ: z })) {
      const r = roads[id];
      if (!r) continue;
      const p = closestSegmentPoint({ x, z }, r.a, r.b);
      if (p.d - r.width / 2 >= best) continue;
      best = p.d - r.width / 2;
      if (p.d > 0.3) yaw = Math.atan2(z - p.z, p.x - x);
    }
    return yaw;
  };
  return L.slots
    .filter((s) => s.kind === 'streetLight')
    .map((s) => {
      const kind = districtAt(s.x, s.z);
      const spot = { x: s.x, y: s.y + SIDEWALK_H, z: s.z, yaw: armYaw(s.x, s.z, s.rotY) }; // 로컬 +x가 차도 쪽
      const style = isUnbuilt(kind) ? 'classic' : lampStyle(kind);
      return { ...spot, emit: (g) => EMIT[style](new Kit(g, spot), createRng(s.seed)) };
    });
}
