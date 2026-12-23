import type { Layout } from '../city/types';
import { apartment } from './aptProps';
import { bldOf, drawnAsLandmark } from './archetypes';
import type { Bld, StreetTest } from './bld';
import type { GeoBuilder } from './builder';
import { streetTest } from './chunks';
import { helipad, roofMechanical, serverRoof, warehouseProps } from './roofProps';
import { roofTopKind } from './roofs';
import { sanggaProps } from './sanggaProps';
import { shopSidesOf, storefront } from './storefronts';
import { tree } from './trees';

const OFFICES = new Set(['officeSlab', 'mediaSlab']);

function lateDetail(g: GeoBuilder, b: Bld, onStreet: StreetTest): void {
  const arch = b.spec.archetype;
  if (drawnAsLandmark(b)) return;
  if ((b.tower || OFFICES.has(arch)) && roofTopKind(b.spec) !== 'wedge') roofMechanical(g, b); // 경사 유리면을 뚫지 않게
  if (arch === 'cylinderTower') helipad(g, b);
  else if (arch === 'apartmentSlab') apartment(g, b);
  else if (arch === 'sangga') sanggaProps(g, b);
  else if (arch === 'warehouse') warehouseProps(g, b);
  else if (arch === 'serverBlock') serverRoof(g, b);
  for (const side of shopSidesOf(b)) storefront(g, b, side, onStreet);
}

// 첫 프레임에 없어도 되는 근경 디테일. 첫 묶음을 줄이려고 skyworks 청크에서 붙인다
export function addLateDetail(
  L: Layout,
  near: (x: number, z: number, part: (g: GeoBuilder) => void) => boolean,
): void {
  const onStreet = streetTest(L.roads);
  for (const raw of L.buildings) {
    if (raw.archetype === 'hillHouse') continue;
    near(raw.x, raw.z, (g) => lateDetail(g, bldOf(raw, onStreet), onStreet));
  }
  for (const s of L.slots) if (s.kind === 'tree') near(s.x, s.z, (g) => tree(g, s));
}
