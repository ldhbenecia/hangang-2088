import { expect, it } from 'vitest';
import { CALLS, resetCalls } from '../src/city/calls';
import { generateLayout } from '../src/city/generate';

// Upper bounds at ~1.3x the counts measured when they were set (seed 2077, cold zone cache:
// terrainHeight 258 551 (forest and mountain-foot checks on streets, lots and slots since #151;
// generation 238 vs 223 ms median against main, 1.07x), surfaceHeight 6 904, zoneExact 58 613).
// 2026-12-23: 블록 안쪽 바닥(infills)이 terrainHeight 407283, zoneExact 90149로 늘렸다(planInfills 약 0.43 s).
// Raise them deliberately, with a timing comparison against main, if a change needs more.
it('keeps the expensive layout queries per generation bounded', () => {
  generateLayout(2077); // 한도는 앞선 생성이 구역 캐시를 데운 상태에서 잰 값이다(예전 setup이 하던 생성)
  resetCalls();
  generateLayout(2077);
  expect(CALLS.terrainHeight).toBeLessThanOrEqual(470_000);
  expect(CALLS.surfaceHeight).toBeLessThanOrEqual(9_000);
  expect(CALLS.zoneExact).toBeLessThanOrEqual(108_000);
}, 120_000);
