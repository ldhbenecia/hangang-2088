import { describe, expect, it } from 'vitest';
import { BIG_PICK, FAR_BIG, FAR_PICK, YARD_PICK } from '../src/neon/robotMesh';

describe('높은 화면과 낮은 화면의 로봇', () => {
  it('카메라가 경계 높이를 지나도 큰 로봇의 모양과 크기가 바뀌지 않는다', () => {
    for (const k of ['max', 'low', 'dots', 'dotAt', 'grow'] as const)
      expect(BIG_PICK[k], k).toBe(FAR_BIG[k]);
  });

  it('마당 로봇은 낮은 화면에서도 높은 화면만큼 멀리, 같은 수까지 보인다', () => {
    expect(YARD_PICK.radius).toBe(FAR_PICK.radius);
    expect(YARD_PICK.max + (YARD_PICK.dots ?? 0)).toBe(FAR_PICK.max);
  });
});
