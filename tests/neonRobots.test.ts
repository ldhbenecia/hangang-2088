import { describe, expect, it } from 'vitest';
import { LAYOUT, buildingContaining, districtAt, terrainHeight } from '../src/city/layout';
import { SIZE, planStreetProps } from '../src/buildings/streetProps';
import { ROBOT_MAX, robotGeometry } from '../src/neon/robotMesh';
import { ROBOT_KINDS, RobotKind, RobotMode } from '../src/neon/robots';
import { loopAt, type Loop } from '../src/neon/sidewalks';
import { STAND, WALK, planStreetLife } from '../src/neon/walkers';

const { walkers, robots } = planStreetLife(LAYOUT);
const roads = LAYOUT.roads.filter((r) => r.kind !== 'stair');

type Agent = Loop & { speed: number; phase: number; r: number; tag: string };
const agents: Agent[] = [
  ...walkers.filter((w) => w.kind === WALK).map((w) => ({ ...w, r: 0.22, tag: 'ped' })),
  ...robots
    .filter((r) => r.mode === RobotMode.track)
    .map((r) => ({ ...r, r: r.kind === RobotKind.biped ? 0.22 : 0.28, tag: `robot${r.kind}` })),
];
const stays = [
  ...robots.filter((r) => r.mode === RobotMode.stay),
  ...walkers.filter((w) => w.kind === STAND && w.sit === 0),
];

function roadGap(x: number, z: number): number {
  let best = Infinity;
  for (const r of roads) {
    if (Math.min(Math.abs(x - r.a.x), Math.abs(x - r.b.x)) > 400) continue;
    const dx = r.b.x - r.a.x;
    const dz = r.b.z - r.a.z;
    const t = Math.max(
      0,
      Math.min(1, ((x - r.a.x) * dx + (z - r.a.z) * dz) / (dx * dx + dz * dz || 1)),
    );
    best = Math.min(best, Math.hypot(x - r.a.x - dx * t, z - r.a.z - dz * t) - r.width / 2);
  }
  return best;
}

describe('인도 로봇', () => {
  it('같은 layout은 같은 로봇을 내고 일곱 종류가 모두 있다', () => {
    const again = planStreetLife({ ...LAYOUT });
    expect(again.robots).toEqual(robots);
    const kinds = new Set(robots.map((r) => r.kind));
    expect(kinds.size).toBe(ROBOT_KINDS);
    expect(robots.some((r) => r.mode === RobotMode.cross)).toBe(true);
    expect(robots.length).toBeGreaterThan(6000);
  });

  it('번화가 트랙의 셋에 하나 이상이 로봇이고 이족은 10~18%, 궁궐에는 안내 로봇만 있다', () => {
    const hot = new Set(['nightlife', 'megacore', 'corridor']);
    const busy = agents.filter((a) => hot.has(districtAt(a.a[0], a.a[2])));
    const biped = busy.filter((a) => a.tag === `robot${RobotKind.biped}`).length;
    const bots = busy.filter((a) => a.tag !== 'ped').length;
    expect(bots / busy.length).toBeGreaterThan(0.3);
    expect(bots / busy.length).toBeLessThan(0.55);
    expect(biped / busy.length).toBeGreaterThan(0.1);
    expect(biped / busy.length).toBeLessThan(0.18);
    const palace = robots.filter((r) => districtAt(r.a[0], r.a[2]) === 'palace');
    for (const r of palace)
      expect([RobotKind.guide, RobotKind.dock, RobotKind.delivery]).toContain(r.kind);
  });

  it('지오메트리는 400삼각형 안쪽이고 한 장면 로봇 삼각형은 7만 안쪽이다', () => {
    const tris = robotGeometry().getAttribute('position').count / 3;
    expect(tris).toBeLessThanOrEqual(400);
    expect(tris * ROBOT_MAX).toBeLessThanOrEqual(70000);
  });

  it('트랙 위 사람과 로봇, 서 있는 사람은 차로, 건물, 거리 소품을 뚫지 않는다', () => {
    const props = planStreetProps(LAYOUT);
    const poles = LAYOUT.slots.filter((s) => s.kind !== 'busStop' && s.kind !== 'pojangmacha');
    const bad: string[] = [];
    for (const a of agents.filter((_, i) => i % 17 === 0)) {
      for (const t of [0, 7.3, 19.1, 33.7, 52.9]) {
        const p = loopAt(a, a.phase, a.speed, t);
        const at = `${a.tag}@${p.x.toFixed(1)},${p.z.toFixed(1)}`;
        if (roadGap(p.x, p.z) < a.r) bad.push(`road ${at}`);
        if (buildingContaining(LAYOUT, p.x, p.y + 0.5, p.z) !== null) bad.push(`building ${at}`);
        for (const s of poles) {
          if (Math.abs(s.x - p.x) < 1 && Math.hypot(s.x - p.x, s.z - p.z) < 0.15 + a.r)
            bad.push(`${s.kind} ${at}`);
        }
        for (const q of props) {
          const half = Math.max(...SIZE[q.kind]) / 2;
          if (Math.abs(q.x - p.x) < 4 && Math.hypot(q.x - p.x, q.z - p.z) < half * 0.7)
            bad.push(`${q.kind} ${at}`);
        }
        const park = Math.abs(p.y - LAYOUT.river.parkY) < 0.01; // 둔치 산책로 배달 로봇
        if (!park && Math.abs(p.y - terrainHeight(p.x, p.z) - 0.15) > 0.25)
          bad.push(`height ${at}`);
      }
    }
    for (const w of walkers.filter((q) => q.kind === STAND)) {
      const at = `stand@${w.a[0].toFixed(1)},${w.a[2].toFixed(1)}`;
      if (roadGap(w.a[0], w.a[2]) < 0.2) bad.push(`road ${at}`);
      if (buildingContaining(LAYOUT, w.a[0], w.a[1] + 0.5, w.a[2]) !== null)
        bad.push(`building ${at}`);
    }
    expect(bad).toEqual([]);
  });

  it('트랙 위에서 서로, 그리고 서 있는 로봇과 몸이 겹치지 않는다', () => {
    const cell = 8;
    let pairs = 0;
    const bad: string[] = [];
    for (const t of [0, 11.3, 27.7, 41.9]) {
      const grid = new Map<string, { x: number; z: number; r: number; id: number }[]>();
      const put = (x: number, z: number, r: number, id: number): void => {
        const k = `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
        const list = grid.get(k);
        if (list) list.push({ x, z, r, id });
        else grid.set(k, [{ x, z, r, id }]);
      };
      agents.forEach((a, id) => {
        const p = loopAt(a, a.phase, a.speed, t);
        put(p.x, p.z, a.r, id);
      });
      stays.forEach((s, i) => put(s.a[0], s.a[2], 0.3, -1 - i));
      for (const [k, list] of grid) {
        const [cx, cz] = k.split(',').map(Number) as [number, number];
        const near = [];
        for (let i = -1; i <= 1; i++)
          for (let j = -1; j <= 1; j++) near.push(...(grid.get(`${cx + i},${cz + j}`) ?? []));
        for (const p of list) {
          for (const q of near) {
            if (q.id <= p.id || (p.id < 0 && q.id < 0)) continue;
            pairs++;
            const d = Math.hypot(p.x - q.x, p.z - q.z);
            if (d < (p.r + q.r) * 0.95)
              bad.push(`${p.x.toFixed(1)},${p.z.toFixed(1)} d=${d.toFixed(2)}`);
          }
        }
      }
    }
    expect(pairs).toBeGreaterThan(1000);
    expect(bad).toEqual([]);
  });
});
