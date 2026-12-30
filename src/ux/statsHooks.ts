import { LAYOUT, buildingContaining } from '../city/layout';
import { SITE } from '../core/site';
import type { Ctx } from '../core/types';
import type { CameraRig, RigDebug } from './cameraRig';
import { estimateMemory } from './memory';
import type { FrameStats, Perf } from './perf';
import { rigPreset, rigPresets } from './presets';

// ?stats 전용 window.__hangang. inside는 카메라가 건물 부피 안에 있던 프레임 수로, 검은 화면이
// 충돌 누락인지 렌더링 결함인지 가른다.
export function installStatsHooks(
  ctx: Ctx,
  rig: CameraRig,
  perf: Perf,
): { afterUpdate(): void; dispose(): void } {
  const inside: { frames: number; last: number | null; at: number[] | null; mode: string | null } =
    {
      frames: 0,
      last: null,
      at: null,
      mode: null,
    };
  window.__hangang = {
    stats: (): FrameStats => perf.stats(),
    camera: (): RigDebug => rig.debug(),
    memory: () => estimateMemory(ctx),
    preset: (key: number) => {
      if (!Number.isInteger(key) || key < 1 || key > rigPresets().length) {
        throw new RangeError(`no rig preset ${key}`);
      }
      const { position, target } = rigPreset(key);
      return { position: { ...position }, target: { ...target } };
    },
    buildingPoint: () => rig.buildingPoint(),
    inside: () => ({ ...inside, at: inside.at && [...inside.at] }),
    resetInside: () => {
      inside.frames = 0;
      inside.last = null;
      inside.at = null;
      inside.mode = null;
    },
  };
  return {
    afterUpdate() {
      const p = ctx.camera.position;
      const id = SITE
        ? SITE.resolve(p, 0)
          ? -1
          : null
        : buildingContaining(LAYOUT, p.x, p.y, p.z);
      if (id !== null) {
        inside.frames++;
        inside.last = id;
        inside.at = [p.x, p.y, p.z];
        inside.mode = rig.mode;
      }
    },
    dispose() {
      delete window.__hangang;
    },
  };
}
