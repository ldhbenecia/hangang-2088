import { describe, expect, it } from 'vitest';
import { LAYOUT, buildingContaining, districtAt } from '../src/city/layout';
import { BigKind, RobotMode } from '../src/neon/robots';
import { STAND, WAIT, WALK, planStreetLife } from '../src/neon/walkers';

const life = planStreetLife(LAYOUT);
const standing = life.walkers.filter((w) => w.kind === WAIT || (w.kind === STAND && w.sit === 0));
const walking = life.walkers.filter((w) => w.kind === WALK);
const docked = life.big.filter(
  (r) => r.mode === RobotMode.stay && (r.kind === BigKind.hauler || r.kind === BigKind.collector),
);

const gap = (a: readonly number[], b: readonly number[]): number =>
  Math.hypot((a[0] ?? 0) - (b[0] ?? 0), (a[2] ?? 0) - (b[2] ?? 0));

// 서로 link m 안에 이어 선 몸의 묶음 크기
function groups(at: readonly (readonly number[])[], link: number): number[] {
  const cells = new Map<string, number[]>();
  const cell = (v: number | undefined): number => Math.floor((v ?? 0) / link);
  at.forEach((p, i) => {
    const k = `${cell(p[0])},${cell(p[2])}`;
    cells.set(k, [...(cells.get(k) ?? []), i]);
  });
  const seen = new Set<number>();
  return at.map((_, first) => {
    const todo = [first];
    let n = 0;
    for (let i = todo.pop(); i !== undefined; i = todo.pop()) {
      if (seen.has(i)) continue;
      seen.add(i);
      n++;
      const p = at[i] ?? [];
      for (let u = -1; u <= 1; u++)
        for (let v = -1; v <= 1; v++)
          for (const j of cells.get(`${cell(p[0]) + u},${cell(p[2]) + v}`) ?? [])
            if (!seen.has(j) && gap(p, at[j] ?? []) < link) todo.push(j);
    }
    return n;
  });
}

describe('거리에 서 있는 몸', () => {
  it('어느 구역에서도 선 사람이 걷는 사람보다 적고, 도시 전체로는 절반이 안 된다', () => {
    expect(standing.length).toBeLessThan(walking.length / 2);
    const count = (list: typeof standing, d: string): number =>
      list.filter((w) => districtAt(w.a[0], w.a[2]) === d).length;
    for (const d of new Set(standing.map((w) => districtAt(w.a[0], w.a[2]))))
      expect(count(standing, d), d).toBeLessThan(count(walking, d));
  });

  it('한 무리는 여섯을 넘지 않는다', () => {
    const still = [...life.robots, ...life.big].filter((r) => r.mode === RobotMode.stay);
    const all = [...standing, ...still].map((b) => b.a);
    expect(Math.max(...groups(all, 1.4))).toBeLessThanOrEqual(6);
  });

  it('수거와 화물 로봇은 벽 옆에 길을 따라 서고, 한 변에 하나씩이며 둘레에 선 사람이 없다', () => {
    expect(docked.length).toBeGreaterThan(20);
    for (const r of docked) {
      const [x, y, z] = r.a;
      const beside = [1, -1].some((k) =>
        Array.from({ length: 12 }, (_, i) => 2.3 + i * 0.2).some(
          (d) =>
            buildingContaining(
              LAYOUT,
              x + Math.cos(r.yaw) * d * k,
              y + 1.1,
              z - Math.sin(r.yaw) * d * k,
            ) !== null,
        ),
      );
      expect(beside, `${x},${z}`).toBe(true);
      expect(docked.filter((o) => o !== r && gap(o.a, r.a) < 50)).toEqual([]);
      expect(standing.filter((w) => gap(w.a, r.a) < 2.5)).toEqual([]);
    }
  });

  it('인도를 걷는 사람은 되돌아서지 않고 15 m 넘게 지나가며, 문이 없는 끝은 긴 길에만 있다', () => {
    const paths = walking.filter((w) => w.door && districtAt(w.a[0], w.a[2]) !== 'riverside');
    const back = walking.filter((w) => !w.door && districtAt(w.a[0], w.a[2]) !== 'riverside');
    expect(back.length).toBeLessThan(walking.length * 0.01); // 공원 산책로가 구역 경계를 넘는 몫
    expect(paths.length).toBeGreaterThan(35000);
    for (const w of paths) {
      const len = gap(w.a, w.b);
      expect(len).toBeGreaterThan(14.9);
      if (Math.min(w.shift, w.door ?? 0) < 0.1) expect(len).toBeGreaterThan(23.9);
    }
  });

  it('가지치기 로봇은 가로수 옆 차로에만 선다', () => {
    const trees = LAYOUT.slots.filter((s) => s.kind === 'tree');
    for (const r of life.big.filter((b) => b.kind === BigKind.pruner))
      expect(trees.some((t) => Math.hypot(t.x - r.a[0], t.z - r.a[2]) < 7.5)).toBe(true);
  });
});
