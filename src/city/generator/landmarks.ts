import { zoneAt, zoneById } from '../districts';
import { LANDMARK_DEFS, LANDMARK_KEEPOUT } from '../landmarks';
import { RIVER_CLEARANCE } from '../constants';
import { highwaySamples } from '../highways';
import { obbCorners, obbOverlap, toWorld, type Obb } from '../math';
import { MOUNTAINS, RIVER, SAETGANG, riverWidthAt, terrainHeight, waterClear } from '../river';
import type {
  Bridge,
  BuildingSpec,
  Highway,
  Landmark,
  LandmarkId,
  LandmarkKind,
  NamedRoad,
  Vec2,
} from '../types';
import { cheongwadaeSite, cityHallSite, plazaSite } from '../plaza';
import { Obstacles, FLAT_GROUND, buildableGround, sidesFlat, PALACE_FRONT } from './ground';
import type { Lot } from './lotBook';

export const landmarkName = (lot: Lot, fiction: string): string => lot.landmark?.name ?? fiction;

export const TOWER_LANDMARKS: Partial<
  Record<LandmarkId, { kind: LandmarkKind; name: string; en: string; corp?: string }>
> = {
  'yongsan-apex': { kind: 'apex', name: '용산 타워', en: 'YONGSAN TOWER' },
  'yeouido-parc1': { kind: 'apex', name: '파크원', en: 'PARC.1' },
  'jamsil-blade': {
    kind: 'supertall',
    name: '롯데월드타워',
    en: 'LOTTE WORLD TOWER',
    corp: '롯데',
  },
};

export function makeLandmarks(
  buildings: readonly BuildingSpec[],
  sites: ReadonlyMap<LandmarkId, Obb>,
): Landmark[] {
  const out: Landmark[] = [];
  const defs = new Map(LANDMARK_DEFS.map((d) => [d.id, d]));
  for (const b of buildings) {
    const id = b.tags.landmark;
    if (!id) continue;
    const meta = defs.get(id) ?? TOWER_LANDMARKS[id];
    if (!meta) continue;
    out.push({
      id,
      name: meta.name,
      kind: meta.kind,
      buildingId: b.id,
      x: b.x,
      z: b.z,
      w: b.w,
      d: b.d,
      rotY: b.rotY,
      h: b.h,
    });
  }
  for (const d of LANDMARK_DEFS) {
    if (d.fallback) continue;
    const at = sites.get(d.id) ?? { x: d.at.x, z: d.at.z };
    out.push({
      id: d.id,
      name: d.name,
      kind: d.kind,
      buildingId: null,
      x: at.x,
      z: at.z,
      w: d.w,
      d: d.d,
      rotY: d.rotY,
      h: d.h,
    });
  }
  const namsan = MOUNTAINS.find((m) => m.id === 'namsan');
  if (namsan) {
    out.push({
      id: 'namsan-mast',
      name: 'N서울타워',
      kind: 'mast',
      buildingId: null,
      x: namsan.peak.x,
      z: namsan.peak.z,
      w: 0,
      d: 0,
      rotY: 0,
      h: 180,
    });
  }
  const palace = zoneById('palace');
  const c = palace.polygon.reduce((a, p) => ({ x: a.x + p.x, z: a.z + p.z }), { x: 0, z: 0 });
  const n = palace.polygon.length;
  out.push({
    id: 'palace',
    name: '경복궁',
    kind: 'palace',
    buildingId: null,
    x: c.x / n,
    z: c.z / n,
    w: 0,
    d: 0,
    rotY: 0,
    h: 18,
  });
  return out;
}

function interiorOpen(o: Obb): boolean {
  for (let i = 0; i < 5; i++) {
    for (let k = 0; k < 3; k++) {
      const l = toWorld((i / 4 - 0.5) * 2 * o.hw, (k / 2 - 0.5) * 2 * o.hd, o.rotY);
      const x = o.x + l.x;
      const z = o.z + l.z;
      const zone = zoneAt(x, z);
      if (zone.kind === 'palace' || !waterClear(x, z, RIVER_CLEARANCE)) return false;
      if (!buildableGround(zone, x, z) || terrainHeight(x, z) > FLAT_GROUND) return false;
    }
  }
  return true;
}

export function landmarkSites(
  named: readonly NamedRoad[],
  highways: readonly Highway[],
  bridges: readonly Bridge[],
): Map<LandmarkId, Obb> {
  const fixed = new Obstacles();
  for (const r of named) {
    for (let i = 0; i < r.points.length - 1; i++) {
      fixed.add(r.points[i] as Vec2, r.points[i + 1] as Vec2, r.width / 2 + 2);
    }
  }
  for (const hw of highways) {
    const s = highwaySamples(hw, 8);
    for (let i = 0; i < s.length - 1; i++)
      fixed.add(s[i] as Vec2, s[i + 1] as Vec2, hw.corridorHalf);
  }
  for (const b of bridges) {
    fixed.add(b.landA, b.landB, b.width / 2 + 3);
    if (b.motif === 'railTruss') continue;
    for (const [land, abut] of [
      [b.landA, b.a],
      [b.landB, b.b],
    ] as const) {
      const dx = land.x - abut.x;
      const dz = land.z - abut.z;
      const len = Math.hypot(dx, dz);
      fixed.add(
        land,
        { x: land.x + (dx / len) * 90, z: land.z + (dz / len) * 90 },
        b.width / 2 + 2,
      );
    }
  }
  const c = RIVER.samples;
  for (let i = 0; i < c.length - 1; i++) {
    const a = c[i] as Vec2;
    const b = c[i + 1] as Vec2;
    fixed.add(a, b, Math.max(riverWidthAt(a.x), riverWidthAt(b.x)) / 2 + RIVER_CLEARANCE);
  }
  const sg = SAETGANG.centerline;
  for (let i = 0; i < sg.length - 1; i++) {
    fixed.add(sg[i] as Vec2, sg[i + 1] as Vec2, SAETGANG.width / 2 + RIVER_CLEARANCE);
  }
  const sites = new Map<LandmarkId, Obb>([
    ['gwanghwamun-plaza', plazaSite()],
    ['cheongwadae', cheongwadaeSite()],
    ['seoul-cityhall', cityHallSite()],
  ]);
  for (const def of LANDMARK_KEEPOUT) {
    const tries: Vec2[] = [def.at];
    for (let r = 10; r <= 150; r += 10) {
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2;
        tries.push({ x: def.at.x + Math.cos(a) * r, z: def.at.z + Math.sin(a) * r });
      }
    }
    for (const p of tries) {
      const o: Obb = { x: p.x, z: p.z, hw: def.w / 2, hd: def.d / 2, rotY: def.rotY };
      const zone = zoneAt(p.x, p.z);
      const pts = [...obbCorners(o), p];
      const lake = def.kind === 'lake';
      if (!lake && (zone.kind === 'riverside' || zone.kind === 'park' || zone.kind === 'palace')) {
        continue;
      }
      if (!lake && pts.some((q) => zoneAt(q.x, q.z).id !== zone.id)) continue;
      if (def.zone && zone.id !== def.zone) continue;
      if (pts.some((q) => !waterClear(q.x, q.z, RIVER_CLEARANCE))) continue;
      if (pts.some((q) => !buildableGround(zone, q.x, q.z))) continue;
      if (!lake && !sidesFlat(obbCorners(o), zone)) continue;
      if (lake && !interiorOpen(o)) continue;
      if (obbOverlap(o, PALACE_FRONT, -1e-6) || fixed.blocked(o)) continue;
      if ([...sites.values()].some((q) => obbOverlap(q, o, 6))) continue;
      sites.set(def.id, o);
      break;
    }
  }
  return sites;
}
