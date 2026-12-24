import { describe, expect, it } from 'vitest';
import {
  QualityController,
  TUNING,
  storedTier,
  tierDprCap,
  tierFromRenderer,
  type QualityChange,
  type QualityState,
} from '../src/ux/quality';
import { msaaSamplesFor } from '../src/atmosphere/tiers';

/** Feeds `seconds` of frames at `ms` each; returns every change in order. */
function run(c: QualityController, ms: number, seconds: number): NonNullable<QualityChange>[] {
  const out: NonNullable<QualityChange>[] = [];
  for (let t = 0; t < seconds; t += ms / 1000) {
    const ch = c.step(ms / 1000);
    if (ch) out.push(ch);
  }
  return out;
}

const shaded = (s: QualityState, device: number): number =>
  s.dpr ** 2 * Math.max(1, msaaSamplesFor(s.dpr, device)); // 화면 1 CSS px마다 칠하는 샘플 수

/** Runs a 60 Hz display whose frames cost `scene` ms at the first step and scale with the work. */
function play(c: QualityController, device: number, scene: number, seconds: number): number {
  const full = shaded({ tier: 'high', dpr: Math.min(1.5, device) }, device);
  let changes = 0;
  for (let t = 0; t < seconds;) {
    const ms = Math.max(1000 / 60, (scene * shaded(c.state, device)) / full);
    if (c.step(ms / 1000)) changes++;
    t += ms / 1000;
  }
  return changes;
}

describe('tierFromRenderer', () => {
  it('maps GPU names to a starting tier and unknown names to medium', () => {
    expect(
      tierFromRenderer('ANGLE (Apple, ANGLE Metal Renderer: Apple M4, Unspecified Version)'),
    ).toBe('high');
    expect(tierFromRenderer('ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11)')).toBe('high');
    expect(tierFromRenderer('ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11)')).toBe(
      'medium',
    );
    expect(tierFromRenderer('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))')).toBe(
      'low',
    );
    expect(tierFromRenderer('Mali-G78')).toBe('low');
    // Safari masks Apple GPUs: a Mac starts where Chrome does, a touch device at low.
    expect(tierFromRenderer('Apple GPU')).toBe('high');
    expect(tierFromRenderer('Apple GPU', true)).toBe('low');
    expect(tierFromRenderer('')).toBe('medium');
    expect(tierFromRenderer(null)).toBe('medium');
  });
});

describe('QualityController', () => {
  it('steps DPR down before the tier, then the tier', () => {
    const c = new QualityController('high', 2, false);
    expect(c.state).toEqual({ tier: 'high', dpr: 1.5 });
    const changes = run(c, 30, 30);
    expect(changes[0]).toMatchObject({ tier: 'high', dpr: 1.25, tierChanged: false });
    expect(changes.some((ch) => ch.tier === 'medium' && ch.tierChanged)).toBe(true);
    expect(c.state.tier).toBe('low');
    expect(c.state.dpr).toBe(0.75);
  });

  it('never shades more samples after a step down', () => {
    for (const device of [1, 1.25, 1.5, 2, 3]) {
      const c = new QualityController('high', device, false);
      const work = [shaded(c.state, device)];
      for (const ch of run(c, 30, 40)) work.push(shaded(ch, device));
      expect(c.state).toEqual({ tier: 'low', dpr: 0.75 });
      expect(work, `device ${device}`).toEqual([...work].sort((a, b) => b - a));
    }
  });

  it('returns to full resolution once the heavy view is left', () => {
    const c = new QualityController('high', 2, false);
    play(c, 2, 26, 20);
    expect(c.state.dpr).toBeLessThan(1.5);
    play(c, 2, 11, TUNING.holdS + 20);
    expect(c.state).toEqual({ tier: 'high', dpr: 1.5 });
  });

  it('tries again after a failed climb, ever more rarely', () => {
    const c = new QualityController('high', 2, false);
    expect(play(c, 2, 26, 600)).toBeLessThanOrEqual(12); // 무거운 화면에 10분
    play(c, 2, 11, 16 * TUNING.holdS + 20);
    expect(c.state).toEqual({ tier: 'high', dpr: 1.5 });
  });

  it('climbs back slowly and may pass a guessed boot tier, up to high', () => {
    const c = new QualityController('medium', 2, false);
    run(c, 30, 20);
    expect(c.state.tier).toBe('low');
    run(c, 8, 240);
    expect(c.state).toEqual({ tier: 'high', dpr: 1.5 });
  });

  it('ignores the warm-up frames, then probes', () => {
    const c = new QualityController('high', 2, false);
    expect(run(c, 40, (TUNING.skipFrames * 40) / 1000)).toEqual([]);
    expect(run(c, 40, TUNING.probeS).length).toBeGreaterThan(0);
  });

  it('blames a step up only within the undo window; later slowdowns step down without locking', () => {
    const c = new QualityController('high', 2, false);
    run(c, 30, 12);
    run(c, 8, 120);
    expect(c.state).toEqual({ tier: 'high', dpr: 1.5 });
    // Long after the last step up: a heavy scene steps down normally...
    run(c, 30, 8);
    expect(c.state.dpr).toBeLessThan(1.5);
    // ...and climbing is not locked, so a light scene brings it back.
    run(c, 8, 120);
    expect(c.state).toEqual({ tier: 'high', dpr: 1.5 });
  });

  it('does not step down for isolated spikes (median, not mean)', () => {
    const c = new QualityController('high', 2, false);
    const changes: unknown[] = [];
    for (let i = 0; i < 60 * 30; i++) {
      const ch = c.step(i % 10 === 9 ? 0.2 : 1 / 60);
      if (ch) changes.push(ch);
    }
    expect(changes).toEqual([]);
    expect(c.state).toEqual({ tier: 'high', dpr: 1.5 });
  });

  it('reset returns to the boot tier at full DPR', () => {
    const c = new QualityController('high', 2, false);
    run(c, 30, 15);
    expect(c.reset()).toMatchObject({ tier: 'high', dpr: 1.5 });
  });

  it('reset(tier) jumps to any tier at its DPR cap (quality picker)', () => {
    const c = new QualityController('high', 2, false);
    expect(c.reset('low')).toEqual({ tier: 'low', dpr: 0.75, tierChanged: true });
    expect(c.state).toEqual({ tier: 'low', dpr: 0.75 });
    expect(c.reset('medium')).toEqual({ tier: 'medium', dpr: 1, tierChanged: true });
    expect(c.reset('medium')).toBeNull();
  });

  it('climbs back on a 60 Hz display, where frames never go below 16.7 ms', () => {
    const c = new QualityController('high', 2, false);
    run(c, 30, 12);
    const dropped = { ...c.state };
    expect(dropped.dpr).toBeLessThan(1.5);
    run(c, 1000 / 60, 60);
    expect(c.state.dpr).toBeGreaterThan(dropped.dpr);
  });

  it('undoes a step up that made things worse and waits before climbing', () => {
    const c = new QualityController('high', 2, false);
    run(c, 30, 6);
    const low = { ...c.state };
    run(c, 8, 12);
    const climbed = { ...c.state };
    expect(climbed).not.toEqual(low);
    run(c, 30, TUNING.minGapS + 1);
    run(c, 8, 60);
    expect(c.state.dpr).toBeLessThanOrEqual(climbed.dpr);
  });

  it('does nothing for a manual pick and ignores hitches', () => {
    const m = new QualityController('low', 2, true);
    expect(run(m, 40, 30)).toEqual([]);
    const c = new QualityController('high', 2, false);
    expect(c.step(1)).toBeNull();
  });

  it('never exceeds the device pixel ratio', () => {
    expect(new QualityController('high', 1, false).state.dpr).toBe(1);
  });

  it('a new device ratio follows the boot rule and keeps the tier', () => {
    const screen = 1440 * 900;
    const c = new QualityController('high', 2, false);
    expect(c.setDevice(1, screen)).toEqual({ tier: 'high', dpr: 1, tierChanged: false });
    expect(c.setDevice(4 / 3, screen)).toMatchObject({ dpr: 1.33 });
    expect(c.setDevice(2, screen)).toMatchObject({ dpr: 1.5 });
    expect(c.setDevice(3, screen)).toBeNull();
    expect(c.setDevice(3, 390 * 844)).toMatchObject({ tier: 'high', dpr: 2 });
  });

  it('a new device ratio keeps an automatic step down', () => {
    const screen = 1440 * 900;
    const c = new QualityController('high', 2, false);
    while (c.state.dpr === 1.5) run(c, 30, 0.1);
    expect(c.state).toEqual({ tier: 'high', dpr: 1.25 });
    expect(c.setDevice(3, screen)).toBeNull();
    expect(c.setDevice(1, screen)).toMatchObject({ tier: 'high', dpr: 1 });
    while (c.state.tier === 'high') run(c, 30, 0.1);
    const { tier } = c.state;
    c.setDevice(2, screen);
    expect(c.state.tier).toBe(tier);
  });

  it('a phone screen gets the pixel count of the laptop caps, at most DPR 2', () => {
    const phone = 390 * 844;
    expect([
      tierDprCap('low', phone),
      tierDprCap('medium', phone),
      tierDprCap('high', phone),
    ]).toEqual([1.5, 2, 2]);
    for (const screen of [1440 * 900, 1512 * 982, 1920 * 1080, 2560 * 1440]) {
      expect([
        tierDprCap('low', screen),
        tierDprCap('medium', screen),
        tierDprCap('high', screen),
      ]).toEqual([0.75, 1, 1.5]);
    }
    const c = new QualityController('low', 3, false, TUNING, phone);
    expect(c.state).toEqual({ tier: 'low', dpr: 1.5 });
    run(c, 40, 60);
    expect(c.state).toEqual({ tier: 'low', dpr: 0.75 });
  });
});

describe('storedTier', () => {
  it('accepts user tiers only', () => {
    expect(storedTier('medium')).toBe('medium');
    expect(storedTier('ci')).toBeNull();
    expect(storedTier('auto')).toBeNull();
    expect(storedTier(null)).toBeNull();
  });
});
