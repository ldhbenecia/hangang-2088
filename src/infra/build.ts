import type { Layout } from '../city/layout';
import { buildBridge } from './bridges';
import type { InfraColors } from './colors';
import { buildDoubleDeck, doubleDeckSpan } from './doubleDeck';
import { buildHighways, hwPath } from './highways';
import { createParts, type InfraParts } from './parts';
import { pillarInstances, pillarSpecs } from './pillars';
import { buildRiverPark } from './riverPark';
import { buildRiverworks } from './riverworks';

// bridgeDetail이 false면 근거리 전용 다리 부품을 만들지 않는다(품질 'ci').
export function buildInfra(L: Layout, c: InfraColors, bridgeDetail = true): InfraParts {
  const parts = createParts();
  const paths = L.highways.map((hw) => hwPath(hw));
  buildHighways(paths, parts, c, doubleDeckSpan(paths, L.bridges));
  buildDoubleDeck(paths, L.bridges, parts, c);
  for (const spec of pillarSpecs(L, paths)) {
    const { column, beams } = pillarInstances(spec);
    parts.columns.push(column);
    parts.beams.push(...beams);
  }
  for (const b of L.bridges) buildBridge(b, parts, c, L.roads, paths, bridgeDetail);
  buildRiverworks(L, parts, c);
  buildRiverPark(L, parts, c);
  return parts;
}
