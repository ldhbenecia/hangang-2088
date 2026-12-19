import { describe, expect, it } from 'vitest';
import { LAYOUT, terrainHeight } from '../src/city/layout';
import { roadHeight } from '../src/buildings/roads';
import { buildGround } from '../src/terrain/ground';
import { builtDistance } from '../src/terrain/beltClear';
import { beltHill } from '../src/terrain/shape';

// 지면 메시의 실제 삼각형으로 높이를 구한다(위에서 본 겹침 중 가장 높은 면)
function meshSampler(g: ReturnType<typeof buildGround>): (x: number, z: number) => number {
  const p = g.getAttribute('position').array;
  const idx = g.getIndex()?.array ?? [];
  const C = 16;
  const cells = new Map<number, number[]>();
  const key = (i: number, j: number): number => (i + 4000) * 8000 + (j + 4000);
  const px = (v: number): number => p[v * 3] as number;
  const py = (v: number): number => p[v * 3 + 1] as number;
  const pz = (v: number): number => p[v * 3 + 2] as number;
  for (let t = 0; t < idx.length; t += 3) {
    const vs = [idx[t], idx[t + 1], idx[t + 2]] as number[];
    const xs = vs.map(px);
    const zs = vs.map(pz);
    for (let i = Math.floor(Math.min(...xs) / C); i <= Math.floor(Math.max(...xs) / C); i++) {
      for (let j = Math.floor(Math.min(...zs) / C); j <= Math.floor(Math.max(...zs) / C); j++) {
        const list = cells.get(key(i, j)) ?? [];
        list.push(t);
        cells.set(key(i, j), list);
      }
    }
  }
  return (x, z) => {
    let best = -Infinity;
    for (const t of cells.get(key(Math.floor(x / C), Math.floor(z / C))) ?? []) {
      const [a, b, c] = [idx[t], idx[t + 1], idx[t + 2]] as number[] as [number, number, number];
      const d = (pz(b) - pz(c)) * (px(a) - px(c)) + (px(c) - px(b)) * (pz(a) - pz(c));
      if (Math.abs(d) < 1e-9) continue;
      const l1 = ((pz(b) - pz(c)) * (x - px(c)) + (px(c) - px(b)) * (z - pz(c))) / d;
      const l2 = ((pz(c) - pz(a)) * (x - px(c)) + (px(a) - px(c)) * (z - pz(c))) / d;
      const l3 = 1 - l1 - l2;
      if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
      best = Math.max(best, l1 * py(a) + l2 * py(b) + l3 * py(c));
    }
    return best;
  };
}

describe('지면이 도로를 덮지 않는다', () => {
  const ground = meshSampler(buildGround());

  it('도로 폭 안 3 m마다 지면 메시가 도로면보다 높지 않다(지도 안팎 전부)', () => {
    let samples = 0;
    const covered: string[] = [];
    for (const r of LAYOUT.roads) {
      if (r.kind === 'stair') continue;
      const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
      const ux = (r.b.x - r.a.x) / len;
      const uz = (r.b.z - r.a.z) / len;
      for (let s = 1; s < len - 1; s += 3) {
        for (const f of [-0.45, 0, 0.45]) {
          const x = r.a.x + ux * s - uz * f * r.width;
          const z = r.a.z + uz * s + ux * f * r.width;
          const g = ground(x, z);
          if (!Number.isFinite(g)) continue;
          samples++;
          if (g > roadHeight(r, x, z) + 0.02)
            covered.push(`road ${r.id} (${x.toFixed(0)}, ${z.toFixed(0)})`);
        }
      }
    }
    expect(samples).toBeGreaterThan(150_000);
    expect(covered.slice(0, 10)).toEqual([]);
  });

  it('지도 밖 구릉은 도로와 건물 둘레에서 0이다', () => {
    let near = 0;
    for (const r of LAYOUT.roads) {
      for (let k = 0; k <= 8; k++) {
        const x = r.a.x + ((r.b.x - r.a.x) * k) / 8;
        const z = r.a.z + ((r.b.z - r.a.z) * k) / 8;
        expect(builtDistance(x, z)).toBeLessThan(r.width / 2 + 12);
        expect(beltHill(x, z)).toBe(0);
        near++;
      }
    }
    expect(near).toBeGreaterThan(1000);
  });

  it('도로를 지형 위로 올리는 폭은 보도 턱 높이 근처에 머문다', () => {
    let worst = 0;
    for (const r of LAYOUT.roads) {
      if (r.kind === 'stair') continue;
      const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
      for (let s = 0; s <= len; s += 3) {
        const x = r.a.x + ((r.b.x - r.a.x) * s) / len;
        const z = r.a.z + ((r.b.z - r.a.z) * s) / len;
        worst = Math.max(worst, roadHeight(r, x, z) - terrainHeight(x, z));
      }
    }
    expect(worst).toBeLessThan(0.5);
  });
});
