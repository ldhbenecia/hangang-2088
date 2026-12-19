import { describe, expect, it } from 'vitest';
import { LAYOUT, highwaySamples, surfaceHeight, terrainHeight } from '../src/city/layout';
import { CAMERA_PRESETS, type CameraPose } from '../src/core/cameraPoses';
import {
  bridgePaths,
  groundPaths,
  highwayPath,
  vehicleStreams,
  type Path,
} from '../src/neon/lanes';
import { RobotMode } from '../src/neon/robots';
import { Pavement, loopAt } from '../src/neon/sidewalks';
import { crossingWindows, planTraffic } from '../src/neon/signals';
import {
  STAND,
  WAIT,
  WALK,
  type Walker,
  crossingAt,
  crossingPlan,
  planStreetLife,
} from '../src/neon/walkers';

const { walkers, robots } = planStreetLife(LAYOUT);
const roads = LAYOUT.roads.filter((r) => r.kind !== 'stair');
const pave = new Pavement(LAYOUT);
type Crosser = Pick<Walker, 'kind' | 'a' | 'b' | 'speed' | 'road' | 's'> & { rnd: number };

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

describe('연석 안쪽 대기', () => {
  const still = [
    ...walkers.filter((w) => w.kind === WAIT).flatMap((w) => [w.a, w.b]),
    ...walkers.filter((w) => w.kind === STAND).map((w) => w.a),
    ...robots.filter((r) => r.mode !== RobotMode.track).flatMap((r) => [r.a, r.b]),
  ];

  it('서 있는 사람과 로봇, 건너기 전후 자리는 차도 밖 보도 판 위다', () => {
    expect(still.length).toBeGreaterThan(1000);
    const bad = still
      .filter(([x, , z]) => roadGap(x, z) < 0 || !pave.on(x, z, 0))
      .map((p) => p.map((v) => v.toFixed(1)).join(','));
    expect(bad).toEqual([]);
  });

  it('보행 신호가 아닐 때 차도 안에 있는 사람·로봇 표본은 없다', () => {
    const paths: Path[] = [
      ...groundPaths(LAYOUT.roads, (x, z) => surfaceHeight(x, z)),
      ...bridgePaths(LAYOUT.bridges),
      ...LAYOUT.highways.map((h) => highwayPath(h.id, highwaySamples(h, 6), h.closed)),
    ];
    const plan = planTraffic(LAYOUT.roads, paths, vehicleStreams(paths, LAYOUT.highways));
    const table = crossingWindows(plan, paths);
    const crossers = [
      ...walkers
        .filter((w) => w.kind === WAIT)
        .map((w): Crosser => ({ ...w, rnd: w.delay / 6.28 })),
      ...robots
        .filter((r) => r.mode === RobotMode.cross)
        .map((r): Crosser => ({ ...r, kind: WAIT, rnd: r.seed })),
    ];
    let onRoad = 0;
    const bad: string[] = [];
    crossers.forEach((g, i) => {
      if (i % 5 !== 0) return;
      const win = table(g.road, g.s);
      if (win.period <= 0) return; // 신호가 없는(차가 다니지 않는) 길은 제 주기로 건넌다
      const cp = crossingPlan(g, win, g.rnd);
      for (let t = 0; t < 3 * win.period; t += win.period / 23) {
        const f = crossingAt(g, cp, t);
        const x = g.a[0] + (g.b[0] - g.a[0]) * f;
        const z = g.a[2] + (g.b[2] - g.a[2]) * f;
        if (roadGap(x, z) >= 0) continue;
        onRoad++;
        const k = (((t - win.open[0]) % win.period) + win.period) % win.period;
        if (k > win.open[1] - win.open[0] + 1e-6)
          bad.push(`${x.toFixed(1)},${z.toFixed(1)} t=${t.toFixed(1)}`);
      }
    });
    expect(onRoad).toBeGreaterThan(500);
    expect(bad).toEqual([]);
  });
});

describe('거리 카메라 앞', () => {
  const cams = Object.values<CameraPose>(CAMERA_PRESETS)
    .map((p) => p.position)
    .filter(([x, y, z]) => y - terrainHeight(x, z) < 12);

  it('거리 높이 프리셋 카메라 2 m 안에는 사람과 로봇이 오지 않는다', () => {
    expect(cams.length).toBeGreaterThan(0);
    const near = (x: number, z: number): boolean =>
      cams.some(([cx, , cz]) => Math.hypot(x - cx, z - cz) < 2);
    const tracks = [
      ...walkers.filter((w) => w.kind === WALK),
      ...robots.filter((r) => r.mode === RobotMode.track),
    ];
    const bad: string[] = [];
    for (const g of tracks) {
      const [cx, , cz] = g.a;
      if (!cams.some(([x, , z]) => Math.hypot(x - cx, z - cz) < 400)) continue;
      const L = 2 * Math.hypot(g.b[0] - g.a[0], g.b[2] - g.a[2]) + 2 * g.shift;
      for (let k = 0; k < 200; k++) {
        const p = loopAt(g, 0, 1, (k / 200) * L);
        if (near(p.x, p.z)) bad.push(`${p.x.toFixed(1)},${p.z.toFixed(1)}`);
      }
    }
    for (const g of [
      ...walkers.filter((w) => w.kind !== WALK),
      ...robots.filter((r) => r.mode !== RobotMode.track),
    ])
      if (near(g.a[0], g.a[2]) || near(g.b[0], g.b[2])) bad.push(g.a.join(','));
    expect(bad).toEqual([]);
  });
});
