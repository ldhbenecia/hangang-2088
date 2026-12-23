import { packedBuffers } from '../core/packedGeometry';
import { generateLayout } from './generate';
import { setLayout } from './layout';
import type { CityMessage } from './loadLayout';
import { buildingsPrebuilt, terrainPrebuilt } from './prebuild';

self.onmessage = (e: MessageEvent<{ seed: number }>) => {
  const layout = generateLayout(e.data.seed);
  postMessage({ kind: 'layout', layout } satisfies CityMessage);
  setLayout(layout);
  const terrain = terrainPrebuilt(layout);
  postMessage({ kind: 'terrain', terrain } satisfies CityMessage, {
    transfer: [
      ...packedBuffers(terrain.ground),
      ...packedBuffers(terrain.channel),
      terrain.greenbelt.field.data.buffer as ArrayBuffer,
      terrain.greenbelt.field.cells.data.buffer as ArrayBuffer,
      terrain.greenbelt.trees.buffer as ArrayBuffer,
      terrain.greenbelt.pylons.buffer as ArrayBuffer,
    ],
  });
  const buildings = buildingsPrebuilt(layout);
  postMessage({ kind: 'buildings', buildings } satisfies CityMessage, {
    transfer: [
      ...packedBuffers(buildings.roads),
      ...packedBuffers(buildings.walks),
      buildings.puddle.buffer as ArrayBuffer,
    ],
  });
};
