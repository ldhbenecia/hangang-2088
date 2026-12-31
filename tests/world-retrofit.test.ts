import { describe, expect, it } from 'vitest';
import {
  buildTileBuildings,
  type BuildingInput,
  type BuildLevel,
  type TileBuildingsMesh,
} from '../src/world/buildings';
import { inputFromTile, roadsFromTile } from '../src/world/buildings/fromTile';
import { BuildingFlag } from '../src/world/format/kinds';
import { sampleTile } from '../src/world/format/sample';

const box = (id: number, o: Partial<BuildingInput> = {}): BuildingInput => ({
  id,
  rings: [[0, 0, 18, 0, 18, 14, 0, 14]],
  height: 15,
  use: 'shop',
  baseY: 10,
  ...o,
});
const roads = [{ pts: [-40, -6, 60, -6], halfWidth: 4, rank: 1 }];
const build = (b: BuildingInput[], level: BuildLevel = 'near'): TileBuildingsMesh => {
  const m = buildTileBuildings({ buildings: b, roads }, level);
  if (!m) throw new Error('empty');
  return m;
};
const topOf = (m: TileBuildingsMesh): number => m.bounds.max[1];
const ids = Array.from({ length: 40 }, (_, i) => 5000 + i * 37);

describe('옛 서울 층의 덧댐', () => {
  it('old는 원래 높이 위로 자라고 keep은 자라지 않는다', () => {
    const grown = ids.filter((id) => topOf(build([box(id)], 'mid')) > 10 + 15 + 2);
    expect(grown.length).toBeGreaterThan(ids.length * 0.8);
    for (const id of ids)
      expect(topOf(build([box(id, { role: 'keep' })], 'mid'))).toBeLessThan(10 + 15 + 2);
  });

  it('덱이 지나는 높이 위로는 증축하지 않는다', () => {
    for (const id of ids) {
      const maxTop = 10 + 15 + 5;
      const m = build([box(id, { role: 'deck', maxTop })], 'mid');
      expect(topOf(m), String(id)).toBeLessThanOrEqual(maxTop);
    }
  });

  it('넓은 옥상은 줄을 맞춰 채우되 덱의 높이를 넘지 않는다', () => {
    const rings = [[0, 0, 110, 0, 110, 80, 0, 80]];
    for (const id of ids.slice(0, 12)) {
      const free = build([box(id, { rings, use: 'station' })]);
      const keep = build([box(id, { rings, use: 'station', role: 'keep' })]);
      expect(free.index.length - keep.index.length, String(id)).toBeGreaterThan(3 * 200);
      expect(free.index.length, String(id)).toBeLessThan(3 * 9000);
      const maxTop = 10 + 15 + 4;
      const low = build([box(id, { rings, use: 'station', role: 'deck', maxTop })]);
      expect(topOf(low), String(id)).toBeLessThanOrEqual(maxTop);
    }
  });

  it('gone은 그리지 않고, 이웃 벽을 가리지도 않는다', () => {
    const next = box(2, { rings: [[18, 0, 30, 0, 30, 14, 18, 14]] });
    const alone = build([box(1)]);
    const both = build([box(1), { ...next, role: 'gone' }]);
    expect(both).toEqual(alone);
    expect(build([box(1), next]).position).not.toEqual(alone.position);
  });

  it('두 LOD의 증축 높이와 간판 자리가 같다', () => {
    for (const id of ids) {
      const [a, b] = [build([box(id)]), build([box(id)], 'mid')];
      expect(a.signWalls, String(id)).toEqual(b.signWalls);
      expect(Math.abs(topOf(a) - topOf(b)), String(id)).toBeLessThan(10);
    }
  });

  it('far는 증축한 실루엣을 지키고 삼각형이 mid의 절반도 안 된다', () => {
    let far = 0;
    let mid = 0;
    for (const id of ids) {
      const f = build([box(id)], 'far');
      const m = build([box(id)], 'mid');
      far += f.index.length;
      mid += m.index.length;
      expect(f.signWalls).toEqual([]);
      expect(topOf(f)).toBeLessThanOrEqual(topOf(m));
      expect(topOf(f), String(id)).toBeGreaterThan(topOf(m) - 10);
    }
    expect(far).toBeLessThan(mid / 2);
  });

  it('낮은 이웃이 붙은 벽도 이웃 지붕 위로는 창이 난다', () => {
    const tall = box(1, { height: 40, role: 'keep' });
    const side = (h: number) => {
      const next = box(2, { height: h, rings: [[18, 0, 30, 0, 30, 14, 18, 14]] });
      const m = build([tall, next], 'far');
      const ys: number[] = [];
      for (let v = 0; v * 3 < m.position.length; v++)
        if (Math.abs((m.position[v * 3] ?? 0) - 18) < 0.01 && (m.normal[v * 3] ?? 0) > 0)
          if ((m.aInfo[v * 4] ?? 0) !== 0) ys.push(m.position[v * 3 + 1] ?? 0);
      return ys;
    };
    expect(Math.min(...side(12))).toBeGreaterThan(10 + 12);
    expect(side(39)).toEqual([]);
  });

  it('조각을 모으면 타일 전체와 같다', () => {
    const row = ids.slice(0, 6).map((id, i) => {
      const x = i * 20 - 10; // 경계에 걸친 건물도 한 조각에만 든다
      return box(id, { rings: [[x, 0, x + 18, 0, x + 18, 14, x, 14]] });
    });
    const input = { buildings: row, roads };
    const edges = [-Infinity, 20, 60, Infinity];
    const parts = [0, 1, 2].map((i) =>
      buildTileBuildings(input, 'near', {
        x0: edges[i] ?? 0,
        x1: edges[i + 1] ?? 0,
        z0: -Infinity,
        z1: Infinity,
      }),
    );
    const whole = buildTileBuildings(input, 'near');
    expect(parts.flatMap((p) => [...(p?.position ?? [])])).toEqual([...(whole?.position ?? [])]);
    expect(parts.flatMap((p) => [...(p?.ids ?? [])])).toEqual(row.map((b) => b.id));
  });

  it('간판 자리는 길 쪽 벽에만 있고 가게와 막힌 곳이 벽 안에 든다', () => {
    const m = build([box(1, { name: '보기 상가', height: 40 })]);
    const [wall, roof] = m.signWalls;
    expect(m.signWalls).toHaveLength(2);
    expect(wall).toMatchObject({ building: 0, y: 10, mood: 'alley', name: '보기 상가' });
    expect(wall?.nz).toBeCloseTo(-1);
    expect(wall?.shops.length).toBeGreaterThan(1);
    expect(wall?.blocked.length).toBeGreaterThan(2);
    for (const r of [...(wall?.shops ?? []), ...(wall?.blocked ?? [])]) {
      expect(r.u1).toBeGreaterThan(r.u0);
      expect(r.y1).toBeGreaterThan(r.y0);
      expect(Math.max(-r.u0, r.u1)).toBeLessThanOrEqual((wall?.w ?? 0) / 2 + 0.3);
      expect(r.y1).toBeLessThanOrEqual(wall?.h ?? 0);
    }
    expect(roof).toMatchObject({ roof: true, y: 50 });
  });
});

describe('타일 자료', () => {
  const tile = sampleTile();

  it('건물과 길을 m로 옮긴다', () => {
    const t = inputFromTile(tile);
    const tower = t.buildings.find((b) => b.id === 1);
    expect(tower).toMatchObject({ use: 'office', name: '보기 타워', height: 70, role: 'old' });
    expect(tower?.rings[0]?.[0]).toBeCloseTo(180);
    expect(t.buildings.find((b) => b.id === 4)?.rings).toHaveLength(2);
    expect(new Set(t.roads.map((r) => r.rank))).toEqual(new Set([1, 3]));
    expect(roadsFromTile(tile, 512)[0]?.pts[0]).toBeCloseTo(512);
  });

  it('계획의 역할과 높이 한도를 싣는다', () => {
    const n = tile.buildings.count;
    const plan = { roles: new Uint8Array(n).fill(1), maxTop: new Float32Array(n).fill(60) };
    plan.roles[0] = 2;
    const t = inputFromTile(tile, plan);
    expect(t.buildings.map((b) => b.role)).toEqual(['deck', 'gone', 'gone', 'gone']);
    expect(buildTileBuildings(t, 'mid')?.ids).toHaveLength(1);
  });

  it('계획이 없으면 문화재만 그대로 둔다', () => {
    const t = sampleTile();
    t.buildings.flags.fill(0);
    t.buildings.flags[1] = BuildingFlag.heritage;
    expect(inputFromTile(t).buildings.map((b) => b.role)).toEqual(['old', 'keep', 'old', 'old']);
  });

  it('모든 건물이 메시가 된다', () => {
    const m = buildTileBuildings(inputFromTile(tile), 'near');
    expect(m?.ids).toHaveLength(tile.buildings.count);
    expect(m?.bounds.min[1]).toBeGreaterThan(20);
  });
});
