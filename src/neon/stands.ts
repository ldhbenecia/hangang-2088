import type { Road, TaxiStand } from '../city/types';
import { createRng } from '../core/random';
import type { Path, Vehicle } from './lanes';

const PAD_M = 10; // m, 줄 앞뒤로 더 긴 경로. 끝 차가 길 끝 디더에 걸리지 않는다
const STEP_M = 3;
const FULL = 0.7; // 칸에 차가 있는 몫

// 승강장마다 경로 하나, 서 있는 로보택시는 빠르기 0인 차다. first는 첫 경로의 번호
export function standCars(
  stands: readonly TaxiStand[],
  roads: readonly Road[],
  roadY: (road: Road, x: number, z: number) => number,
  first: number,
  taxiSeed: (q: number) => number,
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
      const here = rng.next() < FULL;
      const nudge = rng.range(-0.5, 0.5);
      const seed = taxiSeed(rng.int(0, 9999));
      if (!here && k !== t.bays - 1) continue; // 맨 앞 칸에는 늘 한 대가 기다린다
      const at = PAD_M + (k + 0.5) * (t.length / t.bays) + nudge;
      vehicles.push({ path, u0: at / length, speed: 0, dir: 1, lane: 0, lift: 0, seed });
    }
  }
  return { paths, vehicles };
}
