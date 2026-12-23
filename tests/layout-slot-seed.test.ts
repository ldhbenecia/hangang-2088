import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import { pointSegmentDistance } from '../src/city/math';
import { BUS_GAP, buildSlots } from '../src/city/generator/slots';
import type { Road, StreetSlot } from '../src/city/types';

const slotsOf = (roads: readonly Road[]): StreetSlot[] =>
  buildSlots(LAYOUT.seed, roads, LAYOUT.buildings, LAYOUT.bridges, [], []);
const FAR = 300; // m, 정류장 간격(BUS_GAP)보다 넉넉한 거리

describe('자리 기반 슬롯 시드', () => {
  const before = slotsOf(LAYOUT.roads);
  const wide = LAYOUT.roads.filter(
    (r) => r.kind === 'arterial' || r.kind === 'street' || r.kind === 'stair',
  );
  const farFrom = (r: Road, slots: readonly StreetSlot[]): StreetSlot[] =>
    slots.filter((s) => pointSegmentDistance(s, r.a, r.b) > FAR);

  it('도로 하나를 빼도 그 도로에서 먼 슬롯은 그대로다', () => {
    for (let i = 0; i < wide.length; i += 37) {
      const cut = wide[i]!;
      const after = slotsOf(LAYOUT.roads.filter((r) => r !== cut));
      expect(farFrom(cut, after), `road ${cut.id}`).toEqual(farFrom(cut, before));
    }
  });

  it('도로 하나를 옮겨도 먼 슬롯은 그대로고 가까운 슬롯은 바뀐다', () => {
    const old = wide.find((r) => r.kind === 'arterial')!;
    const moved = { ...old, a: { x: old.a.x + 5, z: old.a.z }, b: { x: old.b.x + 5, z: old.b.z } };
    const after = slotsOf(LAYOUT.roads.map((r) => (r === old ? moved : r)));
    expect(farFrom(old, after)).toEqual(farFrom(old, before));
    expect(after).not.toEqual(before);
  });

  it('버스 정류장은 서로 떨어져 선다', () => {
    const stops = LAYOUT.slots.filter((s) => s.kind === 'busStop');
    stops.forEach((p, i) => {
      for (const q of stops.slice(i + 1))
        expect(Math.hypot(p.x - q.x, p.z - q.z)).toBeGreaterThanOrEqual(BUS_GAP);
    });
  });
});
