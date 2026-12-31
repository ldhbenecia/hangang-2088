import { BuildingFlag } from '../format/kinds';
import { groundAt } from '../format/ground';
import { UNIT } from '../format/projection';
import type { WorldTile } from '../format/tile';
import { orientedBox, toShape, type Shape } from '../buildings/outline';
import { seatOf, type Seat } from './fit';
import { LANDMARK_SEATS, type LandmarkSeat } from './table';

export interface SeatedLandmark {
  id: number;
  landmark: LandmarkSeat;
  shape: Shape;
  seat: Seat; // 타일 좌표
  y: number;
}

const SYNTHETIC = 16; // BuildingFlag.synthetic. 지어낸 건물의 번호는 OSM 번호가 아니다

export function ringsOf(t: WorldTile, i: number): number[][] {
  const { buildings: b, buildingRings: r, buildingVertices: v } = t;
  const rings: number[][] = [];
  for (let k = b.rings[i] as number; k < (b.rings[i + 1] as number); k++) {
    const ring: number[] = [];
    for (let p = r.vertices[k] as number; p < (r.vertices[k + 1] as number); p++)
      ring.push((v.x[p] as number) * UNIT, (v.z[p] as number) * UNIT);
    rings.push(ring);
  }
  return rings;
}

function anchored(t: WorldTile, id: number, seat: Seat): Seat {
  const i = t.buildings.id.indexOf(id);
  const shape = i < 0 ? null : toShape(ringsOf(t, i));
  if (!shape) return seat;
  const { x, z } = orientedBox(shape.outer);
  return { ...seat, x, z };
}

export function landmarkOf(t: WorldTile, i: number): LandmarkSeat | undefined {
  if ((t.buildings.flags[i] as number) & (SYNTHETIC | BuildingFlag.part)) return undefined;
  return LANDMARK_SEATS.get(t.buildings.id[i] as number);
}

export function landmarksIn(t: WorldTile): SeatedLandmark[] {
  const b = t.buildings;
  const out: SeatedLandmark[] = [];
  for (let i = 0; i < b.count; i++) {
    const id = b.id[i] as number;
    const landmark = landmarkOf(t, i);
    if (!landmark) continue;
    const shape = toShape(ringsOf(t, i));
    if (!shape) continue;
    const box = seatOf(orientedBox(shape.outer), landmark.face, !landmark.end);
    const seat = landmark.anchor ? anchored(t, landmark.anchor, box) : box;
    const base = (b.base[i] as number) * UNIT;
    const y = landmark.terrace
      ? Math.max(base, ...shape.outer.map((p) => groundAt(t.ground, p.x, p.z)))
      : base;
    out.push({ id, landmark, shape, seat, y });
  }
  return out;
}
