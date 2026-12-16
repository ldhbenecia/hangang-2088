import type { DistrictKind } from './types';

export type BaseKind =
  | 'core'
  | 'midtown'
  | 'sangga'
  | 'hillside'
  | 'apartment'
  | 'industrial'
  | 'riverside'
  | 'palace'
  | 'park';

// Record는 tsc가 빠진 종류를 잡게 하고, 조회는 Map으로 해 __proto__ 같은 키가 프로토타입에 닿지 않게 한다
const TABLE: Record<DistrictKind, BaseKind> = {
  core: 'core',
  midtown: 'midtown',
  sangga: 'sangga',
  hillside: 'hillside',
  apartment: 'apartment',
  industrial: 'industrial',
  riverside: 'riverside',
  megacore: 'core',
  corridor: 'core',
  oldtown: 'sangga',
  brick: 'sangga',
  nightlife: 'sangga',
  showroom: 'sangga',
  campus: 'midtown',
  datacenter: 'industrial',
  palace: 'palace',
  park: 'park',
};

const BASE = new Map<string, BaseKind>(Object.entries(TABLE));

// 표에 없는 종류는 midtown으로 떨어져 렌더러가 새 데이터에서 깨지지 않는다
export function baseKind(kind: DistrictKind): BaseKind {
  return BASE.get(kind) ?? 'midtown';
}

export function baseKindOf(kind: string): BaseKind | undefined {
  return BASE.get(kind);
}

export function isUnbuilt(kind: DistrictKind): boolean {
  return kind === 'park' || kind === 'palace';
}
