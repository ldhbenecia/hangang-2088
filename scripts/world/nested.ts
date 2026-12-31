import { BuildingKind, HeightSource } from '../../src/world/format/kinds';
import type { Point2 } from './clip';
import { SpatialGrid, contains, ringDistance } from './polygon';

const UNIT_PER_M = 32;
const ROOF_FACES = 3; // 지붕면을 이만큼 나눠 그렸으면
const ROOF_SHARE = 0.5; // 넓이의 이만큼을 덮으면 기와지붕 건물이다
const TOWER = 30; // m
const COMPOUND = 3; // 집 여러 채를 품은 전통 건물은 담이나 터의 윤곽이다

export interface Outline {
  rings: readonly (readonly Point2[])[];
  part: boolean;
  hasParts: boolean;
  area: number; // m²
  cx: number;
  cz: number;
  kind: number;
  height: number;
  source: number;
  tags: Readonly<Record<string, string>>;
}

export type Nesting<T> = ReadonlyMap<T, readonly T[]>;

// 건물마다 그 안에 통째로 든 건물들
export function nestingOf<T extends Outline>(buildings: readonly T[]): Nesting<T> {
  const centres = new SpatialGrid<T>(64 * UNIT_PER_M);
  const solids = buildings.filter((b) => !b.part && b.rings[0]);
  for (const b of solids) centres.add(b, b.cx, b.cz, b.cx, b.cz);
  const order = new Map(solids.map((b, i) => [b, i]));
  const inside = (ring: readonly Point2[], [x, z]: Point2) =>
    contains(ring, x, z) || ringDistance(ring, x, z) < UNIT_PER_M;
  const out = new Map<T, T[]>();
  solids.forEach((outer, i) => {
    const ring = outer.rings[0] ?? [];
    let [x0, z0, x1, z1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, z] of ring) {
      [x0, x1] = [Math.min(x0, x), Math.max(x1, x)];
      [z0, z1] = [Math.min(z0, z), Math.max(z1, z)];
    }
    const found = new Set<T>();
    centres.some(x0, z0, x1, z1, (b) => {
      const smaller = b.area < outer.area || (b.area === outer.area && (order.get(b) ?? 0) > i);
      if (b !== outer && smaller && (b.rings[0] ?? []).every((p) => inside(ring, p))) found.add(b);
      return false;
    });
    if (found.size) out.set(outer, [...found]);
  });
  return out;
}

export const isTiledRoof = (outer: Outline, inner: readonly Outline[]): boolean => {
  const faces = inner.filter((b) => b.kind === BuildingKind.canopy);
  const covered = faces.reduce((sum, b) => sum + b.area, 0);
  return faces.length >= ROOF_FACES && covered >= outer.area * ROOF_SHARE;
};

// 높이를 아는 탑이 위에 선 바깥 윤곽. 추정한 높이 대신 밑층으로 본다
export const isPodium = (outer: Outline, inner: readonly Outline[]): boolean =>
  outer.source === HeightSource.estimated &&
  inner.some((b) => b.source !== HeightSource.estimated && b.height >= TOWER);

// 높이를 정한 뒤 겹쳐 그리지 않을 건물
export function hiddenOf<T extends Outline>(nesting: Nesting<T>): Set<T> {
  const hidden = new Set<T>();
  for (const [outer, inner] of nesting) {
    const houses = inner.filter((b) => b.kind !== BuildingKind.canopy);
    const wall =
      outer.kind === BuildingKind.traditional &&
      outer.source === HeightSource.estimated &&
      houses.length >= COMPOUND;
    if (wall) {
      hidden.add(outer);
      continue;
    }
    if (outer.hasParts) continue;
    for (const b of inner) {
      const face = b.kind === BuildingKind.canopy && b.tags.height === undefined;
      if (face || b.height <= outer.height) hidden.add(b);
    }
  }
  return hidden;
}
