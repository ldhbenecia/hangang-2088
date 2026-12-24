import type { BuildingSpec, Layout, Side } from '../city/types';
import { buildingContaining } from '../city/layout';
import { toLocal } from '../city/math';
import { apartment } from './aptProps';
import { bldOf, drawnAsLandmark } from './archetypes';
import type { Bld, StreetTest } from './bld';
import { UNIT_ICO, type GeoBuilder } from './builder';
import { streetTest } from './chunks';
import { frontFrame, hillPlinth, hillRoof } from './lowRise';
import { seeded01 } from './params';
import { helipad, roofMechanical, serverRoof, warehouseProps } from './roofProps';
import { roofTopKind } from './roofs';
import { sanggaProps } from './sanggaProps';
import { plain, toWorldP } from './shapes';
import { emitStall, stallUse } from './stalls';
import { roundLobby, shopSidesOf, storefront } from './storefronts';
import { tree } from './trees';

const OFFICES = new Set(['officeSlab', 'mediaSlab', 'lowOffice', 'showroomBox', 'gosiwon']);

// 필로티 아래 두 칸
function pilotiStalls(g: GeoBuilder, spec: BuildingSpec): void {
  const t = spec.tiers[0];
  if (!t || hillRoof(spec, hillPlinth(spec, t) <= t.y0 + 0.01).pilotis === 0) return;
  for (const sx of [-0.25, 0.25]) {
    const c = toWorldP(t.x, t.z, spec.rotY, sx * t.w, -t.d * 0.12);
    const roll = seeded01(spec.seed * 7 + sx * 8);
    emitStall(g, stallUse(roll), { ...c, y: t.y0 + 0.04 }, spec.rotY, 1, roll);
  }
}

// 몸통이 잘록한 층(futureForm의 void, overhang)은 공중 정원이다. 아래 단 옥상에 나무를 두른다
function skyGarden(g: GeoBuilder, b: Bld): void {
  const { tiers, rotY, seed } = b.spec;
  for (let i = 1; i < tiers.length; i++) {
    const t = tiers[i];
    const below = tiers[i - 1];
    if (!t || !below || t.shape === 'cylinder' || t.w * t.d > below.w * below.d * 0.62) continue;
    if (Math.min(below.w, below.d) < 14) continue;
    for (let k = 0; k < 6; k++) {
      const side = k % 2 ? 1 : -1;
      const u = (Math.floor(k / 2) - 1) * below.w * 0.32;
      const v = side * (below.d / 2 - 2.2);
      const p = toWorldP(below.x, below.z, rotY, u, v);
      const l = toLocal(p.x - t.x, p.z - t.z, rotY);
      if (Math.abs(l.x) < t.w / 2 + 1.6 && Math.abs(l.z) < t.d / 2 + 1.6) continue;
      const r = 1.3 + 0.7 * seeded01(seed + 641 + k + i * 7);
      g.box(p.x, below.y1, p.z, 0.25, 1.8, 0.25, rotY, plain(0x2c2018, 0.9));
      g.place(
        UNIT_ICO,
        p.x,
        below.y1 + 1.6 + r * 0.7,
        p.z,
        r,
        r * 0.9,
        r,
        k,
        plain(0x24381e, 0.95),
      );
    }
  }
}

// 벽 앞 1.4 m가 비어 있어 골목에서 보이는가
function wallOpen(L: Layout, b: Bld, side: Side): boolean {
  const t = b.spec.tiers[0];
  if (!t) return false;
  const f = frontFrame(b.spec, t, side);
  let free = 0;
  for (const k of [-0.35, 0, 0.35]) {
    const a = k * f.width;
    const x = f.mid.x + f.along.x * a + f.out.x * 1.4;
    const z = f.mid.z + f.along.z * a + f.out.z * 1.4;
    if (buildingContaining(L, x, t.y0 + 4, z) === null) free++;
  }
  return free >= 2;
}

// 간판이 붙는 벽: 정면의 반대쪽과 길에 가까운 면(neon/wallSigns.ts shopFaces와 같은 규칙)
function signWall(b: Bld, side: Side, onStreet: StreetTest): boolean {
  const t = b.spec.tiers[0];
  if (!t || side.slice(1) === b.spec.front.slice(1)) return true;
  const f = frontFrame(b.spec, t, side);
  return [2, 4, 6].some((o) => onStreet(f.mid.x + f.out.x * o, f.mid.z + f.out.z * o));
}

function lateDetail(L: Layout, g: GeoBuilder, b: Bld, onStreet: StreetTest): void {
  const arch = b.spec.archetype;
  if (drawnAsLandmark(b)) return;
  if ((b.tower || OFFICES.has(arch)) && roofTopKind(b.spec) !== 'wedge') roofMechanical(g, b); // 경사 유리면을 뚫지 않게
  skyGarden(g, b);
  if (arch === 'cylinderTower') helipad(g, b);
  else if (arch === 'apartmentSlab') apartment(g, b);
  else if (arch === 'sangga') {
    const shops = shopSidesOf(b);
    sanggaProps(
      g,
      b,
      (side) => !shops.has(side) && wallOpen(L, b, side),
      (side) => signWall(b, side, onStreet),
    );
  } else if (arch === 'warehouse') warehouseProps(g, b);
  else if (arch === 'serverBlock') serverRoof(g, b);
  for (const side of shopSidesOf(b)) storefront(g, b, side, onStreet);
  roundLobby(g, b);
}

// 첫 프레임에 없어도 되는 근경 디테일. 첫 묶음을 줄이려고 skyworks 청크에서 붙인다
export function addLateDetail(
  L: Layout,
  near: (x: number, z: number, part: (g: GeoBuilder) => void) => boolean,
): void {
  const onStreet = streetTest(L.roads);
  for (const raw of L.buildings) {
    if (raw.archetype === 'hillHouse') {
      near(raw.x, raw.z, (g) => pilotiStalls(g, bldOf(raw).spec));
      continue;
    }
    near(raw.x, raw.z, (g) => lateDetail(L, g, bldOf(raw, onStreet), onStreet));
  }
  for (const s of L.slots) if (s.kind === 'tree') near(s.x, s.z, (g) => tree(g, s));
}
