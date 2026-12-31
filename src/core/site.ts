import type { Vec3 } from '../city/types';

export interface SitePose {
  position: Vec3;
  target: Vec3;
}

export interface SiteView extends SitePose {
  id: string;
  name: string;
}

export interface SiteRoad {
  name: string; // 없으면 ''
  kind: string;
  x: number; // 중심선 위 점
  z: number;
  dirX: number; // 단위 벡터
  dirZ: number;
  width: number; // m
  dist: number; // m, 중심선까지
  oneway: boolean;
}

export interface SiteBuilding {
  id: number;
  name: string;
  kind: string;
  height: number; // m
  baseY: number;
  x: number;
  z: number;
  synthetic: boolean; // 지도에 없어 지어낸 건물
  w: number; // m, 윤곽을 감싸는 상자의 동서 폭
  d: number; // 남북 폭
}

export type SiteHit =
  | { kind: 'building'; id: number; point: Vec3; t: number }
  | { kind: 'ground'; point: Vec3; t: number };

// 지금 세계의 땅과 건물에 묻는 창구. 좌표는 모두 절대 좌표(m, x 동쪽, z 남쪽, y 위)
export interface Site {
  readonly bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  readonly maxHeight: number; // 가장 높은 건물 꼭대기의 절대 높이. 이 위에서는 충돌을 보지 않는다
  readonly maxDistance: number; // m, 카메라가 물러날 수 있는 거리
  readonly start: SitePose;
  readonly views: readonly SiteView[];
  groundHeight(x: number, z: number): number; // 땅과 길의 윗면, 물에서는 수면
  isWater(x: number, z: number): boolean;
  loaded(x: number, z: number): boolean; // 그 자리의 지형과 충돌 자료가 왔는가
  nearestRoad(x: number, z: number, maxDist: number): SiteRoad | null;
  resolve(p: Vec3, margin: number): Vec3 | null; // 건물 밖(지붕 위 포함)으로 민 자리, 겹치지 않으면 null
  raycast(origin: Vec3, dir: Vec3, maxT: number): SiteHit | null; // dir은 단위 벡터
  building(id: number): SiteBuilding | null;
  placeName(x: number, z: number): string; // 없으면 ''
  farLand(): boolean; // 타일 밖의 먼 땅이 화면에 올라왔는가. 받기 전, 받지 못했을 때, ci에서는 false
  progress(): { done: number; total: number }; // 지금 카메라 둘레에 필요한 타일 가운데 온 것
}

// null이면 옛 도시(LAYOUT)다
export let SITE: Site | null = null;

export function setSite(site: Site | null): void {
  SITE = site;
}
