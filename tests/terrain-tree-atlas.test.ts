import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadTreeAtlas } from '../src/terrain/treesNear';

describe('loadTreeAtlas', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('워커를 만들 수 없으면 메인 스레드에서 굽는다', async () => {
    const blocked = vi.fn(function () {
      throw new Error('blocked');
    });
    vi.stubGlobal('Worker', blocked);
    const atlas = await loadTreeAtlas();
    expect(atlas.data.length).toBeGreaterThan(0);
    expect(blocked).toHaveBeenCalledOnce();
  });

  it('워커가 오류를 내면 워커를 끝내고 메인 스레드에서 굽는다', async () => {
    const terminate = vi.fn();
    class FailingWorker {
      onerror: (() => void) | null = null;
      terminate = terminate;
      constructor() {
        queueMicrotask(() => this.onerror?.());
      }
    }
    vi.stubGlobal('Worker', FailingWorker);
    const atlas = await loadTreeAtlas();
    expect(atlas.data.length).toBeGreaterThan(0);
    expect(terminate).toHaveBeenCalledOnce();
  });
});
