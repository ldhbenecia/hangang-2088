import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { LANDMARK_IDS } from '../../src/world/buildings/landmarks';
import type { WorldPlaces, WorldSubway } from '../../src/world/format';
import { TILE_SIZE, project, unproject } from '../../src/world/format/projection';
import { WIDE_FILE } from '../../src/world/format/tile';
import { bake } from './bake';
import type { TileRange } from './bake';
import { bakeBundles, readTiles } from './bundle';
import type { Point2 } from './clip';
import { demSampler } from './dem';
import { fetchDem, fetchDistricts, fetchPbf, fetchRiver } from './fetch';
import type { Bounds } from './fetch';
import { readPbf, readPbfCached, readRoutes } from './pbf';
import { bakePlaces } from './places';
import { bakePlan } from './plan';
import { contains, ringDistance } from './polygon';
import { bakeSearch, bridgesOf, isBridge } from './search';
import { bakeSubway, isSubway } from './subway';
import { usefulTags } from './tags';

const COMMITTED: TileRange = { x0: -9, z0: -4, x1: 6, z1: 15 }; // 시청 둘레에서 여의도 동쪽, 용산, 한강대교, 반포까지
const SEOUL: TileRange = { x0: -43, z0: -33, x1: 52, z1: 35 };
const OUT = 'public/world/v0';
const FULL_OUT = 'data-raw/world-full'; // 커밋하지 않는다
const SOURCE = 'Geofabrik south-korea-261229';
const SEOUL_MARGIN = 1000; // m
const FETCH_MARGIN = 700; // m. 지형을 고르게 펴는 창이 가장자리 밖을 읽는다

function boundsOf(range: TileRange): Bounds {
  const northWest = unproject(
    range.x0 * TILE_SIZE - FETCH_MARGIN,
    range.z0 * TILE_SIZE - FETCH_MARGIN,
  );
  const southEast = unproject(
    range.x1 * TILE_SIZE + FETCH_MARGIN,
    range.z1 * TILE_SIZE + FETCH_MARGIN,
  );
  return { north: northWest.lat, west: northWest.lon, south: southEast.lat, east: southEast.lon };
}

const places = async () => bakePlaces(await fetchDistricts(), await fetchRiver());

async function bakeRange(range: TileRange, out: string, wideFile?: string): Promise<void> {
  const started = performance.now();
  const seconds = () => Math.round((performance.now() - started) / 1000);
  const box = boundsOf(range);
  const [pbf] = await Promise.all([fetchPbf(), fetchDem(box)]);
  const districts = (await places()).districts.map(({ name, border }) => ({
    name,
    rings: border.map((flat) =>
      Array.from({ length: flat.length / 2 }, (_, i): Point2 => [
        flat[i * 2] ?? 0,
        flat[i * 2 + 1] ?? 0,
      ]),
    ),
  }));
  const districtOf = (x: number, z: number) =>
    districts.find(({ rings }) => rings.some((ring) => contains(ring, x, z)))?.name ?? '서울 밖';
  const kept = new Set<string>();
  const reach = SEOUL_MARGIN + TILE_SIZE * Math.SQRT1_2;
  for (let tx = range.x0; tx < range.x1; tx++) {
    for (let tz = range.z0; tz < range.z1; tz++) {
      const [x, z] = [(tx + 0.5) * TILE_SIZE, (tz + 0.5) * TILE_SIZE];
      const near = (ring: Point2[]) => contains(ring, x, z) || ringDistance(ring, x, z) < reach;
      if (districts.some(({ rings }) => rings.some(near))) kept.add(`${tx},${tz}`);
    }
  }
  const osm = readPbfCached(pbf, box, usefulTags);
  console.error(
    `${seconds()} s: 노드 ${osm.nodes.size}, 길 ${osm.ways.size}, 관계 ${osm.relations.size}`,
  );
  const report = bake(
    osm,
    demSampler(),
    { ...range, keep: (tx, tz) => kept.has(`${tx},${tz}`) },
    out,
    SOURCE,
    districtOf,
    wideFile,
  );
  const flaws = Object.entries(report.flaws).map(([type, list]) => [
    type,
    list.length,
    list.slice(0, 5),
  ]);
  console.log(JSON.stringify({ ...report, flaws, seconds: seconds() }, null, 1));
}

const stages: Record<string, () => Promise<void>> = {
  fetch: async () => {
    await Promise.all([
      fetchPbf(),
      fetchDem(boundsOf(COMMITTED)),
      fetchDistricts().then(fetchRiver),
    ]);
  },
  bake: () => bakeRange(COMMITTED, OUT),
  places: async () => writeFileSync(`${OUT}/places.json`, `${JSON.stringify(await places())}\n`),
  'fetch-full': async () => {
    await Promise.all([fetchPbf(), fetchDem(boundsOf(SEOUL)), fetchDistricts().then(fetchRiver)]);
  },
  full: () => bakeRange(SEOUL, FULL_OUT, `${OUT}/${WIDE_FILE}`),
  subway: async () => {
    const osm = readRoutes(await fetchPbf(), isSubway);
    const { x0, z0, x1, z1 } = SEOUL;
    const inside = ([x, z]: Point2) =>
      x > x0 * TILE_SIZE && x < x1 * TILE_SIZE && z > z0 * TILE_SIZE && z < z1 * TILE_SIZE;
    writeFileSync(`${OUT}/subway.json`, `${JSON.stringify(bakeSubway(osm, project, inside))}\n`);
  },
  plan: async () => {
    await bakePlan(OUT);
  },
  search: async () => {
    const bridges = bridgesOf(readPbf(await fetchPbf(), boundsOf(SEOUL), isBridge));
    const json = (file: string): unknown => JSON.parse(readFileSync(`${OUT}/${file}`, 'utf8'));
    const search = bakeSearch(
      await readTiles(FULL_OUT), // 커밋한 영역 밖의 이름도 넣는다. 런타임이 거른다
      json('places.json') as WorldPlaces,
      json('subway.json') as WorldSubway,
      bridges,
      new Set(LANDMARK_IDS.keys()),
    );
    const text = `${JSON.stringify(search)}\n`;
    writeFileSync(`${OUT}/search.json`, text);
    const count = search.kinds.map((k, i) => `${k} ${search.kind.filter((n) => n === i).length}`);
    console.log(`${search.names.length}개, gzip ${Math.round(gzipSync(text).length / 1024)} KB`, count.join(', ')); // prettier-ignore
  },
  bundle: () => {
    const [dir = OUT, out = dir] = process.argv.slice(3);
    const sizes = (bakeBundles(dir, out).bundles ?? []).map((b) => b.bytes).sort((a, b) => a - b);
    console.log({ bundles: sizes.length, median: sizes[sizes.length >> 1], largest: sizes.at(-1) });
    return Promise.resolve();
  },
};

const stage = stages[process.argv[2] ?? ''];
if (stage) await stage();
else {
  console.error(`npm run world -- <${Object.keys(stages).join('|')}>`);
  process.exitCode = 1;
}
