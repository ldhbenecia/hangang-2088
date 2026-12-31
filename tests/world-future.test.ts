import { describe, expect, it } from 'vitest';
import { sampleTile } from '../src/world/format/sample';
import { anchorsOf } from '../src/world/future/anchors';
import { arcShape } from '../src/world/future/arcs';
import { buildCell, buildModel, type FutureCell } from '../src/world/future/build';
import { planLinks } from '../src/world/future/links';
import type { FutureMesh } from '../src/world/future/mesh';
import type { Plan, PlanArc, PlanTower } from '../src/world/future/plan';
import { sectionRing, riseOf, type Section } from '../src/world/future/shape';
import { futureSolids } from '../src/world/future/solids';
import { FORMS, formOf, towerShape } from '../src/world/future/towers';
import { makePlan } from '../src/world/future/zoning';

const tower = (seed: number, o: Partial<PlanTower> = {}): PlanTower => ({
  name: '보기로 타워 1',
  x: 0,
  z: 0,
  w: 60,
  d: 48,
  rot: 0.3,
  block: 0,
  seed,
  ground: 30,
  height: 240,
  ...o,
});
const arc = (form: PlanArc['form']): PlanArc => ({
  name: '보기 아크',
  form,
  x: 0,
  z: 0,
  w: form === 'spine' ? 800 : 200,
  d: 120,
  rot: 0,
  height: 260,
  ground: 30,
  feet: [
    { x: -40, z: -40, w: 40, d: 40, rot: 0, ground: 30 },
    { x: 40, z: 40, w: 40, d: 40, rot: 0, ground: 30 },
  ],
});
const planOf = (towers: PlanTower[], arcs: PlanArc[] = []): Plan => ({
  ...makePlan([sampleTile()]),
  decks: [],
  links: [],
  tubes: [],
  stations: [],
  piers: [],
  towers,
  arcs,
});

// 닫힌 덩어리의 부호 있는 부피. 면이 안쪽을 보면 음수가 된다
function volume(m: FutureMesh): number {
  let sum = 0;
  const p = (i: number, k: number): number => m.position[(m.index[i] as number) * 3 + k] as number;
  for (let i = 0; i < m.index.length; i += 3) {
    sum +=
      p(i, 0) * (p(i + 1, 1) * p(i + 2, 2) - p(i + 1, 2) * p(i + 2, 1)) -
      p(i, 1) * (p(i + 1, 0) * p(i + 2, 2) - p(i + 1, 2) * p(i + 2, 0)) +
      p(i, 2) * (p(i + 1, 0) * p(i + 2, 1) - p(i + 1, 1) * p(i + 2, 0));
  }
  return sum / 6;
}

const seeds = Array.from({ length: 80 }, (_, i) => i * 7919 + 3);

describe('타워', () => {
  it('씨앗이 같으면 모양이 같고 형태가 모두 나온다', () => {
    expect(towerShape(tower(5))).toEqual(towerShape(tower(5)));
    expect(new Set(seeds.map((s) => formOf(tower(s)))).size).toBe(FORMS.length);
  });

  it('몸통은 목표 높이에 닿고 땅 위로 떠 있으며 좌표가 모두 유한하다', () => {
    for (const s of seeds) {
      const t = tower(s);
      const solid = towerShape(t).volumes.filter((v) => v.solid);
      const top = Math.max(...solid.flatMap((v) => v.secs.map((q) => q.y)));
      expect(top).toBeGreaterThan(t.height * 0.9);
      expect(top).toBeLessThan(t.height * 1.15);
      const m = buildCell(
        buildModel(planOf([t])),
        buildModel(planOf([t])).cells[0] as FutureCell,
        'near',
      );
      expect(m?.position.every(Number.isFinite)).toBe(true);
      expect(volume(m as FutureMesh)).toBeGreaterThan(0);
    }
  });

  it('먼 모습은 가까운 모습보다 가볍다', () => {
    const model = buildModel(planOf(seeds.slice(0, 20).map((s) => tower(s))));
    const count = (d: 'near' | 'far') =>
      model.cells.reduce((n, c) => n + (buildCell(model, c, d)?.index.length ?? 0) / 3, 0);
    expect(count('far')).toBeLessThan(count('near'));
    expect(count('near') / 20).toBeLessThan(4500);
  });

  it('단면 고리는 위에서 볼 때 반시계다', () => {
    const r = sectionRing({ y: 0, u: 3, v: 2, w: 20, d: 12, r: 3, turn: 0.4 }, 3);
    const area = r.reduce((n, [u, v], i) => {
      const [p, q] = r[(i + 1) % r.length] as [number, number];
      return n + u * q - p * v;
    }, 0);
    expect(area).toBeLessThan(0);
  });
});

describe('스카이브리지', () => {
  it('가까운 두 타워를 잇고 사이에 선 타워는 지나지 않는다', () => {
    const pair = [tower(11), tower(12, { x: 130 })];
    const links = planLinks(pair, pair.map(towerShape));
    expect(links.length).toBe(1);
    expect(links[0]?.from[1]).toBeGreaterThan(90);
    const wall = [tower(11), tower(13, { x: 80, w: 30, d: 90, rot: 0 }), tower(12, { x: 170 })];
    const past = planLinks(wall, wall.map(towerShape)).filter((l) => l.a === 0 && l.b === 2);
    expect(past).toHaveLength(0);
  });
});

describe('아크', () => {
  it.each(['bridge', 'terrace', 'ring', 'spine', 'spire'] as const)('%s가 그려진다', (form) => {
    const a = arc(form);
    expect(arcShape(a)).toEqual(arcShape(a));
    const model = buildModel(planOf([], [a]));
    const far = buildCell(model, model.cells[0] as FutureCell, 'far');
    expect(far?.position.every(Number.isFinite)).toBe(true);
    expect(volume(far as FutureMesh)).toBeGreaterThan(0);
  });

  it('고리의 이웃한 마디는 모서리의 자리와 높이가 같다', () => {
    const wedges = arcShape(arc('ring')).volumes.filter((v) => v.secs[0]?.pts);
    const edge = (i: number, side: number): number[] => {
      const s = (wedges[i % wedges.length] as (typeof wedges)[number]).secs[1] as Section;
      return (side ? [1, 2] : [0, 3]).flatMap((k) => {
        const [u, v] = s.pts?.[k] as readonly [number, number];
        return [u, v, s.y + riseOf(s, u, v)];
      });
    };
    expect(wedges.length).toBeGreaterThan(40);
    wedges.forEach((_, i) => {
      const next = edge(i + 1, 0);
      edge(i, 1).forEach((v, k) => expect(v).toBeCloseTo(next[k] as number, 6));
    });
  });

  it('충돌 상자의 id는 음수이고 구조물마다 하나다', () => {
    const solids = futureSolids(
      buildModel(planOf([tower(1), tower(2, { x: 300 })], [arc('ring')])),
    );
    expect(solids.every((s) => s.id < 0 && s.y1 > s.y0)).toBe(true);
    expect(new Set(solids.map((s) => s.id)).size).toBe(3);
  });
});

describe('간판과 홀로그램 자리', () => {
  it('면은 타워 바깥을 보고, 앞을 막는 타워가 없다', () => {
    const many = seeds.map((s, i) => tower(s, { x: (i % 9) * 140, z: Math.floor(i / 9) * 140 }));
    const { faces } = anchorsOf(buildModel(planOf(many)));
    expect(faces.length).toBeGreaterThan(8);
    for (const f of faces) {
      const t = many.find((q) => q.seed === f.seed) as PlanTower;
      expect(Math.hypot(f.nx, f.nz)).toBeCloseTo(1);
      expect((f.x - t.x) * f.nx + (f.z - t.z) * f.nz).toBeGreaterThan(0);
      expect(f.y).toBeGreaterThan(t.ground);
    }
  });

  it('고리와 계단 산의 빈 가운데에 큰 홀로그램 자리를 낸다', () => {
    const { holos } = anchorsOf(
      buildModel(planOf([], [arc('ring'), arc('terrace'), arc('spine')])),
    );
    expect(holos.map((h) => h.place)).toEqual(['void', 'void']);
  });
});
