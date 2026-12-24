import { describe, expect, it } from 'vitest';
import { LAYOUT, surfaceHeight } from '../src/city/layout';
import { onGreen, planRiverPark } from '../src/infra/riverPark';
import { chords, planParkLife } from '../src/neon/parkLife';
import { robotBody } from '../src/neon/robotBodies';
import { RobotKind } from '../src/neon/robots';
import { loopAt, type Loop, type V3 } from '../src/neon/sidewalks';

const life = planParkLife(LAYOUT);
const plan = planRiverPark(LAYOUT);
const gap = (a: readonly number[], b: readonly number[]): number =>
  Math.hypot((a[0] ?? 0) - (b[0] ?? 0), (a[2] ?? 0) - (b[2] ?? 0));

function toPath(kind: 'bike' | 'walk', x: number, z: number): number {
  let best = Infinity;
  for (const { pts } of plan.paths.filter((p) => p.kind === kind))
    for (let i = 0; i + 1 < pts.length; i++) {
      const [a, b] = [pts[i] as V3, pts[i + 1] as V3];
      if (Math.abs(a[0] - x) > 40) continue;
      const [dx, dz] = [b[0] - a[0], b[2] - a[2]];
      const t = ((x - a[0]) * dx + (z - a[2]) * dz) / (dx * dx + dz * dz || 1);
      const k = Math.min(Math.max(t, 0), 1);
      best = Math.min(best, Math.hypot(x - a[0] - dx * k, z - a[2] - dz * k));
    }
  return best;
}

function* along(loop: Loop, speed: number): Generator<ReturnType<typeof loopAt>> {
  const total = 2 * gap(loop.a, loop.b) + 2 * loop.shift;
  for (let d = 0; d < total; d += 1.5) yield loopAt(loop, d / total, speed, 0);
}

describe('한강공원의 사람과 탈것', () => {
  it('같은 layout은 같은 배치를 내고, 돗자리와 길에 사람이 있다', () => {
    expect(planParkLife(LAYOUT)).toEqual(life);
    expect(life.seats.length).toBeGreaterThan(400);
    expect(life.walks.flatMap((w) => w.phases).length).toBeGreaterThan(300);
    expect(life.rides.flatMap((w) => w.phases).length).toBeGreaterThan(300);
    expect(life.pads.length).toBeGreaterThan(10);
    expect(life.errands.length).toBeGreaterThan(10);
  });

  it('산책로와 자전거 도로를 벗어나지 않고 둔치 바닥을 딛는다', () => {
    const bad: string[] = [];
    for (const [kind, tracks, half] of [
      ['walk', life.walks, 1.35],
      ['bike', life.rides, 1.35],
    ] as const)
      for (const { loop, speed } of tracks)
        for (const p of along(loop, speed)) {
          const off = toPath(kind, p.x, p.z);
          if (off > half) bad.push(`${kind} ${p.x.toFixed(1)},${p.z.toFixed(1)} ${off.toFixed(2)}`);
          if (Math.abs(surfaceHeight(p.x, p.z) - p.y) > 0.05) bad.push(`height ${kind}`);
        }
    expect(bad).toEqual([]);
  });

  it('굽은 토막은 끝에서 끊기지 않고 나아가는 쪽을 본다', () => {
    const w = life.rides.find((r) => Math.abs(r.loop.bow ?? 0) > 1);
    expect(w).toBeDefined();
    if (!w) return;
    const total = 2 * gap(w.loop.a, w.loop.b) + 2 * w.loop.shift;
    for (let d = 0; d < total; d += 0.05) {
      const p = loopAt(w.loop, d / total, w.speed, 0);
      const q = loopAt(w.loop, (d + 0.05) / total, w.speed, 0);
      const step = Math.hypot(q.x - p.x, q.z - p.z);
      expect(step).toBeLessThan(0.09);
      expect(((q.x - p.x) * p.fx + (q.z - p.z) * p.fz) / step).toBeGreaterThan(0.97);
    }
  });

  it('앉은 사람은 서로, 텐트, 오가는 로봇, 내려앉는 드론과 겹치지 않는다', () => {
    const { seats } = life;
    const bad: string[] = [];
    seats.forEach(({ p }, i) => {
      for (let j = i + 1; j < seats.length; j++)
        if (gap(p, seats[j]?.p ?? p) < 0.6) bad.push(`seat ${i} ${j}`);
      for (const { p: q, size } of plan.items.filter((t) => t.kind === 'tent'))
        if (gap(p, q) < size / 2) bad.push(`tent ${i}`);
      for (const q of life.pads) if (gap(p, q) < 1.5) bad.push(`pad ${i}`);
      for (const { a, b } of life.errands) {
        const n = Math.ceil(gap(a, b) / 0.2);
        for (let k = 0; k <= n; k++)
          if (gap(p, [a[0] + ((b[0] - a[0]) * k) / n, 0, a[2] + ((b[2] - a[2]) * k) / n]) < 0.55)
            bad.push(`errand ${i}`);
      }
    });
    expect(bad).toEqual([]);
  });

  it('앉은 사람, 오가는 로봇, 착륙 자리는 나무, 그늘막, 앉음 계단과 겹치지 않는다', () => {
    const { greens } = plan;
    expect(greens.length).toBeGreaterThan(300);
    expect(life.seats.filter((s) => onGreen(greens, s.p, 0.25))).toEqual([]);
    expect(life.waiting.filter((w) => onGreen(greens, w.p, 0.3))).toEqual([]);
    expect(life.pads.filter((p) => onGreen(greens, p, 1.5))).toEqual([]);
    const cut = life.errands.filter(({ a, b }) => {
      const n = Math.ceil(gap(a, b) / 0.1);
      return Array.from({ length: n + 1 }, (_, k): V3 => {
        const t = k / n;
        return [a[0] + (b[0] - a[0]) * t, a[1], a[2] + (b[2] - a[2]) * t];
      }).some((p) => onGreen(greens, p, 0.3));
    });
    expect(cut).toEqual([]);
  });

  it('곧은 길은 한 토막으로 이어지고 되접힌 길은 잘린다', () => {
    const line = Array.from({ length: 11 }, (_, i): V3 => [i * 8, 0, 0]);
    expect(chords(line, 0.3)).toEqual([{ a: [0, 0, 0], b: [80, 0, 0], bow: 0 }]);
    const fold = [...line, ...line.slice(0, 6).reverse()];
    for (const c of chords(fold, 0.3)) expect(gap(c.a, c.b)).toBeGreaterThan(30);
  });

  it('내려앉은 드론은 잔디에 닿는다', () => {
    const { pos } = robotBody(RobotKind.hover, true);
    let low = Infinity;
    for (let i = 1; i < pos.length; i += 3) low = Math.min(low, pos[i] ?? 0);
    expect(Math.abs(low - 2.03)).toBeLessThan(0.02);
  });
});
