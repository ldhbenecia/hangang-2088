import { describe, expect, it } from 'vitest';
import { idleSpots } from '../src/atmosphere/clouds';

describe('cloud searchlight slots', () => {
  it('start with zero beam strength so clouds draw no spot without the searchlight chunk', () => {
    const spots = idleSpots(3);
    expect(spots).toHaveLength(3);
    for (const s of spots) expect(s.toArray()).toEqual([0, 0, 0, 0]);
  });
});

