import { closestSegmentPoint } from '../city/math';
import { GridHash, segmentBounds } from '../city/spatial';
import type { Layout, Road } from '../city/types';
import { laneSplit } from './laneSplit';
import { crossingHalf, isHill, roadLanes } from './roads';

// 넓은 대로에서 차 차로와 서비스 차로 사이의 빈 띠. 바닥(roadGeo.ts)과 화단(streetBand.ts)이 같은 구간을 쓴다
export interface BandSpan {
  road: Road;
  side: 1 | -1; // 1이면 a에서 b로 달리는 쪽
  s0: number; // m, 도로 a에서
  s1: number;
  l0: number; // m, 가운데선에서(양수)
  l1: number;
}

const STEP = 2; // m
const CROSS = 10.5; // m, 도는 차가 띠를 가로지르는 교차로 둘레(crossingHalf 바깥). 신호 구역은 10 m다
const BESIDE = 3; // m, 나란히 붙은 길과 띠 사이
const MIN_LEN = 14; // m
const REACH = 40; // m, 가장 넓은 도로의 반폭 + CROSS보다 넉넉하게

// r 위에서 o와 만나는 자리(m). 끝이 상대 면 안에서 멈춘 T자도 만난 것으로 본다. 거의 나란하면 null
function meetAt(r: Road, o: Road): number | null {
  const [rx, rz] = [r.b.x - r.a.x, r.b.z - r.a.z];
  const [ox, oz] = [o.b.x - o.a.x, o.b.z - o.a.z];
  const rl = Math.hypot(rx, rz);
  const ol = Math.hypot(ox, oz) || 1;
  const den = rx * oz - rz * ox;
  if (Math.abs(den) < 0.1 * rl * ol) return null;
  const [dx, dz] = [o.a.x - r.a.x, o.a.z - r.a.z];
  const s = ((dx * oz - dz * ox) / den) * rl;
  const u = ((dx * rz - dz * rx) / den) * ol;
  const slack = r.width / 2 + 2;
  return u > -slack && u < ol + slack ? s : null;
}

export function planBands(L: Layout): BandSpan[] {
  const roads = L.roads.filter((r) => r.kind !== 'stair');
  const grid = new GridHash(64);
  roads.forEach((r, id) => grid.insert(id, segmentBounds(r.a, r.b, REACH)));
  const out: BandSpan[] = [];
  for (const r of roads) {
    const arterial = r.kind === 'arterial';
    const band =
      arterial && !isHill(r) ? laneSplit(roadLanes(r.width, true), true).band : undefined;
    if (!band) continue;
    const [l0, l1] = band;
    const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
    const ux = (r.b.x - r.a.x) / len;
    const uz = (r.b.z - r.a.z) / len;
    for (const side of [1, -1] as const) {
      const stands = L.taxiStands.filter((t) => L.roads[t.roadId] === r && t.dir === side);
      const cuts = roads.flatMap((o) => {
        const s = o === r ? null : meetAt(r, o);
        return s === null ? [] : [{ s, half: crossingHalf(r, o) + CROSS }];
      });
      const open = (s: number): boolean => {
        if (stands.some((t) => Math.abs(s - t.s) < t.length / 2 + t.taper + STEP)) return false;
        if (cuts.some((c) => Math.abs(s - c.s) < c.half)) return false;
        return [l0, l1].every((l) => {
          const p = { x: r.a.x + ux * s - uz * l * side, z: r.a.z + uz * s + ux * l * side };
          return grid.query({ minX: p.x, minZ: p.z, maxX: p.x, maxZ: p.z }).every((id) => {
            const o = roads[id] as Road;
            if (o === r) return true;
            return closestSegmentPoint(p, o.a, o.b).d > o.width / 2 + BESIDE;
          });
        });
      };
      let from = -1;
      for (let s = CROSS; ; s += STEP) {
        const ok = s <= len - CROSS && open(s);
        if (ok && from < 0) from = s;
        if (!ok && from >= 0) {
          if (s - STEP - from >= MIN_LEN)
            out.push({ road: r, side, s0: from, s1: s - STEP, l0, l1 });
          from = -1;
        }
        if (s > len - CROSS) break;
      }
    }
  }
  return out;
}
