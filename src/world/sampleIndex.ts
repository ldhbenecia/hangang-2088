import { GROUND_SAMPLES, ORIGIN, TILE_SIZE, UNIT, type WorldIndex } from './format';

const REACH = 3; // 가운데에서 이만큼씩

// 구운 타일이 없을 때 쓰는 색인. 워커가 sampleTile로 내용을 만든다
export function sampleIndex(): WorldIndex {
  const tiles: WorldIndex['tiles'] = [];
  for (let tz = -REACH; tz < REACH; tz++) {
    for (let tx = -REACH; tx < REACH; tx++) {
      tiles.push({ tx, tz, bytes: 0, hash: '', bounds: [0, 0, 0, TILE_SIZE, 110, TILE_SIZE] });
    }
  }
  return {
    version: 0,
    origin: ORIGIN,
    tileSize: TILE_SIZE,
    unit: UNIT,
    groundSamples: GROUND_SAMPLES,
    attribution: [],
    source: 'sample',
    tiles,
  };
}
