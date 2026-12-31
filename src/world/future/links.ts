import { createRng } from '../../core/random';
import type { PlanTower } from './plan';
import { sectionAt, type Shape } from './shape';
import { rectsOverlap, toWorld, type Rect } from './siting';

export interface Link {
  a: number; // towers의 번호
  b: number;
  from: readonly [number, number, number]; // 세계 좌표 m, 몸통 안에 묻힌 끝
  to: readonly [number, number, number];
  width: number;
  height: number;
  seed: number;
}

const MAX_GAP = 130; // m, 몸통 사이
const MIN_Y = 70; // m, 땅에서
const PER_TOWER = 3;

// 해발 y에서 타워의 가장 큰 덩어리: 중심과 그 방향의 두께
function bodyAt(t: PlanTower, s: Shape, y: number): { x: number; z: number; r: number } | null {
  let best: { x: number; z: number; r: number } | null = null;
  for (const v of s.volumes) {
    if (!v.solid) continue;
    const c = sectionAt(v, y - t.ground);
    if (!c || !sectionAt(v, y - t.ground + 7)) continue;
    const r = Math.min(c.w, c.d) / 2;
    if (!best || r > best.r) best = { ...toWorld(t, c.u, c.v), r };
  }
  return best;
}

export function planLinks(towers: readonly PlanTower[], shapes: readonly Shape[]): Link[] {
  const pairs: { i: number; j: number; gap: number }[] = [];
  towers.forEach((a, i) => {
    for (let j = i + 1; j < towers.length; j++) {
      const b = towers[j] as PlanTower;
      const gap = Math.hypot(a.x - b.x, a.z - b.z) - (Math.min(a.w, a.d) + Math.min(b.w, b.d)) / 2;
      if (gap < MAX_GAP) pairs.push({ i, j, gap });
    }
  });
  pairs.sort((p, q) => p.gap - q.gap || p.i - q.i || p.j - q.j);
  const used = towers.map(() => 0);
  const out: Link[] = [];
  for (const { i, j } of pairs) {
    if ((used[i] ?? 0) >= PER_TOWER || (used[j] ?? 0) >= PER_TOWER) continue;
    const a = towers[i] as PlanTower;
    const b = towers[j] as PlanTower;
    const low = Math.max(a.ground, b.ground) + MIN_Y;
    const high = Math.min(a.ground + a.height, b.ground + b.height) * 0.92;
    if (high - low < 15) continue;
    const rng = createRng(a.seed ^ Math.imul(b.seed, 31));
    for (let k = 0; k < 6; k++) {
      const y = low + (high - low) * rng.next();
      const p = bodyAt(a, shapes[i] as Shape, y);
      const q = bodyAt(b, shapes[j] as Shape, y);
      if (!p || !q || p.r < 5 || q.r < 5) continue;
      const len = Math.hypot(q.x - p.x, q.z - p.z);
      if (len < p.r + q.r + 8) continue;
      const width = rng.chance(0.25) ? 16 : 8;
      const lane: Rect = {
        x: (p.x + q.x) / 2,
        z: (p.z + q.z) / 2,
        w: len,
        d: width + 4,
        rot: Math.atan2(-(q.z - p.z), q.x - p.x),
      };
      const blocked =
        towers.some(
          (t, n) => n !== i && n !== j && t.ground + t.height > y && rectsOverlap(t, lane),
        ) ||
        out.some((l) => {
          const other: Rect = {
            x: (l.from[0] + l.to[0]) / 2,
            z: (l.from[2] + l.to[2]) / 2,
            w: Math.hypot(l.to[0] - l.from[0], l.to[2] - l.from[2]),
            d: l.width,
            rot: Math.atan2(-(l.to[2] - l.from[2]), l.to[0] - l.from[0]),
          };
          return Math.abs(l.from[1] - y) < 14 && rectsOverlap(other, lane);
        });
      if (blocked) continue;
      const t0 = (p.r * 0.5) / len;
      const t1 = 1 - (q.r * 0.5) / len;
      out.push({
        a: i,
        b: j,
        from: [p.x + (q.x - p.x) * t0, y, p.z + (q.z - p.z) * t0],
        to: [p.x + (q.x - p.x) * t1, y, p.z + (q.z - p.z) * t1],
        width,
        height: width > 10 ? 7 : 5,
        seed: rng.int(0, 255),
      });
      used[i] = (used[i] ?? 0) + 1;
      used[j] = (used[j] ?? 0) + 1;
      break;
    }
  }
  return out;
}
