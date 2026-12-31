import { readFileSync } from 'node:fs';
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { ringArea, type P2 } from '../src/world/future/blocks';
import { anchorsOf } from '../src/world/future/anchors';
import { beaconsOf } from '../src/world/future/beacons';
import { buildCell, buildModel } from '../src/world/future/build';
import { parsePlan, type PlanBlock, type PlanDeck, type PlanTube } from '../src/world/future/plan';
import { rectsOverlap, ringHitsRect, toLocal } from '../src/world/future/siting';
import { futureSolids } from '../src/world/future/solids';
import { FutureWriter } from '../src/world/future/mesh';
import { buildGlow } from '../src/world/future/waistGlow';
import { emitTube } from '../src/world/future/waistEmit';
import { planDeckLinks, planDecks, type WaistHouse } from '../src/world/future/waist';

const square = (x: number, z: number, s: number): P2[] => [
  { x: x - s, z: z + s },
  { x: x + s, z: z + s },
  { x: x + s, z: z - s },
  { x: x - s, z: z - s },
];
const block = (id: number, x: number, o: Partial<PlanBlock> = {}): PlanBlock => ({
  id,
  kind: 'deck',
  seed: 77 + id,
  ring: square(x, 0, 60),
  low: 30,
  high: 30,
  height: 0,
  deckY: 64,
  front: 30,
  ...o,
});
const widths = [30, 12, 8, 8];
const house = (x: number, z: number, top: number, keep = false): WaistHouse => ({
  x,
  z,
  top,
  keep,
  ring: square(x, z, 8),
});
describe('덱', () => {
  it('블록의 일부만 덮고 땅 안에 머문다', () => {
    const decks = planDecks([block(0, 0)], [widths], [[]], [], []);
    const covered = decks.reduce((n, d) => n + d.w * d.d, 0);
    expect(covered / Math.abs(ringArea(block(0, 0).ring))).toBeGreaterThan(0.12);
    expect(covered / Math.abs(ringArea(block(0, 0).ring))).toBeLessThan(0.4);
    expect(decks.every((d) => Math.abs(d.x) < 60 && Math.abs(d.z) < 60)).toBe(true);
  });

  it('덱보다 높은 건물, 보존 건물의 둘레, 타워를 피한다', () => {
    const tall = house(0, 50, 90);
    const low = house(-40, 50, 45);
    const old = house(50, -50, 40, true);
    const tower = { x: -50, z: -20, w: 30, d: 30, rot: 0 };
    const decks = planDecks([block(0, 0)], [widths], [[tall, low]], [old], [tower]);
    expect(decks.length).toBeGreaterThan(0);
    for (const d of decks) {
      expect(ringHitsRect(tall.ring, d)).toBe(false);
      expect(ringHitsRect(old.ring, { ...d, w: d.w + 40, d: d.d + 40 })).toBe(false);
      expect(rectsOverlap(d, tower)).toBe(false);
    }
    expect(decks.some((d) => ringHitsRect(low.ring, d))).toBe(true);
  });

  it('다리는 이웃 블록 한 쌍에 하나이고 높이가 크게 다르면 놓지 않는다', () => {
    const two = [block(0, 0), block(1, 150)];
    const all = planDecks(two, [widths, widths], [[], []], [], []);
    expect(planDeckLinks(all, [])).toHaveLength(1);
    const lifted = all.map((d): PlanDeck => (d.block === 1 ? { ...d, y: d.y + 20 } : d));
    expect(planDeckLinks(lifted, [])).toHaveLength(0);
  });
});

describe('구워 둔 계획', () => {
  const plan = parsePlan(JSON.parse(readFileSync('public/world/v0/plan.json', 'utf8')));

  it('허리가 있고 모든 칸이 유한한 메시로 나온다', () => {
    expect(plan.decks.length).toBeGreaterThan(500);
    expect(plan.stations.some((s) => s.name === '종각')).toBe(true);
    const model = buildModel(plan);
    const sum = { dist: 0, sky: 0, far: 0 };
    const far: { x: number; z: number; count: number }[] = [];
    for (const c of model.cells) {
      for (const d of ['dist', 'sky', 'far'] as const) {
        const m = buildCell(model, c, d);
        const count = (m?.index.length ?? 0) / 3;
        sum[d] += count;
        if (d === 'far') far.push({ x: c.x, z: c.z, count });
        expect(m?.position.every(Number.isFinite)).toBe(true);
      }
    }
    // far는 카메라 둘레 1 km만 그린다. 도시가 넓어져도 가장 빽빽한 자리의 합은 그대로여야 한다
    const around = far.map((a) =>
      far.reduce((n, b) => n + (Math.hypot(a.x - b.x, a.z - b.z) < 1200 ? b.count : 0), 0),
    );
    expect(Math.max(...around)).toBeLessThan(400_000);
    expect(sum.dist).toBeLessThan(600_000); // 늘 모두 들고 있다
    expect(sum.dist).toBeLessThan(sum.far * 0.55);
    expect(sum.sky).toBeLessThan(sum.far);
  });

  it('충돌 상자의 번호는 구조물끼리 겹치지 않는다', () => {
    const kinds = new Map<number, string>();
    for (const s of futureSolids(buildModel(plan))) {
      expect(s.id).toBeLessThan(0);
      expect(s.y1).toBeGreaterThan(s.y0);
      expect(kinds.get(s.id) ?? s.kind).toBe(s.kind);
      kinds.set(s.id, s.kind);
    }
    expect(new Set(kinds.values())).toEqual(
      new Set(['tower', 'arc', 'deck', 'tube', 'station', 'skybridge']),
    );
  });

  it('물에 비칠 불빛은 타워마다 하나, 아크는 하나 넘게 나온다', () => {
    const list = beaconsOf(buildModel(plan));
    expect(list.length).toBeGreaterThan(plan.towers.length + plan.arcs.length - 1);
    for (const b of list) {
      expect(b.top).toBeGreaterThan(b.base);
      expect(b.half).toBeGreaterThan(0);
      expect(Object.values(b).every(Number.isFinite)).toBe(true);
    }
    expect(new Set(list.map((b) => b.color)).size).toBeGreaterThan(4);
  });

  it('타워 사이와 덱 광장의 홀로그램 자리는 타워에 닿지 않는다', () => {
    const { holos } = anchorsOf(buildModel(plan));
    const open = holos.filter((h) => h.place === 'gap' || h.place === 'plaza');
    expect(new Set(open.map((h) => h.place)).size).toBe(2);
    for (const h of open)
      for (const t of plan.towers) {
        if (t.ground + t.height < h.y) continue;
        const [u, v] = toLocal(t, h.x, h.z);
        const gap = Math.hypot(
          Math.max(0, Math.abs(u) - t.w / 2),
          Math.max(0, Math.abs(v) - t.d / 2),
        );
        expect(gap).toBeGreaterThan(h.r);
      }
  });

  it('만나는 튜브끼리 높이가 떨어져 있다', () => {
    const close: string[] = [];
    plan.tubes.forEach((a, i) => {
      for (const b of plan.tubes.slice(i + 1))
        for (let k = 0; k < a.pts.length; k += 3)
          for (let q = 0; q < b.pts.length; q += 3) {
            const [dx, dy, dz] = [0, 1, 2].map(
              (n) => (a.pts[k + n] as number) - (b.pts[q + n] as number),
            ) as [number, number, number];
            if (Math.hypot(dx, dz) < 13 && Math.abs(dy) < 9.5) close.push(`${a.name} ${b.name}`);
          }
    });
    expect(close).toEqual([]);
  });

  it('빛 지도는 역 밑이 밝고 경복궁 안은 어둡다', () => {
    const g = buildGlow(buildModel(plan), 512);
    const at = (x: number, z: number): number[] => {
      const i = Math.floor(((x - g.x) / g.span) * g.size);
      const j = Math.floor(((z - g.z) / g.span) * g.size);
      return [...g.data.slice((j * g.size + i) * 4, (j * g.size + i) * 4 + 4)];
    };
    const s = plan.stations.find((q) => q.name === '종각');
    const [r = 0, green = 0, b = 0, top = 0] = at(s?.x ?? 0, s?.z ?? 0);
    expect(Math.max(r, green, b)).toBeGreaterThan(90);
    expect(top).toBeGreaterThan(20);
    expect(Math.max(...at(-88, -1450).slice(0, 3))).toBeLessThan(10);
  });
});

it('튜브의 양 끝은 바깥을 보는 마개로 막히고 이어지는 토막에는 없다', () => {
  const pts = [0, 60, 0, 40, 60, 0, 80, 60, 0];
  const tube: PlanTube = { name: '3호선', hue: 0, lift: 50, pts, posts: [] };
  const lids = (from: number, to: number): number[] => {
    const m = new FutureWriter(0, 0);
    emitTube(m, { tube, from, to, at: 0 }, 'dist');
    const { position, index } = m.finish()!;
    const out: number[] = [];
    for (let i = 0; i < index.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) =>
        new Vector3().fromArray(position, index[i + k]! * 3),
      ) as [Vector3, Vector3, Vector3];
      const n = b.sub(a).cross(c.sub(a)).normalize();
      if (Math.abs(n.x) > 0.99) out.push(Math.round(n.x));
    }
    return out;
  };
  expect(lids(0, 2)).toEqual([-1, 1]);
  expect(lids(0, 1)).toEqual([-1]);
  expect(lids(1, 2)).toEqual([1]);
});
