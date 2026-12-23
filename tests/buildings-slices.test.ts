import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import { skyworksSteps } from '../src/buildings/skyworks';
import { drain, runSliced, type Steps } from '../src/buildings/slices';

describe('sliced setup work', () => {
  it('pauses between slices and returns the result', async () => {
    let pauses = 0;
    function* work(): Steps<number> {
      for (let i = 0; i < 5; i++) yield;
      return 7;
    }
    const pause = (): Promise<void> => {
      pauses++;
      return Promise.resolve();
    };
    expect(await runSliced(work(), 0, pause, () => false)).toBe(7);
    expect(pauses).toBe(5);
    expect(drain(work())).toBe(7);
  });

  it('closes the work when cancelled', async () => {
    let cleaned = false;
    let ticks = 0;
    function* work(): Steps<number> {
      try {
        for (;;) yield;
      } finally {
        cleaned = true;
      }
    }
    const r = await runSliced(
      work(),
      0,
      () => Promise.resolve(),
      () => ++ticks > 3,
    );
    expect(r).toBeNull();
    expect(cleaned).toBe(true);
  });

  it('attaches near detail in one go so chunks rebuild once', () => {
    const log: string[] = [];
    const parent = new THREE.Group();
    const steps = skyworksSteps(
      LAYOUT,
      parent,
      new THREE.MeshBasicMaterial(),
      () => (log.push('near'), true),
      () => log.push('attach'),
    );
    const at: number[] = [];
    let step = 0;
    let seen = 0;
    let r = steps.next();
    while (!r.done) {
      if (log.length > seen) at.push(step);
      seen = log.length;
      step++;
      r = steps.next();
    }
    expect(at.length).toBe(1);
    expect(log[0]).toBe('attach');
    expect(parent.children.length).toBeGreaterThan(0);
    r.value.dispose();
    expect(parent.children.length).toBe(0);
  });
});
