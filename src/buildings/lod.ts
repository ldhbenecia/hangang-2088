import type * as THREE from 'three';
import { GeoBuilder } from './builder';

export class NullBuilder extends GeoBuilder {
  override vertex(): number {
    return 0;
  }
  protected override put(): number {
    return 0;
  }
  override tri(): void {}
  override geometry(): void {}
}

export type Level = 0 | 1 | 2;

// THREE.LOD 규칙: 멀어질 때는 d ≥ D, 가까워질 때는 d < D × (1 − h)에서 바뀜
export function pickLevel(
  d: number,
  current: Level,
  distances: readonly [number, number, number],
  h: number,
): Level {
  const out: Level = d >= distances[2] ? 2 : d >= distances[1] ? 1 : 0;
  if (out >= current) return out;
  for (let k = current; k > out; k--) {
    if (d >= distances[k] * (1 - h)) return k;
  }
  return out;
}

export const LOD0_RELEASE_FACTOR = 1.5; // LOD1 전환 거리의 배수
export const LOD0_KEEP = 8; // 빠른 비행에서 다시 만들지 않도록 남겨 둘 LOD0 수
export const LOD0_BUDGET_MS = 3;

export interface Lod0Job {
  step(deadline: number): THREE.BufferGeometry | null | undefined; // undefined: 아직 진행 중
}

export function lod0Job(builder: GeoBuilder, parts: readonly ((b: GeoBuilder) => void)[]): Lod0Job {
  let next = 0;
  return {
    step(deadline) {
      while (next < parts.length) {
        parts[next++]?.(builder);
        if (performance.now() >= deadline) return undefined;
      }
      return builder.build();
    },
  };
}
