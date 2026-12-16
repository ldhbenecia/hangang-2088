import type { Rng } from '../../core/random';
import { ZONES, zoneAt, zoneBank } from '../districts';
import { SIDEWALK } from '../constants';
import { toLocal, toWorld, type Obb } from '../math';
import type { Block, Bridge, DistrictZone, LandmarkId, Vec2 } from '../types';
import { MEGA } from './megaPlan';
import { zoneRng, Obstacles, gridToWorld, gridRange, hasGrid } from './ground';
import { type Lot, LotBook } from './lotBook';
import { SANGGA_ALLEY, lotGrid, bestLotRect, fitBlockToLots } from './lotGrid';
import {
  placeLandmarks,
  plazaWalls,
  towerField,
  bankRows,
  palaceHalls,
  mediaRow,
  riversidePavilions,
} from './singleLots';

export interface LotsResult {
  lots: Lot[];
  blocks: Block[];
  alleys: { a: Vec2; b: Vec2; zone: DistrictZone }[];
}

function gridLots(book: LotBook, zone: DistrictZone, rng: Rng): void {
  const { u0, u1, v0, v1 } = gridRange(zone);
  const P = zone.roadPitch;
  const Q = zone.roadPitchV;
  const walk = SIDEWALK[zone.kind] ?? 3;
  const bw = P - zone.roadWidth;
  const bd = Q - zone.roadWidth;
  for (let i = Math.floor(u0 / P); i < Math.ceil(u1 / P); i++) {
    for (let j = Math.floor(v0 / Q); j < Math.ceil(v1 / Q); j++) {
      const c = gridToWorld(zone, (i + 0.5) * P, (j + 0.5) * Q);
      if (zoneAt(c.x, c.z).id !== zone.id) continue;
      const block: Block = {
        id: book.blocks.length,
        zoneId: zone.id,
        district: zone.kind,
        x: c.x,
        z: c.z,
        w: bw,
        d: bd,
        rotY: zone.gridAngle,
        buildingIds: [],
      };
      const before = book.lots.length;
      const dense = zone.kind === 'megacore';
      const grid = lotGrid(dense ? 'coreDense' : zone.kind, bw - 2 * walk, bd - 2 * walk, rng);
      const cand = new Map<string, Obb>();
      for (const g of grid) {
        const off = toWorld(g.u, g.v, zone.gridAngle);
        const obb: Obb = {
          x: c.x + off.x,
          z: c.z + off.z,
          hw: g.w / 2,
          hd: g.d / 2,
          rotY: zone.gridAngle,
        };
        if (book.accept(obb, zone)) cand.set(`${g.i},${g.j}`, obb);
      }
      for (const g of bestLotRect(grid, cand, (r) => book.clear(c, r, zone.gridAngle))) {
        const obb = cand.get(`${g.i},${g.j}`) as Obb;
        book.addLot({ obb, zone, blockId: block.id });
      }
      if (book.lots.length > before) {
        fitBlockToLots(block, book.lots.slice(before));
        book.blocks.push(block);
        const fit = toLocal(block.x - c.x, block.z - c.z, zone.gridAngle);
        const alleyed = zone.kind === 'sangga' || zone.kind === 'nightlife';
        if (alleyed && Math.abs(fit.z) + SANGGA_ALLEY / 2 < block.d / 2) {
          const a = toWorld(fit.x - block.w / 2, 0, zone.gridAngle);
          const b = toWorld(fit.x + block.w / 2, 0, zone.gridAngle);
          book.alleys.push({
            a: { x: c.x + a.x, z: c.z + a.z },
            b: { x: c.x + b.x, z: c.z + b.z },
            zone,
          });
        }
      }
    }
  }
}

export function buildLots(
  seed: number,
  obstacles: Obstacles,
  bridges: readonly Bridge[],
  sites: ReadonlyMap<LandmarkId, Obb>,
  open: readonly Obb[] = [],
): LotsResult {
  const book = new LotBook(obstacles, [...sites.values()], open);
  placeLandmarks(book, sites);
  plazaWalls(book);
  for (const zone of ZONES) {
    if (!hasGrid(zone)) continue;
    const rng = zoneRng(seed, `lots:${zone.id}`);
    const mega = MEGA[zone.id];
    if (mega) {
      towerField(book, zone, mega, zoneRng(seed, `towers:${zone.id}`));
      continue;
    }
    if (zone.kind === 'palace') {
      palaceHalls(book, zone);
      continue;
    }
    if (zone.kind === 'corridor') mediaRow(book, zone, rng);
    const bank = zoneBank(zone.id);
    if (bank && zone.kind === 'apartment') {
      bankRows(book, zone, bank, rng);
      continue;
    }
    gridLots(book, zone, rng);
  }

  riversidePavilions(book, bridges, zoneRng(seed, 'lots:riverside'));
  return { lots: book.lots, blocks: book.blocks, alleys: book.alleys };
}
