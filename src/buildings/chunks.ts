import { terrainHeight } from '../city/layout';
import { pointSegmentDistance } from '../city/math';
import { GridHash, segmentBounds } from '../city/spatial';
import type { Ctx, Road } from '../core/types';
import { GeoBuilder } from './builder';
import { NullBuilder } from './lod';
import { emitBuilding, industrialStacks } from './archetypes';
import { namsanMast } from './landmarks';
import { banpoIslands } from './landmarkForms/banpo-floating';
import { palaceGrounds, palacePlan } from './palace';
import { chunkCenter, chunkIndex, type ChunkGrid } from './params';
import { alleyRetaining, stair } from './street';
import { planStreetProps, streetProp } from './streetProps';

export function streetTest(roads: readonly Road[]): (x: number, z: number) => boolean {
  const surfaces = roads.filter((r) => r.kind !== 'stair');
  const grid = new GridHash(32);
  surfaces.forEach((r, id) => grid.insert(id, segmentBounds(r.a, r.b, r.width / 2 + 2)));
  return (x, z) =>
    grid.query({ minX: x, minZ: z, maxX: x, maxZ: z }).some((id) => {
      const r = surfaces[id];
      return !!r && pointSegmentDistance({ x, z }, r.a, r.b) <= r.width / 2 + 2;
    });
}

export interface Chunk {
  i: number;
  j: number;
  o: { x: number; z: number };
  l1: GeoBuilder;
  l2: GeoBuilder;
  lod0: ((b: GeoBuilder) => void)[];
}

const NULL = new NullBuilder(0, 0);

export function collectChunks(
  LAYOUT: Ctx['LAYOUT'],
  grid: ChunkGrid,
  onStreet: (x: number, z: number) => boolean,
): Chunk[] {
  const chunks = new Map<string, Chunk>();
  const chunkAt = (x: number, z: number): Chunk => {
    const { i, j } = chunkIndex(x, z, grid);
    const key = `${i},${j}`;
    let c = chunks.get(key);
    if (!c) {
      const o = chunkCenter(i, j, grid);
      c = { i, j, o, l1: new GeoBuilder(o.x, o.z), l2: new GeoBuilder(o.x, o.z), lod0: [] };
      chunks.set(key, c);
    }
    return c;
  };

  for (const spec of LAYOUT.buildings) {
    const c = chunkAt(spec.x, spec.z);
    const far = { l0: NULL, l1: c.l1, l2: c.l2 };
    emitBuilding(spec, far, onStreet);
    industrialStacks(spec, far);
    c.lod0.push((b) => {
      const near = { l0: b, l1: NULL, l2: NULL };
      emitBuilding(spec, near, onStreet);
      industrialStacks(spec, near);
    });
  }
  for (const p of planStreetProps(LAYOUT)) chunkAt(p.x, p.z).lod0.push((b) => streetProp(b, p));
  for (const r of LAYOUT.roads) {
    const mx = (r.a.x + r.b.x) / 2;
    const mz = (r.a.z + r.b.z) / 2;
    if (r.kind === 'stair') chunkAt(mx, mz).lod0.push((b) => stair(b, r));
    else if (r.district === 'hillside' && r.kind === 'alley')
      chunkAt(mx, mz).lod0.push((b) => alleyRetaining(b, r));
  }
  for (const l of LAYOUT.landmarks) {
    if (l.id === 'banpo-floating') {
      const c = chunkAt(l.x, l.z);
      banpoIslands(c.l1, l, 1);
      banpoIslands(c.l2, l, 2);
      c.lod0.push((g) => banpoIslands(g, l, 0));
      continue;
    }
    if (l.id !== 'namsan-mast') continue;
    const c = chunkAt(l.x, l.z);
    const y0 = terrainHeight(l.x, l.z);
    namsanMast(c.l1, l.x, y0, l.z, l.h, 1);
    namsanMast(c.l2, l.x, y0, l.z, l.h, 2);
    c.lod0.push((g) => namsanMast(g, l.x, y0, l.z, l.h, 1)); // LOD0이 LOD1을 대신하므로 여기도 그림
  }
  const plan = palacePlan(LAYOUT);
  if (plan) {
    const c = chunkAt((plan.x0 + plan.x1) / 2, (plan.z0 + plan.z1) / 2);
    palaceGrounds(c.l1, plan, 1);
    palaceGrounds(c.l2, plan, 2);
    c.lod0.push((g) => palaceGrounds(g, plan, 0));
  }
  return [...chunks.values()];
}
