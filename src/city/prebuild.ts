import { packGeometry } from '../core/packedGeometry';
import { addLanes } from '../buildings/groundLanes';
import { buildRoads, buildSidewalks } from '../buildings/roadGeo';
import { PUDDLE_SIZE, puddleData } from '../buildings/puddle';
import { buildChannel, buildGround } from '../terrain/ground';
import { buildGreenbeltData, buildPlants } from '../terrain/greenbelt';
import type { BuildingsPrebuilt, TerrainPrebuilt } from './loadLayout';
import type { Plants } from '../terrain/greenbeltFormat';
import type { Layout } from './types';

export { buildPlants };

// 도시 워커가 만들고, 워커가 실패하면 메인 스레드가 지연 청크로 불러 만든다. 둘 다 setLayout 뒤에 부른다
export function terrainPrebuilt(layout: Layout): TerrainPrebuilt {
  const greenbelt = buildGreenbeltData(layout);
  return { ground: packGeometry(buildGround()), channel: packGeometry(buildChannel()), greenbelt };
}

export function treesPrebuilt(layout: Layout): Plants {
  return buildPlants(layout, buildGreenbeltData(layout).field);
}

export function buildingsPrebuilt(layout: Layout): BuildingsPrebuilt {
  const roads = buildRoads(layout);
  const walks = buildSidewalks(layout);
  addLanes(roads, true);
  addLanes(walks, false);
  return {
    roads: packGeometry(roads),
    walks: packGeometry(walks),
    puddle: puddleData(layout.seed, PUDDLE_SIZE),
  };
}
