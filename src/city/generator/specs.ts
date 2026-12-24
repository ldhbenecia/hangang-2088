import {
  FLOOR_H,
  aptComplexName,
  computeTiers,
  fictionalName,
  floorsFor,
  type Massing,
} from '../archetypes';
import { TEHERAN, ZONES } from '../districts';
import { closestSegmentT, obbCorners, toLocal } from '../math';
import { nearPlaza } from '../plaza';
import { riverFrame, terrainHeight } from '../river';
import { GridHash } from '../spatial';
import type { Block, BuildingSpec, DistrictZone, LandmarkId, Road, Side, Vec2 } from '../types';
import type { Rng } from '../../core/random';
import { zoneRng, onRange } from './ground';
import type { Lot } from './lotBook';
import { type Draft, draftsFor } from './drafts';
import { draftObb, applyBlockHeightRules } from './heightRules';
import { landmarkName, TOWER_LANDMARKS } from './landmarks';

function sideToward(dx: number, dz: number, rotY: number): Side {
  const l = toLocal(dx, dz, rotY);
  if (Math.abs(l.x) > Math.abs(l.z)) return l.x > 0 ? 'px' : 'nx';
  return l.z > 0 ? 'pz' : 'nz';
}

function nearestRoadSide(
  roads: readonly Road[],
  roadHash: GridHash,
  x: number,
  z: number,
  rotY: number,
  radius: number,
): Side | null {
  let best = Infinity;
  let dir: Vec2 | null = null;
  const p = { x, z };
  const q = { minX: x - radius, minZ: z - radius, maxX: x + radius, maxZ: z + radius };
  for (const id of roadHash.query(q)) {
    const r = roads[id] as Road;
    const t = closestSegmentT(p, r.a, r.b);
    const cx = r.a.x + (r.b.x - r.a.x) * t;
    const cz = r.a.z + (r.b.z - r.a.z) * t;
    const dist = Math.hypot(x - cx, z - cz);
    if (dist < best) {
      best = dist;
      dir = { x: cx - x, z: cz - z };
    }
  }
  return dir ? sideToward(dir.x, dir.z, rotY) : null;
}

function frontSide(
  d: Draft,
  roads: readonly Road[],
  roadHash: GridHash,
  x: number,
  z: number,
  rotY: number,
): Side {
  if (d.archetype === 'pavilion') {
    const c = riverFrame(x).p;
    return sideToward(c.x - x, c.z - z, rotY);
  }
  return (
    nearestRoadSide(roads, roadHash, x, z, rotY, 80) ??
    nearestRoadSide(roads, roadHash, x, z, rotY, 600) ??
    'pz'
  );
}

const STOREFRONT_KINDS = new Set<DistrictZone['kind']>(['core', 'megacore', 'midtown', 'corridor']);

const COMPLEX_SIZE = 4;

// 랜드마크 둘레를 앞마당, 광장, 잔디로 비우는 중심 반경(m). 비운 블록은 open으로 남는다
const LANDMARK_FLOORS: Partial<Record<LandmarkId, number>> = { 'yeouido-gold': 63 }; // 실제 층수 표기

const LANDMARK_YARD: Partial<Record<LandmarkId, number>> = {
  'yeouido-assembly': 130,
  'yeouido-gold': 75, // 동쪽 끝 한강변에 홀로 선다
  'sangam-stadium': 120, // 부지 반대각선 71 + 광장 약 50
  'jamsil-stadium': 120,
};

const prefer = (name: string | undefined, fallback: string): string => name ?? fallback; // 두 인자를 다 평가해 난수를 소비

export function buildSpecs(
  seed: number,
  lots: Lot[],
  blocks: Block[],
  roads: readonly Road[],
  roadHash: GridHash,
): BuildingSpec[] {
  const drafts: Draft[] = [];
  for (const zone of ZONES) {
    const zl = lots.filter((l) => l.zone === zone);
    drafts.push(...draftsFor(zone, zl, zoneRng(seed, `drafts:${zone.id}`)));
  }
  // 구역마다 난수 흐름을 따로 둔다: 한 구역의 필지 수가 바뀌어도 다른 구역의 높이와 세부가 그대로다
  const rngs = new Map<string, Rng>();
  const rngFor = (key: string): Rng => {
    let r = rngs.get(key);
    if (!r) rngs.set(key, (r = zoneRng(seed, key)));
    return r;
  };
  const yards = lots.flatMap((l) => {
    const r = l.landmark ? LANDMARK_YARD[l.landmark.id] : undefined;
    return r === undefined ? [] : [{ x: l.obb.x, z: l.obb.z, r }];
  });
  const open = (d: Draft): boolean =>
    d.landmark === undefined &&
    yards.some((y) => Math.hypot(d.lot.obb.x - y.x, d.lot.obb.z - y.z) < y.r);
  drafts.splice(0, drafts.length, ...drafts.filter((d) => !open(d)));
  applyBlockHeightRules(drafts, (id) => rngFor(`heights:${id}`));

  const aptState = new Map<string, { run: number; seq: number; n: number; dongs: number }>();
  const campusNo = new Map<string, number>();
  return drafts.map((d, id): BuildingSpec => {
    const rng = rngFor(`specs:${d.lot.zone.id}`);
    const { lot } = d;
    const obb = draftObb(d);
    const { x, z, rotY } = obb;
    const baseY = onRange(x, z, Math.hypot(obb.hw, obb.hd))
      ? Math.min(terrainHeight(x, z), ...obbCorners(obb).map((p) => terrainHeight(p.x, p.z)))
      : 0;
    const [floorH, groundFloorH0] = FLOOR_H[d.archetype];
    const piloti = d.archetype === 'apartmentSlab' && rng.chance(0.3);
    const groundFloorH = piloti ? 5 : groundFloorH0;
    if (piloti) d.h = 5 + (Math.round(d.h / floorH) - 1) * floorH;
    const m: Massing = { x, z, w: d.w, d: d.d, h: d.h, rotY, baseY, archetype: d.archetype };
    const tr = computeTiers(m, rng, lot.zone.kind);
    const block = blocks[lot.blockId] as Block;
    block.buildingIds.push(id);

    const tags: BuildingSpec['tags'] = {
      storefront:
        d.archetype === 'sangga' ||
        d.archetype === 'pavilion' ||
        d.archetype === 'hanokRow' ||
        d.archetype === 'showroomBox' ||
        (STOREFRONT_KINDS.has(lot.zone.kind) && rng.chance(0.4)) ||
        (d.archetype === 'hillHouse' && rng.chance(0.1)),
      // 궁궐 외 모든 필지가 이름을 뽑는다: 랜드마크도 난수 흐름을 똑같이 소비해야 시드 결과가 유지된다
      name:
        lot.palace?.name ??
        prefer(lot.plazaWall, landmarkName(lot, fictionalName(rng, d.archetype, lot.zone))),
      ...(lot.palace ? { palacePart: lot.palace.part, palaceId: lot.palace.id } : {}),
    };
    if (lot.zone.kind === 'campus' && !lot.landmark) {
      const n = (campusNo.get(lot.zone.id) ?? 0) + 1;
      campusNo.set(lot.zone.id, n);
      tags.name = `${lot.zone.name} ${n}동`;
    }
    if (d.archetype === 'hillHouse' || d.archetype === 'sangga') {
      if (rng.chance(0.07) && !nearPlaza(x, z)) tags.cross = true; // 난수는 광장 옆에서도 똑같이 소비
    }
    if (d.mega || d.corp) {
      const tower = d.landmark ? TOWER_LANDMARKS[d.landmark] : undefined;
      const corp = d.corp ?? tower?.corp;
      tags.mega = true;
      if (corp) tags.corp = corp;
      else tags.crown = tower?.en ?? d.mega?.en;
      tags.name = lot.landmark?.name ?? tower?.name ?? d.mega?.name ?? tags.name;
    }
    if (d.archetype === 'apartmentSlab') {
      // 같은 묶음의 이웃 슬래브를 COMPLEX_SIZE개씩 단지로: 반포래미안 1단지 101~104동, 반포자이 2단지 …
      const prev = aptState.get(lot.zone.id);
      const run = lot.aptRun ?? -lot.blockId - 1;
      const seq = lot.aptSeq ?? 0;
      const fresh = !prev || prev.run !== run || prev.seq !== seq - 1 || prev.dongs >= COMPLEX_SIZE;
      const cur = fresh
        ? { run, seq, n: (prev?.n ?? 0) + 1, dongs: 1 }
        : { run, seq, n: prev.n, dongs: prev.dongs + 1 };
      aptState.set(lot.zone.id, cur);
      const dong = 100 + cur.dongs;
      tags.complex = aptComplexName(lot.zone.id, lot.zone.name, cur.n);
      tags.dong = dong;
      tags.name = `${tags.complex} ${dong}동`;
    }

    const spec: BuildingSpec = {
      id,
      x,
      z,
      w: d.w,
      d: d.d,
      h: d.h,
      rotY,
      baseY,
      district: lot.zone.kind,
      zoneId: lot.zone.id,
      blockId: lot.blockId,
      archetype: d.archetype,
      floorH,
      groundFloorH,
      floors:
        (lot.landmark && LANDMARK_FLOORS[lot.landmark.id]) ?? floorsFor(d.h, floorH, groundFloorH),
      tiers: tr.tiers,
      spireH: tr.spireH,
      front: frontSide(d, roads, roadHash, x, z, rotY),
      seed: Math.floor(rng.next() * 1e9),
      tags,
    };
    if (d.archetype === 'mediaSlab') {
      const t = closestSegmentT({ x, z }, TEHERAN[0], TEHERAN[1]);
      const qx = TEHERAN[0].x + (TEHERAN[1].x - TEHERAN[0].x) * t;
      const qz = TEHERAN[0].z + (TEHERAN[1].z - TEHERAN[0].z) * t;
      spec.tags.mediaFace = sideToward(qx - x, qz - z, rotY);
    }
    if (d.landmark) spec.tags.landmark = d.landmark;
    if (tr.twin) spec.twin = tr.twin;
    if (tr.skybridge) spec.skybridge = tr.skybridge;
    if (tr.cantilever) spec.cantilever = tr.cantilever;
    return spec;
  });
}
