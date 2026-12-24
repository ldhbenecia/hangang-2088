import { packedBuffers } from '../core/packedGeometry';
import { generateLayout } from './generate';
import { setLayout } from './layout';
import type { CityMessage } from './loadLayout';
import { buildingsPrebuilt, buildPlants, terrainPrebuilt } from './prebuild';

self.onmessage = (e: MessageEvent<{ seed: number }>) => {
  const layout = generateLayout(e.data.seed);
  postMessage({ kind: 'layout', layout } satisfies CityMessage);
  setLayout(layout);
  const terrain = terrainPrebuilt(layout);
  const { field } = terrain.greenbelt;
  const forTrees = {
    ...field,
    data: field.data.slice(),
    cells: { ...field.cells, data: field.cells.data.slice() },
  }; // 원본 버퍼는 넘겨주고 나면 비어 있다
  postMessage({ kind: 'terrain', terrain } satisfies CityMessage, {
    transfer: [
      ...packedBuffers(terrain.ground),
      ...packedBuffers(terrain.channel),
      terrain.greenbelt.field.data.buffer as ArrayBuffer,
      terrain.greenbelt.field.cells.data.buffer as ArrayBuffer,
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
  const plants = buildPlants(layout, forTrees);
  postMessage({ kind: 'trees', plants } satisfies CityMessage, {
    transfer: [plants.trees.buffer as ArrayBuffer, plants.farm.buffer as ArrayBuffer],
  });
};
