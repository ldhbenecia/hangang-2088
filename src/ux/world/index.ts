import { Vector3 } from 'three';
import type { Site } from '../../core/site';
import type { Ctx } from '../../core/types';
import type { CameraRig } from '../cameraRig';
import { listen } from '../dom';
import type { Hud } from '../hud';
import { createZoneLabels } from '../zoneLabels';
import { attachCredits } from './credits';
import { createWorldMap } from './map';
import { loadPlaces } from './load';
import { createSearchBox } from './searchBox';
import { areaPose, districtAlpha, dongAlpha, inRect, placeTitle, type Area } from './places';

export interface WorldUi {
  update(): void;
  title(x: number, z: number, height: number): string;
  dispose(): void;
}

const ROAD_REACH = 40; // m

// 출처와 진행 표시는 이름표 자료와 상관없이 뜬다
export function createWorldStatus(site: Site): { update(): void; dispose(): void } {
  const detach = attachCredits();
  const el = document.createElement('div');
  el.id = 'map-progress';
  el.className = 'map-progress';
  el.hidden = true;
  document.getElementById('hud')?.append(el);
  let shown = '';
  return {
    update() {
      const { done, total } = site.progress();
      const text = done < total ? `지도 불러오는 중 ${done}/${total}` : '';
      if (text === shown) return;
      shown = text;
      el.textContent = text;
      el.hidden = text === '';
    },
    dispose() {
      detach();
      el.remove();
    },
  };
}

// 이름표 자료가 없으면 null: 카메라와 프리셋만으로 돈다
export async function createWorldUi(
  ctx: Ctx,
  site: Site,
  rig: CameraRig,
  hud: Hud,
): Promise<WorldUi | null> {
  const places = await loadPlaces();
  if (!places) return null;
  const cleanup: (() => void)[] = [];
  const on = listen(cleanup);
  const covered = site.bounds;
  const here = <T extends Area>(list: readonly T[]): T[] =>
    list.filter((a) => inRect(covered, a.x, a.z));
  const dongs = here(places.dongs);
  const districts = here(places.districts);

  const compact = window.matchMedia('(max-width: 640px), (max-height: 520px)');
  const go = (a: Area): void => {
    const { position, target } = rig.debug();
    rig.goPlace(a.name, areaPose(a, site.groundHeight(a.x, a.z), { position, target }));
    const toggle = document.getElementById('panel-toggle');
    if (compact.matches && toggle?.getAttribute('aria-expanded') === 'true') toggle.click();
  };
  const pick = (list: readonly Area[]) => (id: string) => {
    const a = list.find((q) => q.id === id);
    if (a) go(a);
  };

  const labelsRoot = document.getElementById('zone-labels');
  const canvas = ctx.renderer.domElement;
  const labels = labelsRoot
    ? (
        [
          [districts, districtAlpha],
          [dongs, dongAlpha],
        ] as const
      ).map(([spots, alpha]) => {
        const root = document.createElement('div');
        root.className = 'zone-labels';
        root.hidden = true;
        labelsRoot.append(root);
        cleanup.push(() => root.remove());
        return createZoneLabels(root, canvas, pick(spots), {
          spots,
          alpha,
          ground: (x, z) => site.groundHeight(x, z),
        });
      })
    : [];
  if (labelsRoot) labelsRoot.hidden = false;

  const chips = document.getElementById('district-chips');
  if (chips) {
    for (const d of places.districts) {
      const inside = dongs.filter((q) => q.id.startsWith(`${d.name} `));
      if (inside.length === 0) continue;
      const row = document.createElement('div');
      row.className = 'district-row';
      const head = document.createElement('span');
      head.className = 'district-side';
      head.textContent = d.name;
      row.append(head);
      for (const a of inside) {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.place = a.id;
        b.textContent = a.name;
        on(b, 'click', () => go(a));
        row.append(b);
      }
      chips.append(row);
    }
    cleanup.push(() => chips.replaceChildren());
  }

  const mapCanvas = document.getElementById('minimap');
  const map =
    mapCanvas instanceof HTMLCanvasElement ? createWorldMap(mapCanvas, places, covered, go) : null;
  const panel = document.getElementById('panel');
  const dir = new Vector3();
  let asked = false;
  let disposed = false;
  let box: { dispose(): void } | null = null;
  const loadBox = (): void => {
    asked = true;
    createSearchBox(site, places, rig)
      .then((b) => {
        if (disposed) b?.dispose();
        else box = b;
      })
      .catch((err: unknown) => {
        console.warn('ux: place search failed to load', err);
      });
  };

  return {
    update() {
      if (!asked && ctx.env.powerOn >= 1) loadBox();
      if (map && panel?.hidden === false) {
        ctx.camera.getWorldDirection(dir);
        map.update(ctx.camera.position.x, ctx.camera.position.z, dir.x, dir.z);
      }
      const shown = hud.visible && rig.mode !== 'fly' && rig.mode !== 'cinematic';
      for (const l of labels) l.update(ctx.camera, shown);
    },
    title: (x, z, height) =>
      placeTitle(places, x, z, height, () => site.nearestRoad(x, z, ROAD_REACH)?.name ?? ''),
    dispose() {
      disposed = true;
      box?.dispose();
      map?.dispose();
      for (const l of labels) l.dispose();
      for (const fn of cleanup) fn();
      if (labelsRoot) labelsRoot.hidden = true;
    },
  };
}
