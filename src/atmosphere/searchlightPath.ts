import { allTiers, buildingTop } from '../city/queries';
import type { BuildingSpec, Tier } from '../city/types';

export interface BeamParams {
  azimuth: number;
  period: number;
  phase: number;
  amplitude: number;
  lean: number;
}

export interface Mount {
  x: number;
  y: number;
  z: number;
}

const MOUNT_LIFT = 4;

function topMount(b: BuildingSpec): Mount | null {
  let top: Tier | null = null;
  for (const t of allTiers(b)) if (!top || t.y1 > top.y1) top = t;
  return top ? { x: top.x, y: top.y1 + MOUNT_LIFT, z: top.z } : null;
}

// 빈 구역 슬롯은 남은 최고층(마운트 없는 구역 우선)으로 채운다. 티어 없는 건물은 고르지 않아 결과는 min(count, 티어 있는 건물 수)개
export function searchlightMounts(
  specs: readonly BuildingSpec[],
  count: number,
  zones: readonly string[] = [],
): Mount[] {
  const candidates = [...specs]
    .map((b) => ({ b, m: topMount(b) }))
    .filter((c): c is { b: BuildingSpec; m: Mount } => c.m !== null)
    .sort((x, y) => buildingTop(y.b) - buildingTop(x.b));
  const slots: ({ b: BuildingSpec; m: Mount } | undefined)[] = [];
  for (let i = 0; i < count; i++) {
    const zone = zones[i];
    slots.push(zone === undefined ? undefined : candidates.find((c) => c.b.zoneId === zone));
  }
  const used = new Set(slots.flatMap((c) => (c ? [c.b] : [])));
  const usedZones = new Set([...used].map((b) => b.zoneId));
  for (let i = 0; i < count; i++) {
    if (slots[i]) continue;
    const pick =
      candidates.find((c) => !used.has(c.b) && !usedZones.has(c.b.zoneId)) ??
      candidates.find((c) => !used.has(c.b));
    if (!pick) continue;
    slots[i] = pick;
    used.add(pick.b);
    usedZones.add(pick.b.zoneId);
  }
  return slots.flatMap((c) => (c ? [c.m] : []));
}

export function searchlightDirection(
  t: number,
  beam: BeamParams,
  out: [number, number, number] = [0, 1, 0],
): [number, number, number] {
  const swing = beam.lean + beam.amplitude * Math.sin((2 * Math.PI * t) / beam.period + beam.phase);
  const az =
    beam.azimuth + 0.35 * Math.sin((2 * Math.PI * t) / (beam.period * 2.7) + beam.phase * 1.3);
  const s = Math.sin(swing);
  out[0] = s * Math.cos(az);
  out[1] = Math.cos(swing);
  out[2] = s * Math.sin(az);
  return out;
}

export function beamLength(
  originY: number,
  dirY: number,
  cloudY: number,
  maxLength: number,
): number {
  if (dirY <= 1e-3 || originY >= cloudY) return maxLength;
  return Math.min(maxLength, (cloudY - originY) / dirY);
}
