import type { Vec2 } from './types';

export const HASH_CELL = 64;

export interface Bounds {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

export class GridHash {
  private readonly cells = new Map<number, number[]>();
  constructor(readonly cell = HASH_CELL) {}

  private key(ix: number, iz: number): number {
    return (ix + 4096) * 8192 + (iz + 4096);
  }

  insert(id: number, b: Bounds): void {
    const c = this.cell;
    for (let ix = Math.floor(b.minX / c); ix <= Math.floor(b.maxX / c); ix++) {
      for (let iz = Math.floor(b.minZ / c); iz <= Math.floor(b.maxZ / c); iz++) {
        const k = this.key(ix, iz);
        const list = this.cells.get(k);
        if (list) list.push(id);
        else this.cells.set(k, [id]);
      }
    }
  }

  query(b: Bounds): number[] {
    const c = this.cell;
    const x0 = Math.floor(b.minX / c);
    const z0 = Math.floor(b.minZ / c);
    if (x0 === Math.floor(b.maxX / c) && z0 === Math.floor(b.maxZ / c)) {
      const list = this.cells.get(this.key(x0, z0)) ?? [];
      if (list.every((id, i) => i === 0 || (list[i - 1] as number) < id)) return [...list];
    }
    const out = new Set<number>();
    for (let ix = Math.floor(b.minX / c); ix <= Math.floor(b.maxX / c); ix++) {
      for (let iz = Math.floor(b.minZ / c); iz <= Math.floor(b.maxZ / c); iz++) {
        const list = this.cells.get(this.key(ix, iz));
        if (list) for (const id of list) out.add(id);
      }
    }
    return [...out].sort((a, b2) => a - b2);
  }
}

export function segmentBounds(a: Vec2, b: Vec2, pad: number): Bounds {
  return {
    minX: Math.min(a.x, b.x) - pad,
    minZ: Math.min(a.z, b.z) - pad,
    maxX: Math.max(a.x, b.x) + pad,
    maxZ: Math.max(a.z, b.z) + pad,
  };
}

export function boundsOverlap(a: Bounds, b: Bounds): boolean {
  return a.minX <= b.maxX && b.minX <= a.maxX && a.minZ <= b.maxZ && b.minZ <= a.maxZ;
}
