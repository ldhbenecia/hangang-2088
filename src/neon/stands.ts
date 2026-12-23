import type { Road, TaxiStand } from '../city/types';
import { boundsOverlap, segmentBounds } from '../city/spatial';
import { createRng } from '../core/random';
import type { Fleet, Path, Vehicle } from './lanes';
import { findMeets, type TrafficPlan } from './signals';

const PAD_M = 10; // m, 줄 앞뒤로 더 긴 경로. 끝 차가 길 끝 디더에 걸리지 않는다
const STEP_M = 3;
const FULL = 0.7; // 칸에 차가 있는 몫
const CURB_BAY_M = 7.5;
const CURB_IN_M = 1.35; // 차 가운데에서 연석까지
const NEAR_M = 10; // m, 끝이 조금 못 미쳐도 만나는 길로 친다
const CURB_LEAST_M = 30; // 이보다 짧은 틈에는 세우지 않는다

export type Row = Pick<TaxiStand, 'id' | 'roadId' | 'x' | 'z' | 'dir' | 'length' | 'bays' | 'seed'>;

// 신호 계획이 차를 뺀 길의 갓길: 교차로 구역 밖에서 양쪽에 한 줄씩
export function curbRows(roads: readonly Road[], quiet: ReadonlySet<number>, first: number): Row[] {
  const out: Row[] = [];
  const boxes = roads
    .filter((r) => quiet.has(r.id))
    .map((r) => segmentBounds(r.a, r.b, r.width / 2 + NEAR_M));
  const meets = findMeets(
    roads.filter((o) => boxes.some((b) => boundsOverlap(b, segmentBounds(o.a, o.b, o.width / 2)))),
  );
  for (const r of roads) {
    if (!quiet.has(r.id)) continue;
    const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
    const ux = (r.b.x - r.a.x) / len;
    const uz = (r.b.z - r.a.z) / len;
    const cuts = meets
      .flatMap((m) =>
        m.r.id === r.id
          ? [[m.sr - m.hr, m.sr + m.hr] as const]
          : m.o.id === r.id
            ? [[m.so - m.ho, m.so + m.ho] as const]
            : [],
      )
      .sort((a, b) => a[0] - b[0]);
    let from = 0;
    for (const [s0, s1] of [...cuts, [len, len] as const]) {
      const length = s0 - from;
      if (length >= CURB_LEAST_M)
        for (const dir of [1, -1] as const) {
          const s = from + length / 2;
          const l = (r.width / 2 - CURB_IN_M) * dir;
          const id = first + out.length;
          out.push({
            id,
            roadId: r.id,
            x: r.a.x + ux * s - uz * l,
            z: r.a.z + uz * s + ux * l,
            dir,
            length,
            bays: Math.floor(length / CURB_BAY_M),
            seed: 0xca7 + id,
          });
        }
      from = Math.max(from, s1);
    }
  }
  return out;
}

// 줄마다 경로 하나, 서 있는 차는 빠르기 0인 차다. first는 첫 경로의 번호
export function standCars(
  stands: readonly Row[],
  roads: readonly Road[],
  roadY: (road: Road, x: number, z: number) => number,
  first: number,
  seedOf: (q: number) => number,
  full = FULL,
): { paths: Path[]; vehicles: Vehicle[] } {
  const paths: Path[] = [];
  const vehicles: Vehicle[] = [];
  for (const t of stands) {
    const r = roads[t.roadId];
    if (!r) continue;
    const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
    const ux = ((r.b.x - r.a.x) / len) * t.dir;
    const uz = ((r.b.z - r.a.z) / len) * t.dir;
    const length = t.length + 2 * PAD_M;
    const n = Math.ceil(length / STEP_M);
    const points = Array.from({ length: n + 1 }, (_, i) => {
      const d = length * (i / n - 0.5);
      const x = t.x + ux * d;
      const z = t.z + uz * d;
      return { x, y: roadY(r, x, z), z };
    });
    const rng = createRng(t.seed);
    const path = first + paths.length;
    paths.push({ id: `stand-${t.id}`, points, length, closed: false, kind: 'ground', fade: 5 });
    for (let k = 0; k < t.bays; k++) {
      const here = rng.next() < full;
      const nudge = rng.range(-0.5, 0.5);
      const seed = seedOf(rng.int(0, 9999));
      if (!here && k !== t.bays - 1) continue; // 맨 앞 칸에는 늘 한 대가 기다린다
      const at = PAD_M + (k + 0.5) * (t.length / t.bays) + nudge;
      vehicles.push({ path, u0: at / length, speed: 0, dir: 1, lane: 0, lift: 0, seed });
    }
  }
  return { paths, vehicles };
}

const CURB_FULL = 0.4;

// 승강장의 로보택시와, 달리는 차가 없는 길의 갓길에 쉬는 포드
export function parkedCars(
  plan: Pick<TrafficPlan, 'paths' | 'vehicles' | 'turns'>,
  stands: readonly TaxiStand[],
  roads: readonly Road[],
  roadY: (road: Road, x: number, z: number) => number,
  seedOf: Fleet['seedOf'],
): { paths: Path[]; vehicles: Vehicle[] } {
  const live = new Set(plan.vehicles.map((v) => plan.paths[v.path]?.id));
  for (const t of plan.turns) for (const l of t.legs) live.add(`road-${l.road}`);
  const known = new Set(plan.paths.map((p) => p.id));
  const quiet = new Set(
    roads.map((r) => r.id).filter((id) => known.has(`road-${id}`) && !live.has(`road-${id}`)),
  );
  const n = plan.paths.length;
  const taxis = standCars(stands, roads, roadY, n, (q) => seedOf('taxi', q));
  const curb = standCars(
    curbRows(roads, quiet, stands.length),
    roads,
    roadY,
    n + taxis.paths.length,
    (q) => seedOf(q % 3 ? 'pod' : 'taxi', q),
    CURB_FULL,
  );
  return {
    paths: [...taxis.paths, ...curb.paths],
    vehicles: [...taxis.vehicles, ...curb.vehicles],
  };
}
