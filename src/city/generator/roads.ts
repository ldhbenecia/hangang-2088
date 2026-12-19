import { EDGE_ZONE_IDS, ZONES, edgeHalfX, zoneAt, zoneBank } from '../districts';
import { MAX_DECK_THICKNESS, MIN_ROAD_CLEARANCE, bridgeDeckY, onAtGradeHighway } from '../highways';
import { toLocal, type Obb } from '../math';
import { terrainHeight, waterClear } from '../river';
import type { Bridge, DistrictZone, NamedRoad, Road, RoadKind, Vec2 } from '../types';
import {
  zoneRng,
  gridToWorld,
  gridRange,
  onRange,
  buildableGround,
  inKeepout,
  hasGrid,
} from './ground';

const ROAD_STEP = 4;

function clipLine(
  zone: DistrictZone,
  fixed: number,
  along: 'u' | 'v',
  t0: number,
  t1: number,
  bridges: readonly Bridge[],
  keepout: readonly Obb[],
): { a: Vec2; b: Vec2 }[] {
  const runs: { a: Vec2; b: Vec2 }[] = [];
  const half = zone.roadWidth / 2 + 1;
  const edge = EDGE_ZONE_IDS.has(zone.id); // 확장한 끝 구역 도로는 지도 경계에서 끝낸다
  let start: number | null = null;
  const at = (t: number): Vec2 =>
    along === 'v' ? gridToWorld(zone, fixed, t) : gridToWorld(zone, t, fixed);
  const n = Math.ceil((t1 - t0) / ROAD_STEP);
  const d0 = at(t0);
  const d1 = at(t0 + 1);
  const side = { x: -(d1.z - d0.z) * half, z: (d1.x - d0.x) * half };
  // 평지에서는 반폭 밖이 숲이나 6 m에 닿을 수 없어, 중심선이 높은 땅일 때만 양쪽 가장자리를 본다
  const edgesOk = (p: Vec2): boolean =>
    buildableGround(zone, p.x, p.z) &&
    (!onRange(p.x, p.z) ||
      terrainHeight(p.x, p.z) <= 0.5 ||
      (buildableGround(zone, p.x + side.x, p.z + side.z) &&
        buildableGround(zone, p.x - side.x, p.z - side.z)));
  for (let i = 0; i <= n + 1; i++) {
    const t = t0 + i * ROAD_STEP;
    const p = at(t);
    const inside =
      i <= n &&
      (!edge || Math.abs(p.x) <= edgeHalfX(zone.id) - 6) &&
      zoneAt(p.x, p.z).id === zone.id &&
      edgesOk(p) &&
      !inKeepout(keepout, p.x, p.z, half) &&
      waterClear(p.x, p.z, half) &&
      !underLowDeck(bridges, p.x, p.z, half) &&
      !onAtGradeHighway(p.x, p.z, half);
    if (inside && start === null) start = t;
    if (!inside && start !== null) {
      const end = t - ROAD_STEP;
      if (end - start >= 8) runs.push({ a: at(start), b: at(end) });
      start = null;
    }
  }
  return runs;
}

export function underLowDeck(
  bridges: readonly Bridge[],
  x: number,
  z: number,
  half: number,
): boolean {
  for (const br of bridges) {
    const reach = br.width / 2 + 2 * half;
    if (
      x < Math.min(br.landA.x, br.landB.x) - reach ||
      x > Math.max(br.landA.x, br.landB.x) + reach
    ) {
      continue;
    }
    if (
      z < Math.min(br.landA.z, br.landB.z) - reach ||
      z > Math.max(br.landA.z, br.landB.z) + reach
    ) {
      continue;
    }
    const ax = br.landB.x - br.landA.x;
    const az = br.landB.z - br.landA.z;
    const len = Math.hypot(ax, az);
    for (const k of [0, -half, half]) {
      const y = bridgeDeckY(br, x + (ax / len) * k, z + (az / len) * k, half);
      if (y !== null && y - MAX_DECK_THICKNESS < MIN_ROAD_CLEARANCE) return true;
    }
  }
  return false;
}

const RAMP_RUN = 90; // m, 진입로 끝에서 곧게 이어 가는 도로 길이(buildRoads 끝)

// 진입로 끝(land)에서 꺾여 나가는 도로는 진입로 낮은 끝 밑을 지난다. 곧게 이어 가는 도로 위에서 진입로를 비키는 곳까지 갈림목을 민다
export function offRamp(br: Bridge, e: Vec2, other: Vec2, width: number): Vec2 {
  const ends = [
    [br.landA, br.a],
    [br.landB, br.b],
  ] as const;
  const hit = ends.find(([l]) => Math.hypot(l.x - e.x, l.z - e.z) < 1);
  if (!hit) return e;
  const [land, abut] = hit;
  const ol = Math.hypot(land.x - abut.x, land.z - abut.z);
  const ox = (land.x - abut.x) / ol;
  const oz = (land.z - abut.z) / ol;
  const half = width / 2 + 1;
  const clear = (j: Vec2): boolean => {
    const len = Math.hypot(other.x - j.x, other.z - j.z);
    const n = Math.ceil(len / ROAD_STEP);
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      if (underLowDeck([br], j.x + (other.x - j.x) * t, j.z + (other.z - j.z) * t, half))
        return false;
    }
    return true;
  };
  for (let k = 0; k <= RAMP_RUN; k += 2) {
    const j = { x: land.x + ox * k, z: land.z + oz * k };
    if (clear(j)) return j;
  }
  return e;
}

export function buildRoads(
  seed: number,
  bridges: readonly Bridge[],
  named: readonly NamedRoad[],
  keepout: readonly Obb[],
): Road[] {
  const roads: Road[] = [];
  const push = (kind: RoadKind, a: Vec2, b: Vec2, width: number, zone: DistrictZone): void => {
    roads.push({ id: roads.length, kind, a, b, width, district: zone.kind, zoneId: zone.id });
  };
  const clipped = (a: Vec2, b: Vec2, width: number, own: (br: Bridge) => boolean): void => {
    const others = bridges.filter((br) => !own(br));
    const half = width / 2 + 1;
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const n = Math.ceil(len / ROAD_STEP);
    const at = (t: number): Vec2 => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
    let start: number | null = null;
    for (let k = 0; k <= n + 1; k++) {
      const p = at(Math.min(1, k / n));
      const ok =
        k <= n &&
        waterClear(p.x, p.z, half) &&
        !underLowDeck(others, p.x, p.z, half) &&
        !onAtGradeHighway(p.x, p.z, half);
      if (ok && start === null) start = Math.min(1, k / n);
      if (!ok && start !== null) {
        const end = Math.max(start, (k - 1) / n);
        if ((end - start) * len >= 8) {
          const ra = at(start);
          const rb = at(end);
          push('arterial', ra, rb, width, zoneAt((ra.x + rb.x) / 2, (ra.z + rb.z) / 2));
        }
        start = null;
      }
    }
  };
  for (const nr of named) {
    for (let i = 0; i < nr.points.length - 1; i++) {
      let a = nr.points[i] as Vec2;
      let b = nr.points[i + 1] as Vec2;
      const own = (br: Bridge): boolean =>
        [a, b].some((e) => [br.landA, br.landB].some((l) => Math.hypot(l.x - e.x, l.z - e.z) < 1));
      for (const br of bridges.filter(own)) {
        a = offRamp(br, a, b, nr.width);
        b = offRamp(br, b, a, nr.width);
      }
      clipped(a, b, nr.width, own);
    }
  }
  for (const zone of ZONES) {
    if (!hasGrid(zone)) continue;
    if (zone.kind === 'apartment' && zoneBank(zone.id)) continue;
    if (zone.kind === 'palace') continue;
    const rng = zoneRng(seed, `roads:${zone.id}`);
    const { u0, u1, v0, v1 } = gridRange(zone);
    const P = zone.roadPitch;
    const Q = zone.roadPitchV;
    const hill = zone.kind === 'hillside';
    for (let i = Math.floor(u0 / P); i <= Math.ceil(u1 / P); i++) {
      for (const { a, b } of clipLine(zone, i * P, 'v', v0, v1, bridges, keepout)) {
        if (!hill) {
          push(zone.roadKind, a, b, zone.roadWidth, zone);
          continue;
        }
        const la = toLocal(a.x - zone.origin.x, a.z - zone.origin.z, zone.gridAngle).z;
        const lb = toLocal(b.x - zone.origin.x, b.z - zone.origin.z, zone.gridAngle).z;
        const lo = Math.min(la, lb);
        const hi = Math.max(la, lb);
        let s = lo;
        while (s < hi - 1) {
          const e = Math.min(hi, (Math.floor(s / Q + 1e-6) + 1) * Q);
          if (e - s >= 8) {
            const stair = rng.chance(0.09);
            push(
              stair ? 'stair' : 'alley',
              gridToWorld(zone, i * P, s),
              gridToWorld(zone, i * P, e),
              stair ? 2.5 : zone.roadWidth,
              zone,
            );
          }
          s = e;
        }
      }
    }
    for (let j = Math.floor(v0 / Q); j <= Math.ceil(v1 / Q); j++) {
      for (const { a, b } of clipLine(zone, j * Q, 'u', u0, u1, bridges, keepout)) {
        push(zone.roadKind, a, b, zone.roadWidth, zone);
      }
    }
  }
  for (const br of bridges) {
    if (br.motif === 'railTruss') continue;
    for (const [land, abut] of [
      [br.landA, br.a],
      [br.landB, br.b],
    ] as const) {
      const dx = land.x - abut.x;
      const dz = land.z - abut.z;
      const len = Math.hypot(dx, dz);
      const end = { x: land.x + (dx / len) * RAMP_RUN, z: land.z + (dz / len) * RAMP_RUN };
      clipped(land, end, br.width, (o) => o === br);
    }
  }
  return roads;
}
