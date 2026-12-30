import { describe, expect, it } from 'vitest';
import { RoadFlag, RoadKind } from '../src/world/format';
import { sampleTile } from '../src/world/format/sample';
import { inRing, streetsOf, type P2 } from '../src/world/future/blocks';
import { isFront, thin, type Shore } from '../src/world/future/riverside';

// 물가는 z = 0을 따라 동서로 뻗고 강은 남쪽(z > 0)이다
const xs = Array.from({ length: 61 }, (_, i) => i * 30 - 900);
const shore: Shore = { points: xs.map((x) => ({ x, z: 0 })), dirs: xs.map(() => 0), rings: [] };
const box = (z0: number, z1: number): P2[] => [
  { x: -80, z: z1 },
  { x: 80, z: z1 },
  { x: 80, z: z0 },
  { x: -80, z: z0 },
];

describe('강변의 첫 줄', () => {
  const lots = [box(-300, -150), box(-500, -320), box(-900, -700)];
  const at = (x: number, z: number): number[] =>
    lots.flatMap((r, i) => (inRing(r, x, z) ? [i] : []));

  it('물가와의 사이에 다른 블록이 있거나 너무 멀면 첫 줄이 아니다', () => {
    expect(lots.map((r, i) => isFront(shore, r, i, at))).toEqual([true, false, false]);
  });

  it('타워는 서로 떨어져 뒤가 보이고 물에 가까운 자리부터 고른다', () => {
    const sites = [-300, -200, -100, 0, 100, 200, 300].flatMap((x) =>
      [-280, -180].map((z) => ({ x, z, w: 30, d: 30, rot: 0 })),
    );
    const out = thin(sites, shore, [{ x: 300, z: -180 }]);
    expect(out.length).toBeGreaterThan(1);
    out.forEach((a, i) => {
      expect(a.z).toBe(-180);
      expect(Math.hypot(a.x - 300, a.z + 180)).toBeGreaterThan(180);
      for (const b of out.slice(i + 1))
        expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(180);
    });
  });
});

it('다리는 이름을 고른 길만 튜브의 길에 들어간다', () => {
  const t = sampleTile();
  const i = [...t.roads.kind].findIndex(
    (k, n) => k <= RoadKind.livingStreet && t.strings[t.roads.name[n] as number] !== '',
  );
  const name = t.strings[t.roads.name[i] as number] as string;
  const before = streetsOf([t]).length;
  t.roads.flags[i] = (t.roads.flags[i] as number) | RoadFlag.bridge;
  expect(streetsOf([t])).toHaveLength(before - 1);
  expect(streetsOf([t], new Set([name]))).toHaveLength(before);
});
