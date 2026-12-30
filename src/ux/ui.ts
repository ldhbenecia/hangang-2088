// initUx가 첫 프레임 뒤 import()로 불러온다. 도시를 그리는 데 필요 없어 첫 로드 번들에서 뺀다.
import { SITE } from '../core/site';
import type { Ctx } from '../core/types';
import type { CameraRig } from './cameraRig';
import { createControls } from './controls';
import type { Hud } from './hud';
import type { Perf } from './perf';
import type { WorldUi, createWorldStatus } from './world/index';
import { createZoneLabels } from './zoneLabels';

export interface Ui {
  update(): void;
  markDistrict(id: string): void;
  title(x: number, z: number, height: number): string | null; // 새 세계의 자리 이름. 자료가 없으면 null
  dispose(): void;
}

export function createUi(ctx: Ctx, rig: CameraRig, hud: Hud, perf: Perf): Ui {
  const controls = createControls(ctx, rig, hud, perf);
  const labelsRoot = document.getElementById('zone-labels');
  let zoneLabels: ReturnType<typeof createZoneLabels> | null = null;
  try {
    zoneLabels =
      labelsRoot && !SITE
        ? createZoneLabels(labelsRoot, ctx.renderer.domElement, (id) => rig.goDistrict(id))
        : null;
  } catch (err) {
    controls.dispose(); // 반쯤 연결된 채로 두지 않는다
    throw err;
  }
  let world: WorldUi | null = null;
  let status: ReturnType<typeof createWorldStatus> | null = null;
  let disposed = false;
  if (SITE) {
    const site = SITE;
    import('./world/index')
      .then((m) => {
        if (disposed) return null;
        status = m.createWorldStatus(site);
        return m.createWorldUi(ctx, site, rig, hud);
      })
      .then((w) => {
        if (disposed) w?.dispose();
        else world = w;
      })
      .catch((err: unknown) => {
        console.warn('ux: place names failed to load', err);
      });
  }
  return {
    title: (x, z, height) => world?.title(x, z, height) ?? null,
    update() {
      controls.update();
      status?.update();
      world?.update();
      if (zoneLabels) {
        const shown = hud.visible && rig.mode !== 'fly' && rig.mode !== 'cinematic';
        zoneLabels.update(ctx.camera, shown);
      }
    },
    markDistrict(id) {
      controls.markDistrict(id);
    },
    dispose() {
      disposed = true;
      status?.dispose();
      world?.dispose();
      zoneLabels?.dispose();
      controls.dispose();
    },
  };
}
