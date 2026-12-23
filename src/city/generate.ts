import { ZONES } from './districts';
import { makeNamedRoads } from './named';
import { EXTENT_X, EXTENT_Z, RIVER_CLEARANCE } from './constants';
import { highwaySamples, makeBridges, makeHighways } from './highways';
import { ISLANDS, MOUNTAINS, RIVER, SAETGANG, riverWidthAt } from './river';
import { palacePonds, palaceWalls } from './palace';
import { bendStub, plazaRoadKeepout, sejongBendKeepout, sungnyemunIsland } from './plaza';
import type { Obb } from './math';
import { GridHash, segmentBounds } from './spatial';
import type {
  Block,
  Bounds,
  BuildingSpec,
  Layout,
  NamedRoad,
  PeakForm,
  Ridge,
  RidgePeak,
  Road,
  Vec2,
} from './types';
import { zoneRng, Obstacles } from './generator/ground';
import { buildRoads } from './generator/roads';
import { joinRoadEnds } from './generator/roadEnds';
import { SANGGA_ALLEY } from './generator/lotGrid';
import { buildLots } from './generator/lots';
import { buildSpecs } from './generator/specs';
import { buildSlots } from './generator/slots';
import { makeTaxiStands } from './generator/taxiStands';
import { seamBlocks } from './generator/seam';
import { makeSkyLanes, buildingHash } from './generator/skyLanes';
import { makeLandmarks, landmarkSites } from './generator/landmarks';
import { makeLakes, splitLakeKeepout } from './generator/lakes';
import { makePlaces } from './generator/places';
import { planInfills } from '../buildings/infills';
import { planVerges, vergeStrip } from '../buildings/verges';

export { MAX_SLENDER } from './generator/megaPlan';
export { roadBox, roadEndKinds, type EndContext, type EndKind } from './generator/roadEnds';
export { FLAT_GROUND, PALACE_FRONT_DEPTH, riverSweep } from './generator/ground';
export { MEDIA_SLABS } from './generator/singleLots';
export { fitScale } from './generator/drafts';
export { NEIGHBOUR_GAP, tooSimilar } from './generator/heightRules';
export { SKY_LANE_CLEAR, SKY_LANE_MARGIN } from './generator/skyLanes';

/** Angle in `ridgeHeight`'s atan2(z, x) convention of a compass heading (0° = north) in degrees. */
const bearing = (deg: number): number => ((deg - 90) * Math.PI) / 180;

function makeRidges(seed: number): Ridge[] {
  const rng = zoneRng(seed, 'ridges');
  // Named peaks (SEOUL.md 5.2): real elevation × 0.6. Compass 0° = north (-Z).
  const peak = (deg: number, height: number, widthDeg: number, form?: PeakForm): RidgePeak => ({
    angle: bearing(deg),
    height,
    width: (widthDeg * Math.PI) / 180,
    ...(form ? { form } : {}),
  });
  return [
    {
      id: 'ridge-near',
      radius: 3200,
      peakNorth: 260,
      peakSouth: 120,
      segments: 512,
      fog: 0.35,
      baseY: -50,
      seed: rng.int(1, 1e6),
      peaks: [peak(-4, 500, 12, 'bukhan'), peak(199, 260, 12)],
    },
    {
      id: 'ridge-mid',
      radius: 4800,
      peakNorth: 340,
      peakSouth: 180,
      segments: 384,
      fog: 0.6,
      baseY: -50,
      seed: rng.int(1, 1e6),
      peaks: [
        peak(7, 444, 9, 'dobong'),
        peak(23, 383, 8, 'surak'),
        peak(165, 370, 14),
        peak(90, 300, 30),
      ],
    },
    {
      id: 'ridge-far',
      radius: 7000,
      peakNorth: 700,
      peakSouth: 240,
      segments: 256,
      fog: 0.8,
      baseY: -50,
      seed: rng.int(1, 1e6),
      peaks: [peak(270, 150, 40)],
    },
  ];
}

function keepouts(namedRoads: readonly NamedRoad[], sites: ReturnType<typeof landmarkSites>) {
  const gate = sites.get('sungnyemun');
  const islands = gate ? [sungnyemunIsland(gate)] : [];
  const keepout = [...splitLakeKeepout(sites), ...islands];
  const sejong = namedRoads.find((r) => r.id === 'rd-sejong')?.points.at(-1);
  const roadOnly = [plazaRoadKeepout(), ...(sejong ? [sejongBendKeepout(sejong)] : [])];
  return { islands, keepout, sejong, roads: [...keepout, ...roadOnly] };
}

export function roadKeepout(): Obb[] {
  const bridges = makeBridges();
  const namedRoads = makeNamedRoads(bridges);
  return keepouts(namedRoads, landmarkSites(namedRoads, makeHighways(bridges), bridges)).roads;
}

export function generateLayout(seed = 2077): Layout {
  const bridges = makeBridges();
  const highways = makeHighways(bridges);
  const namedRoads = makeNamedRoads(bridges);
  const sites = landmarkSites(namedRoads, highways, bridges);
  const { islands, keepout, sejong, roads: roadKeepout } = keepouts(namedRoads, sites);
  const roads = joinRoadEnds(
    buildRoads(seed, bridges, namedRoads, roadKeepout).filter(
      (r) => !(sejong && r.kind === 'street' && bendStub(sejong, r.a, r.b)),
    ),
    bridges,
    roadKeepout,
  ).map((r, i) => ({ ...r, id: i }));

  const obstacles = new Obstacles();
  for (const r of roads) obstacles.add(r.a, r.b, r.width / 2 + 0.5);
  for (const hw of highways) {
    const s = highwaySamples(hw, 8);
    for (let i = 0; i < s.length - 1; i++) {
      obstacles.add(s[i] as Vec2, s[i + 1] as Vec2, hw.corridorHalf);
    }
    for (const p of hw.pillars) obstacles.add(p, p, 3);
  }
  for (const b of bridges) obstacles.add(b.landA, b.landB, b.width / 2 + 3);
  const c = RIVER.samples;
  for (let i = 0; i < c.length - 1; i++) {
    const a = c[i] as Vec2;
    const b = c[i + 1] as Vec2;
    obstacles.add(a, b, Math.max(riverWidthAt(a.x), riverWidthAt(b.x)) / 2 + RIVER_CLEARANCE);
  }
  const sg = SAETGANG.centerline;
  for (let i = 0; i < sg.length - 1; i++) {
    obstacles.add(sg[i] as Vec2, sg[i + 1] as Vec2, SAETGANG.width / 2 + RIVER_CLEARANCE);
  }

  const { lots, blocks, alleys } = buildLots(seed, obstacles, bridges, sites, islands);
  for (const a of alleys) {
    roads.push({
      id: roads.length,
      kind: 'alley',
      a: a.a,
      b: a.b,
      width: SANGGA_ALLEY,
      district: a.zone.kind,
      zoneId: a.zone.id,
    });
  }
  const roadHash = new GridHash();
  roads.forEach((r) => roadHash.insert(r.id, segmentBounds(r.a, r.b, r.width / 2)));
  const buildings = buildSpecs(seed, lots, blocks, roads, roadHash);
  const usedBlocks = blocks.filter((b) => b.buildingIds.length > 0);
  const openBlocks = blocks.filter((b) => b.buildingIds.length === 0);
  openBlocks.forEach((b) => (b.open = true));
  [...usedBlocks, ...openBlocks].forEach((b, i) => {
    for (const id of b.buildingIds) (buildings[id] as BuildingSpec).blockId = i;
    b.id = i;
  });
  const seam = seamBlocks(buildings, highways, usedBlocks.length + openBlocks.length, roads);
  const landmarks = makeLandmarks(buildings, sites);
  const allBlocks = [...usedBlocks, ...openBlocks, ...seam];
  const taxiStands = makeTaxiStands(seed, {
    roads,
    buildings,
    blocks: allBlocks,
    highways,
    landmarks,
    keepout: roadKeepout,
  });
  const slots = buildSlots(seed, roads, buildings, bridges, alleys, keepout, seam, taxiStands);

  const layout: Layout = {
    seed,
    extentX: EXTENT_X,
    extentZ: EXTENT_Z,
    bounds: contentBounds(buildings, roads, allBlocks),
    districts: [...ZONES],
    river: {
      ...RIVER,
      centerline: RIVER.centerline.map((p) => ({ ...p })),
      widths: [...RIVER.widths],
      parkWidths: [...RIVER.parkWidths],
      samples: RIVER.samples.map((p) => ({ ...p })),
      channels: RIVER.channels.map((ch) => ({
        ...ch,
        centerline: ch.centerline.map((p) => ({ ...p })),
      })),
    },
    bridges,
    highways,
    ridges: makeRidges(seed),
    roads,
    blocks: allBlocks,
    buildings,
    slots,
    taxiStands,
    infills: [],
    verges: [],
    islands: ISLANDS.map((i) => ({ ...i, polygon: i.polygon.map((p) => ({ ...p })) })),
    mountains: MOUNTAINS.map((m) => ({ ...m, peak: { ...m.peak } })),
    namedRoads,
    landmarks,
    skyLanes: makeSkyLanes(buildings, buildingHash(buildings)),
    palaceWalls: palaceWalls(roads.filter((r) => r.kind !== 'stair')),
    palacePonds: palacePonds(),
    lakes: makeLakes(sites),
    places: makePlaces(landmarks),
  };
  layout.infills = planInfills(layout);
  layout.verges = planVerges(layout).map(vergeStrip);
  return layout;
}

function contentBounds(
  buildings: readonly BuildingSpec[],
  roads: readonly Road[],
  blocks: readonly Block[],
): Bounds {
  const b: Bounds = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  const add = (x: number, z: number, r: number): void => {
    b.minX = Math.min(b.minX, x - r);
    b.maxX = Math.max(b.maxX, x + r);
    b.minZ = Math.min(b.minZ, z - r);
    b.maxZ = Math.max(b.maxZ, z + r);
  };
  for (const s of buildings) add(s.x, s.z, Math.hypot(s.w, s.d) / 2);
  for (const r of roads) {
    add(r.a.x, r.a.z, r.width / 2);
    add(r.b.x, r.b.z, r.width / 2);
  }
  for (const k of blocks) add(k.x, k.z, Math.hypot(k.w, k.d) / 2);
  return b;
}
