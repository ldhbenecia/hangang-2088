import { describe, expect, it } from 'vitest';
import { laneSplit } from '../src/buildings/laneSplit';
import { roadLanes } from '../src/buildings/roads';

describe('laneSplit', () => {
  it('폭 50 m 대로는 안쪽 세 차로에만 차가 다니고 맨 바깥 차로와의 사이를 비운다', () => {
    const lanes = roadLanes(50, true);
    const q = laneSplit(lanes, true);
    expect(q.cars).toEqual(lanes.slice(0, 3));
    expect(q.service).toBe(lanes[5]);
    const [l0, l1] = q.band as readonly [number, number];
    expect(l0).toBeCloseTo(((lanes[2] as number) + (lanes[3] as number)) / 2);
    expect(l1).toBeCloseTo(((lanes[4] as number) + (lanes[5] as number)) / 2);
  });

  it('한쪽이 세 차로면 띠 없이 바깥 차로만 비우고, 두 차로 이하와 이면도로는 그대로다', () => {
    expect(laneSplit([2, 5, 8], true)).toEqual({ cars: [2, 5], service: 8 });
    expect(laneSplit([2, 5], true)).toEqual({ cars: [2, 5] });
    expect(laneSplit([2, 5, 8, 11], false)).toEqual({ cars: [2, 5, 8, 11] });
  });
});
