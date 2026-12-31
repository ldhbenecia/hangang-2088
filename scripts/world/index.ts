import { writeFileSync } from 'node:fs';
import { bake } from './bake';
import { bakeBundles } from './bundle';
import { demSampler } from './dem';
import { fetchDem, fetchDistricts, fetchPilotOsm, fetchRiver } from './fetch';
import { readOverpass } from './osm';
import { bakePlaces } from './places';
import { bakePlan } from './plan';

const PILOT = { south: 37.548, west: 126.955, north: 37.584, east: 127.0 };
const MARGIN = 0.006; // 도. 가장자리 타일의 지형과 이웃 도로까지 받는다

const PILOT_TILES = { x0: -4, z0: -4, x1: 4, z1: 4 };
const OUT = 'public/world/v0';
const RECEIVED = '2026-12-31'; // OSM을 받은 날

const stage = process.argv[2];
if (stage === 'fetch') {
  const osm = fetchPilotOsm(PILOT, 2).then(fetchDistricts).then(fetchRiver);
  const dem = fetchDem({
    south: PILOT.south - MARGIN,
    west: PILOT.west - MARGIN,
    north: PILOT.north + MARGIN,
    east: PILOT.east + MARGIN,
  });
  await Promise.all([osm, dem]);
} else if (stage === 'bake') {
  const osm = readOverpass(await fetchPilotOsm(PILOT, 2));
  const report = bake(osm, demSampler(), PILOT_TILES, OUT, RECEIVED);
  const flaws = Object.entries(report.flaws).map(([type, list]) => [
    type,
    list.length,
    list.slice(0, 8),
  ]);
  console.log(JSON.stringify({ ...report, flaws }, null, 1));
} else if (stage === 'places') {
  const places = bakePlaces(await fetchDistricts(), await fetchRiver());
  writeFileSync(`${OUT}/places.json`, `${JSON.stringify(places)}\n`);
} else if (stage === 'plan') {
  await bakePlan(OUT);
} else if (stage === 'bundle') {
  const dir = process.argv[3] ?? OUT;
  const bundles = bakeBundles(dir, process.argv[4] ?? dir).bundles ?? [];
  const sizes = bundles.map((b) => b.bytes).sort((a, b) => a - b);
  console.log({ bundles: sizes.length, median: sizes[sizes.length >> 1], largest: sizes.at(-1) });
} else {
  console.error('npm run world -- <fetch|bake|places|plan|bundle>');
  process.exitCode = 1;
}
