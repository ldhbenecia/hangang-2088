import { createRng, type Rng } from '../core/random';
import { districtAt, riverSignedDistance } from '../city/layout';
import type { DistrictKind, StreetSlot } from '../city/types';
import * as THREE from 'three';
import { UNIT_ICO, type GeoBuilder, type V3 } from './builder';
import { TREE } from './colors';
import { SIDEWALK_H } from './roads';
import { scaleHex } from './params';
import { glow, plain } from './shapes';

const CROWN = ((): THREE.BufferGeometry => {
  const g = UNIT_ICO.clone();
  const p = g.getAttribute('position');
  const n = g.getAttribute('normal');
  for (let i = 0; i < p.count; i++) n.setXYZ(i, p.getX(i), p.getY(i), p.getZ(i)); // 단위 구라 위치가 곧 구면 법선
  return g;
})();

type TreeSpecies = 'ginkgo' | 'plane' | 'cherry';
type TreeBase = 'grate' | 'planter';

const BOULEVARD = new Set<DistrictKind>(['core', 'midtown', 'megacore', 'corridor']);
const PLANTER = new Set<DistrictKind>(['apartment', 'riverside', 'palace']);
const RIVER_BAND = 160; // m, 제방 바깥 이 거리까지는 벚나무 강변길

interface TreePlan {
  species: TreeSpecies;
  base: TreeBase;
}

export function treePlan(district: DistrictKind, riverDist: number, roll: number): TreePlan {
  const base: TreeBase = PLANTER.has(district) ? 'planter' : 'grate';
  if (district === 'riverside' || riverDist < RIVER_BAND)
    return { species: roll < 0.8 ? 'cherry' : 'ginkgo', base };
  if (BOULEVARD.has(district)) return { species: roll < 0.6 ? 'plane' : 'ginkgo', base };
  return { species: roll < 0.75 ? 'ginkgo' : 'plane', base };
}

export function treeAt(s: StreetSlot): TreePlan {
  return treePlan(
    districtAt(s.x, s.z),
    riverSignedDistance(s.x, s.z),
    createRng(s.seed ^ 0x5f3d).next(),
  );
}

type Lobe = readonly [dx: number, dy: number, dz: number, sx: number, sy: number, sz: number];

interface Shape {
  trunkH: number;
  trunkW: number;
  bark: number;
  leaf: number;
  lobes: Lobe[];
}

function shape(species: TreeSpecies, rng: Rng): Shape {
  if (species === 'ginkgo') {
    const h = rng.range(3.6, 4.8);
    const r = rng.range(1.5, 2.0);
    return {
      trunkH: h,
      trunkW: 0.28,
      bark: TREE.ginkgoBark,
      leaf: TREE.ginkgoLeaf,
      lobes: [
        [0, h + r * 0.7, 0, r, r * 1.25, r],
        [0, h + r * 1.75, 0, r * 0.8, r * 1.05, r * 0.8],
        [0, h + r * 2.6, 0, r * 0.5, r * 0.75, r * 0.5],
      ],
    };
  }
  if (species === 'plane') {
    const h = rng.range(3.4, 4.4);
    const r = rng.range(2.6, 3.3);
    const a = rng.range(0, Math.PI * 2);
    const ox = Math.cos(a) * r * 0.55;
    const oz = Math.sin(a) * r * 0.55;
    return {
      trunkH: h,
      trunkW: 0.38,
      bark: TREE.planeBark,
      leaf: TREE.planeLeaf,
      lobes: [
        [0, h + r * 0.75, 0, r, r * 0.8, r],
        [ox, h + r * 0.55, oz, r * 0.72, r * 0.62, r * 0.72],
        [-ox, h + r * 0.95, -oz, r * 0.68, r * 0.6, r * 0.68],
      ],
    };
  }
  const h = rng.range(2.2, 2.9);
  const r = rng.range(2.4, 3.1);
  const a = rng.range(0, Math.PI * 2);
  const ox = Math.cos(a) * r * 0.75;
  const oz = Math.sin(a) * r * 0.75;
  return {
    trunkH: h,
    trunkW: 0.3,
    bark: TREE.cherryBark,
    leaf: TREE.cherryLeaf,
    lobes: [
      [0, h + r * 0.72, 0, r * 0.88, r * 0.74, r * 0.88],
      [ox, h + r * 0.4, oz, r * 0.62, r * 0.52, r * 0.62],
      [-ox, h + r * 0.55, -oz, r * 0.66, r * 0.56, r * 0.66],
    ],
  };
}

function grate(g: GeoBuilder, s: StreetSlot, rng: Rng): void {
  const half = 0.8;
  const y = s.y + 0.045;
  g.box(s.x, s.y - 0.25, s.z, half * 2, 0.29, half * 2, s.rotY, plain(TREE.grate, 0.55));
  if (!rng.chance(0.55)) return;
  const c = Math.cos(s.rotY);
  const sn = Math.sin(s.rotY);
  const P = (lx: number, lz: number, dy = 0): V3 => [
    s.x + c * lx + sn * lz,
    y + dy,
    s.z - sn * lx + c * lz,
  ];
  const ring = glow(TREE.ring, 0.8);
  const w = 0.05;
  const up: V3 = [0, 1, 0];
  for (const [ax, az, bx, bz] of [
    [-half, -half, half, -half],
    [half, -half, half, half],
    [half, half, -half, half],
    [-half, half, -half, -half],
  ] as const) {
    const nx = ax === bx ? Math.sign(ax) : 0;
    const nz = az === bz ? Math.sign(az) : 0;
    g.quad(
      P(ax, az),
      P(ax - nx * w, az - nz * w),
      P(bx - nx * w, bz - nz * w),
      P(bx, bz),
      up,
      [0, 0, 0, 0],
      ring,
    );
  }
  if (!rng.chance(0.5)) return;
  const guard = plain(TREE.guard, 0.4);
  const gh = 1.1;
  const gr = 0.42;
  for (const [lx, lz] of [
    [gr, gr],
    [-gr, gr],
    [-gr, -gr],
    [gr, -gr],
  ] as const) {
    const p = P(lx, lz);
    g.box(p[0], s.y, p[2], 0.05, gh, 0.05, s.rotY, guard);
  }
  const side: V3 = [0, 1, 0];
  g.beam(P(-gr, -gr, gh - 0.04), P(gr, gr, gh - 0.04), 0.04, 0.04, side, guard);
  g.beam(P(gr, -gr, gh - 0.04), P(-gr, gr, gh - 0.04), 0.04, 0.04, side, guard);
}

function planter(g: GeoBuilder, s: StreetSlot, rng: Rng): void {
  const len = rng.range(2.6, 3.6);
  const wid = 1.4;
  const curb = plain(TREE.planterCurb, 0.8);
  g.box(s.x, s.y - 0.25, s.z, len, 0.7, wid, s.rotY, curb);
  const soil = plain(TREE.soil, 0.95);
  g.box(s.x, s.y + 0.44, s.z, len - 0.2, 0.02, wid - 0.2, s.rotY, soil);
  const shrub = plain(scaleHex(TREE.shrub, rng.range(0.85, 1.25)), 0.9);
  const c = Math.cos(s.rotY);
  const sn = Math.sin(s.rotY);
  for (const lx of [-len * 0.3, len * 0.3]) {
    const r = rng.range(0.45, 0.6);
    g.place(
      CROWN,
      s.x + c * lx,
      s.y + 0.5 + r * 0.3,
      s.z - sn * lx,
      r,
      r * 0.6,
      r * 0.9,
      rng.range(0, 6),
      shrub,
    );
  }
}

export function tree(g: GeoBuilder, s: StreetSlot, opts: { base?: boolean } = {}): void {
  const plan = treeAt(s);
  const rng = createRng(s.seed);
  const sh = shape(plan.species, rng);
  const trunk = plain(sh.bark, 0.9);
  const tone = rng.range(0.85, 1.3);
  const top = Math.max(...sh.lobes.map((l) => l[1]));
  g.box(s.x, s.y, s.z, sh.trunkW, sh.trunkH + 0.6, sh.trunkW, s.rotY, trunk);
  for (const [dx, dy, dz, sx, sy, sz] of sh.lobes) {
    g.place(
      CROWN,
      s.x + dx,
      s.y + dy,
      s.z + dz,
      sx,
      sy,
      sz,
      rng.range(0, 6),
      plain(scaleHex(sh.leaf, tone * Math.max(0.65, 1.15 - 0.2 * (top - dy))), 0.9),
    ); // 아래 뭉치일수록 그늘
  }
  if (opts.base === false) return; // 공원 잔디 위 나무
  const base = { ...s, y: s.y + SIDEWALK_H }; // 인도 슬래브 윗면
  if (plan.base === 'planter') planter(g, base, rng);
  else grate(g, base, rng);
}
