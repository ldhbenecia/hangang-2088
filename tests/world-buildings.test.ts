import { describe, expect, it } from 'vitest';
import { buildTileBuildings, type BuildingInput, type RoadInput } from '../src/world/buildings';
import {
  cleanRing,
  insetRing,
  orientedBox,
  signedArea,
  toShape,
  triangulate,
} from '../src/world/buildings/outline';
import { mainFront, NeighbourIndex, readEdges, RoadIndex } from '../src/world/buildings/street';
import { OUTLINES } from './world-outlines';

const rect = (x: number, z: number, w: number, d: number): number[] => [
  x,
  z,
  x + w,
  z,
  x + w,
  z + d,
  x,
  z + d,
];
const make = (rings: number[][], o: Partial<BuildingInput> = {}): BuildingInput => ({
  id: 1,
  rings,
  height: 12,
  use: 'shop',
  baseY: 0,
  ...o,
});
const road = (pts: number[], rank = 1, halfWidth = 4): RoadInput => ({ pts, rank, halfWidth });

const all = OUTLINES.map((o, i) => make(o.rings, { id: 100 + i, height: o.height, use: o.use }));
const streets = [road([-20, -8, 700, -8], 3, 6)];

describe('윤곽', () => {
  it('닫는 점, 겹친 점, 일직선 위의 점을 없앤다', () => {
    expect(cleanRing([0, 0, 5, 0, 5, 0, 10, 0, 10, 10, 0, 10, 0, 0])).toHaveLength(4);
  });

  it('감는 방향을 맞추고 못 쓰는 윤곽은 버린다', () => {
    for (const ring of [rect(0, 0, 10, 6), [0, 0, 0, 6, 10, 6, 10, 0]]) {
      const s = toShape([ring, rect(3, 2, 3, 2)]);
      expect(signedArea(s?.outer ?? [])).toBeCloseTo(-60);
      expect(signedArea(s?.holes[0] ?? [])).toBeCloseTo(6);
      expect(s?.area).toBeCloseTo(54);
    }
    expect(toShape([[0, 0, 10, 0]])).toBeNull();
    expect(toShape([[0, 0, 10, 0, 20, 0.01]])).toBeNull();
    expect(toShape([])).toBeNull();
  });

  it('구멍을 뺀 넓이만큼 삼각형을 낸다', () => {
    for (const o of OUTLINES) {
      const s = toShape(o.rings);
      if (!s) throw new Error(o.name);
      const pts = [...s.outer, ...s.holes.flat()];
      const t = triangulate(s.outer, s.holes);
      let area = 0;
      for (let i = 0; i < t.length; i += 3)
        area -= signedArea([0, 1, 2].map((k) => pts[t[i + k] ?? 0] ?? { x: 0, z: 0 }));
      expect(area, o.name).toBeCloseTo(s.area, 1);
    }
  });

  it('너무 많이 들이면 null을 준다', () => {
    const s = toShape([rect(0, 0, 10, 6)]);
    expect(signedArea(insetRing(s?.outer ?? [], 1) ?? [])).toBeCloseTo(-32);
    expect(insetRing(s?.outer ?? [], 3.5)).toBeNull();
  });

  it('기운 네모의 상자를 찾는다', () => {
    const c = Math.cos(0.5);
    const n = Math.sin(0.5);
    const ring = [-10, -3, 10, -3, 10, 3, -10, 3].map((_, i, a) => {
      const x = a[i - (i % 2)] ?? 0;
      const z = a[i - (i % 2) + 1] ?? 0;
      return i % 2 === 0 ? c * x + n * z + 50 : -n * x + c * z + 20;
    });
    const b = orientedBox(toShape([ring])?.outer ?? []);
    expect(b.w).toBeCloseTo(20);
    expect(b.d).toBeCloseTo(6);
    expect(b.x).toBeCloseTo(50);
    expect(b.fill).toBeCloseTo(1);
    expect(Math.abs(Math.sin(b.rotY - 0.5))).toBeCloseTo(0);
  });
});

describe('길에 면한 벽', () => {
  const edgesOf = (rings: number[][], roads: RoadInput[], others: number[][] = []) => {
    const self = { shape: toShape(rings) ?? never(), top: 12 };
    const rest = others.map((o) => ({ shape: toShape([o]) ?? never(), top: 12 }));
    return readEdges(
      self.shape.outer,
      new RoadIndex(roads),
      new NeighbourIndex([self, ...rest]),
      self,
    );
  };

  it('큰길 쪽 벽이 정면이다', () => {
    const e = edgesOf(
      [rect(0, 0, 12, 10)],
      [road([-50, -8, 50, -8], 3, 6), road([15, -50, 15, 50], 0, 2)],
    );
    const f = e[mainFront(e)];
    expect(f?.n.z).toBeCloseTo(-1);
    expect(e.filter((x) => x.rank >= 0)).toHaveLength(2);
  });

  it('맞붙은 벽과 앞이 막힌 벽은 길에 면하지 않는다', () => {
    const roads = [road([14, -50, 14, 50], 1, 2)];
    const open = edgesOf([rect(0, 0, 8, 8)], roads);
    expect(open.some((e) => e.rank === 1)).toBe(true);
    const shut = edgesOf([rect(0, 0, 8, 8)], roads, [rect(8, 0, 3, 8)]);
    expect(shut.some((e) => e.rank >= 0)).toBe(false);
    expect(shut.filter((e) => e.partyTop === 12)).toHaveLength(1);
  });

  it('길이 없으면 가장 긴 벽이 정면이다', () => {
    const e = edgesOf([rect(0, 0, 20, 5)], []);
    expect(e[mainFront(e)]?.len).toBeCloseTo(20);
  });
});

function never(): never {
  throw new Error('bad ring');
}

describe('타일의 건물', () => {
  it.each(['near', 'mid'] as const)('%s: 윤곽 스무 개가 깨지지 않는다', (level) => {
    const m = buildTileBuildings({ buildings: all, roads: streets }, level);
    if (!m) throw new Error('empty');
    const verts = m.position.length / 3;
    expect([...m.position, ...m.aFace].every(Number.isFinite)).toBe(true);
    expect(Math.max(...m.index)).toBeLessThan(verts);
    expect(m.aWall).toHaveLength(verts * 4);
    expect([...m.ids]).toEqual(all.map((b) => b.id));
    expect(m.starts[m.ids.length]).toBe(m.index.length);
    all.forEach((b, i) => {
      const [a, z] = [m.starts[i] ?? 0, m.starts[i + 1] ?? 0];
      expect(z, OUTLINES[i]?.name).toBeGreaterThan(a);
      const xs = b.rings[0] ? Array.from(b.rings[0]).filter((_, k) => k % 2 === 0) : [];
      let top = 0;
      for (let k = a; k < z; k++) {
        const v = (m.index[k] ?? 0) * 3;
        expect(m.position[v]).toBeGreaterThan(Math.min(...xs) - 3);
        expect(m.position[v]).toBeLessThan(Math.max(...xs) + 3);
        top = Math.max(top, m.position[v + 1] ?? 0);
      }
      expect(top, OUTLINES[i]?.name).toBeGreaterThan(b.height * 0.9);
    });
  });

  it('법선이 감는 방향과 같다', () => {
    const m = buildTileBuildings({ buildings: all, roads: streets }, 'near');
    if (!m) throw new Error('empty');
    let bad = 0;
    for (let i = 0; i < m.index.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => (m.index[i + k] ?? 0) * 3) as [number, number, number];
      const p = (v: number, k: number): number => m.position[v + k] ?? 0;
      const e = [0, 1, 2].map((k) => p(b, k) - p(a, k)) as [number, number, number];
      const f = [0, 1, 2].map((k) => p(c, k) - p(a, k)) as [number, number, number];
      const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
      const dot = n.reduce((s, v, k) => s + v * (m.normal[a + k] ?? 0), 0);
      if (dot < -1e-3) bad++;
    }
    expect(bad).toBe(0);
  });

  it('같은 입력은 같은 결과를 내고, 이웃이 없어도 그 건물은 그대로다', () => {
    const a = buildTileBuildings({ buildings: all, roads: streets }, 'near');
    const b = buildTileBuildings({ buildings: all, roads: streets }, 'near');
    expect(a).toEqual(b);
    const one = buildTileBuildings({ buildings: [all[0] ?? never()], roads: streets }, 'near');
    expect(one?.position).toEqual(a?.position.slice(0, one?.position.length));
  });

  it('길가 상가의 1층에는 진열창이 있고 뒤쪽 벽에는 없다', () => {
    const m = buildTileBuildings(
      { buildings: [make([rect(0, 0, 20, 12)])], roads: streets },
      'near',
    );
    if (!m) throw new Error('empty');
    const shops: number[] = [];
    for (let v = 0; v < m.position.length / 3; v++)
      if (m.aInfo[v * 4] === 0x4980) shops.push(m.position[v * 3 + 2] ?? NaN); // half float 11 = 발광 5 × 2 + 가게 1
    expect(shops.length).toBeGreaterThanOrEqual(8);
    expect(new Set(shops)).toEqual(new Set([0]));
  });

  it('빈 타일은 null이다', () => {
    expect(buildTileBuildings({ buildings: [], roads: [] }, 'near')).toBeNull();
  });
});

it('격자 철탑은 부재만 세우고 면이 바깥을 본다', () => {
  const ring = [0, 0, 20, 0, 20, 20, 0, 20];
  const tower = { id: 7, rings: [ring], height: 60, use: 'mast' as const, baseY: 5 };
  const [near, far] = (['near', 'far'] as const).map((l) =>
    buildTileBuildings({ buildings: [tower], roads: [] }, l)!,
  );
  expect(near!.bounds.min[1]).toBeCloseTo(5, 0);
  expect(near!.bounds.max[1]).toBeGreaterThan(64);
  expect(far!.index.length).toBeLessThan(near!.index.length / 1.8);
  expect(near!.index.length / 3).toBeLessThan(1500);
  // 닫힌 부재의 부호 있는 부피가 양수면 면이 바깥을 본다
  const p = near!.position;
  let volume = 0;
  for (let i = 0; i < near!.index.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => {
      const j = near!.index[i + k]! * 3;
      return [p[j]! - 10, p[j + 1]! - 35, p[j + 2]! - 10];
    }) as [number[], number[], number[]];
    volume +=
      a[0]! * (b[1]! * c[2]! - b[2]! * c[1]!) -
      a[1]! * (b[0]! * c[2]! - b[2]! * c[0]!) +
      a[2]! * (b[0]! * c[1]! - b[1]! * c[0]!);
  }
  expect(volume).toBeGreaterThan(0);
});
