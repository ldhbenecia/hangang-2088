import { afterEach, expect, it, vi } from 'vitest';
import type { Ctx } from '../src/core/types';
import { stubGui } from '../src/ux/gui';
import { createPerf } from '../src/ux/perf';

afterEach(() => vi.unstubAllGlobals());

function setup() {
  vi.stubGlobal('window', { devicePixelRatio: 2, screen: { width: 1600, height: 900 } });
  vi.stubGlobal('document', { hidden: false, getElementById: () => null });
  const calls: string[] = [];
  const env = { quality: 'high' };
  const renderer = {
    info: { autoReset: true, reset: () => {}, render: {}, memory: {}, programs: [] },
    setPixelRatio: (v: number) => calls.push(`dpr ${v}`),
  };
  const perf = createPerf({ renderer, env, gui: stubGui() } as unknown as Ctx, {
    overlay: false,
    resize: () => calls.push('resize'),
    manual: false,
    autoTier: 'high',
    emitQuality: (q) => calls.push(`tier ${q}`),
  });
  calls.length = 0;
  return { perf, env, calls };
}

it('느린 프레임으로 정한 해상도와 단계는 그린 뒤가 아니라 다음 프레임을 그리기 전에 적용한다', () => {
  const { perf, env, calls } = setup();
  let changed = 0;
  for (let i = 0; i < 1500; i++) {
    perf.frameStart();
    changed += calls.length;
    calls.length = 0;
    const tier = env.quality;
    perf.frameEnd(0.05);
    expect(calls).toEqual([]);
    expect(env.quality).toBe(tier);
  }
  expect(changed).toBeGreaterThan(0);
  expect(env.quality).not.toBe('high');
});

it('화면 배율이 바뀌면 다음 프레임을 그리기 전에 한 번만 해상도를 맞추고 단계는 그대로 둔다', () => {
  const { perf, env, calls } = setup();
  perf.frameStart();
  expect(calls).toEqual([]);
  window.devicePixelRatio = 1;
  perf.frameStart();
  expect(calls).toEqual(['dpr 1', 'resize']);
  perf.frameStart();
  expect(calls).toHaveLength(2);
  expect(env.quality).toBe('high');
});

it('해상도가 상한에 걸려 그대로여도 MSAA 샘플 수를 다시 고르게 resize를 부른다', () => {
  const { perf, calls } = setup();
  window.devicePixelRatio = 3;
  perf.frameStart();
  expect(calls).toEqual(['dpr 1.5', 'resize']);
});

it('사용자가 단계를 고르면 미뤄 둔 자동 변경을 버린다', () => {
  const probe = setup();
  let frames = 0; // 이만큼 그리면 첫 변경이 미뤄진 상태가 된다
  for (; frames < 1500; frames++) {
    probe.perf.frameStart();
    if (probe.calls.length) break;
    probe.perf.frameEnd(0.05);
  }
  expect(frames).toBeLessThan(1500);

  const { perf, env, calls } = setup();
  for (let i = 0; i < frames; i++) {
    perf.frameStart();
    perf.frameEnd(0.05);
  }
  expect(calls).toEqual([]);
  perf.choose('high');
  calls.length = 0;
  perf.frameStart();
  expect(calls).toEqual([]);
  expect(env.quality).toBe('high');
});
