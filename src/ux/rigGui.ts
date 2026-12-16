import type GUI from 'lil-gui';
import type { RigMode } from './hud';
import { DEFAULT_PRESET, rigPresets } from './presets';

export interface RigGuiActions {
  cinematic(on: boolean): void;
  fly(on: boolean): void;
  preset(key: number): void;
}

// ?debug의 lil-gui Camera 폴더. sync는 키보드로 바꾼 모드를 체크박스에 옮긴다.
export function createRigGui(
  gui: GUI,
  act: RigGuiActions,
): { sync(mode: RigMode): void; dispose(): void } {
  const state = { cinematic: false, fly: false, preset: DEFAULT_PRESET };
  const folder = gui.addFolder('Camera');
  const cineCtrl = folder
    .add(state, 'cinematic')
    .name('Cinematic [C]')
    .onChange((v: boolean) => act.cinematic(v));
  const flyCtrl = folder
    .add(state, 'fly')
    .name('Fly mode [F]')
    .onChange((v: boolean) => act.fly(v));
  folder
    .add(
      state,
      'preset',
      Object.fromEntries(rigPresets().map((p) => [`${p.key} ${p.name}`, p.key])),
    )
    .name('Preset [1-8]')
    .onChange((k: number) => act.preset(k));
  folder.close();
  return {
    sync(mode) {
      state.cinematic = mode === 'cinematic';
      state.fly = mode === 'fly';
    },
    dispose() {
      cineCtrl.destroy();
      flyCtrl.destroy();
      folder.destroy();
    },
  };
}
