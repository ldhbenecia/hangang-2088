import * as THREE from 'three';
import { parseQuery } from '../core/query';
import { reducedMotion } from '../core/reducedMotion';
import {
  buildingFaces,
  highwayCurve,
  RIVER,
  roadSurfaceY,
  type BuildingFace,
  type Vec3,
} from '../city/layout';
import { MATERIAL, NEON, SCREEN_MIN_GAIN } from '../core/palette';
import type { CityModuleInstance, Ctx, Quality } from '../core/types';
import { buildAtlas } from './atlas';
import { fontStack, STATION_FONT } from './fonts';
import { buildCatalog } from './catalog';
import { createNeonUniforms } from './glsl';
import { linearRgb } from '../core/color';
import {
  bridgePaths,
  groundPathSteps,
  highwayPath,
  later,
  vehicleStreams,
  skyPaths,
} from './lanes';
import { LIGHT_BUDGETS, createLightPool } from './lights';
import { placeSigns, podiumDecks } from './placement';
import { planPodiums } from '../buildings/megaworks';
import { roadHeight } from '../buildings/roads';
import { lodDistancesFor } from '../buildings/params';
import { planStreetProps } from '../buildings/streetProps';
import { nearestRoadIndex } from './roadIndex';
import { buildHolograms, buildRings, buildScreens } from './screens';
import { buildFountains, fountainJets, fountainJetsFromNozzles } from './fountain';
import { buildPaint } from './paint';
import { createSelection } from './selection';
import {
  buildEmissiveSolids,
  buildFlatSigns,
  buildHalos,
  buildReflections,
  CROSS_REF_H,
  crossGeometry,
  emissiveSolidMaterial,
  neonHdr,
  signColor,
  tubeGeometry,
  type SolidInstance,
} from './signs';
import { buildStreet } from './street';
import { planStreet } from './streetPlan';
import { bulbPositions, bulbStrings, stringObstacles } from './strings';
import { buildTraffic, FLEET, pathTextures, type Traffic } from './traffic';
import type { Boats } from './boats';
import type { Trains } from './trains';
import {
  DECAL_ROAD_GAP,
  bannerWires,
  decalList,
  haloList,
  lightCandidates,
  stringWires,
} from './instances';

const SIDEWALK_FALLBACK = 0.2;
const CURVE_SAMPLES = 400;
const BULB_R = 0.07;
const BULB_HDR = 3;

// 첫 프레임 뒤에 붙는 조각은 청크를 못 받으면 그것만 빠진다. 거부 대신 끝나지 않는 약속을 주어 뒤의 then이 돌지 않는다
function late<T>(chunk: Promise<T>): Promise<T> {
  return chunk.catch((err: unknown) => {
    console.warn('[neon] late chunk skipped', err);
    return new Promise<never>(() => {});
  });
}
const load = {
  drones: () => late(import('./drones')),
  stationSigns: () => late(import('./stationSigns')),
  parkLights: () => late(import('./parkLights')),
  skyHolos: () => late(import('./skyHolos')),
  signals: () => late(import('./signals')),
  trafficLights: () => late(import('./trafficLights')),
  pedestrians: () => late(import('./pedestrians')),
  streetLife: (L: Ctx['LAYOUT']) =>
    late(import('./streetLifeData').then((m) => m.loadStreetLife(L))),
  robotsSite: () => late(import('./robotsSite')),
  skyRibbons: () => late(import('./skyRibbons')),
  signWalls: () => late(import('./signWalls')),
};

export function init(ctx: Ctx): CityModuleInstance {
  const { LAYOUT: L, env, scene } = ctx;
  const group = new THREE.Group();
  group.name = 'neon';
  const disposables: { dispose(): void }[] = [];

  // API가 없으면(테스트) layout 순수 함수를 쓴다
  const api = ctx.buildings;
  const specs = api?.specs ?? L.buildings;
  const faces: readonly (readonly BuildingFace[])[] =
    api?.faces ?? L.buildings.map((b) => buildingFaces(b));
  const sidewalkH = api?.sidewalkHeight ?? SIDEWALK_FALLBACK;
  const roadY = api?.roadY ?? 0;
  const infra = ctx.infra;
  // infra 곡선은 보이는 상판까지 잘려 있어 closed가 정확함
  const curveFor = (id: string): THREE.CatmullRomCurve3 | undefined => {
    const hw = L.highways.find((h) => h.id === id);
    return infra?.curves.get(id) ?? (hw ? highwayCurve(hw) : undefined);
  };
  const curveSamples = (id: string): Vec3[] | null => {
    const curve = curveFor(id);
    if (!curve) return null;
    return curve.getSpacedPoints(CURVE_SAMPLES).map((v) => ({ x: v.x, y: v.y, z: v.z }));
  };

  const shared = createNeonUniforms();
  const reduce = reducedMotion();
  shared.uMotion.value = reduce ? 0 : 1;
  shared.uScroll.value = reduce ? 0.3 : 1;

  const catalog = buildCatalog({ buildings: [...specs] });
  const atlas = buildAtlas(catalog, ctx.renderer, env.quality !== 'ci', env.quality === 'low');
  disposables.push(atlas.texture);
  const street = planStreet(L, catalog, sidewalkH);
  const P = placeSigns(L, faces, catalog, {
    reserved: street.flats.length,
    sidewalkH,
    decks: podiumDecks(planPodiums(L)),
  });

  const flats = buildFlatSigns(shared, atlas.texture, catalog, [
    ...P.flats.filter((f) => !f.wash),
    ...street.flats,
  ]);
  const paint = buildPaint(
    shared,
    atlas.texture,
    catalog,
    P.flats.filter((f) => f.wash),
  );
  const viewSize = new THREE.Vector2();
  const solidMat = emissiveSolidMaterial(shared);
  const tubes: SolidInstance[] = P.tubes.map((t) => ({
    x: t.x,
    y: t.y0,
    z: t.z,
    sx: t.radius,
    sy: t.y1 - t.y0,
    sz: t.radius,
    rotY: 0,
    color: signColor(t.color, neonHdr(t.color, (t.seed % 89) / 89) * 0.6),
    anim: t.anim,
    seed: t.seed,
    zone: t.zone,
    minPx: 1,
  }));
  const tubeMesh = buildEmissiveSolids(tubeGeometry(), solidMat, tubes, 'neon-tubes');
  const crossSolids: SolidInstance[] = P.crosses.map((c) => ({
    x: c.x,
    y: c.roofY + c.poleH,
    z: c.z,
    sx: c.h / CROSS_REF_H,
    sy: c.h / CROSS_REF_H,
    sz: c.h / CROSS_REF_H,
    rotY: c.rotY,
    color: signColor('neonRed', 6),
    anim: 0,
    seed: c.building,
    zone: c.zone,
  }));
  const crossMesh = buildEmissiveSolids(crossGeometry(), solidMat, crossSolids, 'neon-crosses');
  const poleMat = new THREE.MeshStandardMaterial({
    color: MATERIAL.bracing,
    metalness: 0.8,
    roughness: 0.5,
  });
  const poleGeo = new THREE.CylinderGeometry(0.08, 0.1, 1, 5).translate(0, 0.5, 0);
  const crossPoles = new THREE.InstancedMesh(poleGeo, poleMat, Math.max(1, P.crosses.length));
  const m4 = new THREE.Matrix4();
  P.crosses.forEach((c, i) => {
    crossPoles.setMatrixAt(i, m4.makeScale(1, c.poleH, 1).setPosition(c.x, c.roofY, c.z));
  });
  crossPoles.count = P.crosses.length;
  crossPoles.computeBoundingSphere();
  crossPoles.name = 'neon-cross-poles';
  const strings = bulbStrings(
    L,
    P.flats.filter((f) => f.building < 0),
    stringObstacles(P.flats, street),
  );
  const bannerWireList = bannerWires(P.flats, L);
  const wires = [...bannerWireList, ...stringWires(strings)];
  const wireGeo = new THREE.CylinderGeometry(0.03, 0.03, 1, 4).translate(0, 0.5, 0);
  const bannerCables = new THREE.InstancedMesh(wireGeo, poleMat, Math.max(1, wires.length));
  const up = new THREE.Vector3(0, 1, 0);
  const dir = new THREE.Vector3();
  const q = new THREE.Quaternion();
  wires.forEach((w, i) => {
    dir.set(w.b.x - w.a.x, w.b.y - w.a.y, w.b.z - w.a.z);
    const len = dir.length();
    q.setFromUnitVectors(up, dir.normalize());
    m4.compose(new THREE.Vector3(w.a.x, w.a.y, w.a.z), q, new THREE.Vector3(1, len, 1));
    bannerCables.setMatrixAt(i, m4);
  });
  bannerCables.count = wires.length;
  bannerCables.computeBoundingSphere();
  bannerCables.name = 'neon-banner-cables';
  const warmBulb = linearRgb(NEON.windowWarm.hex, BULB_HDR);
  const bulbs: SolidInstance[] = strings.flatMap((st, si) =>
    bulbPositions(st).map((p, i) => ({
      x: p.x,
      y: p.y,
      z: p.z,
      sx: BULB_R,
      sy: BULB_R,
      sz: BULB_R,
      rotY: 0,
      color: warmBulb,
      anim: 0,
      seed: si * 64 + i,
      zone: 0.4,
    })),
  );
  const bulbGeo = new THREE.OctahedronGeometry(1, 0);
  const bulbMesh = buildEmissiveSolids(bulbGeo, solidMat, bulbs, 'neon-string-bulbs');
  disposables.push(
    wireGeo,
    bulbGeo,
    bulbMesh.geometry,
    poleMat,
    poleGeo,
    solidMat,
    tubeMesh.geometry,
    crossMesh.geometry,
    flats.geometry,
    flats.material as THREE.Material,
  );

  const screens = buildScreens(
    shared,
    atlas.texture,
    catalog,
    P.screens,
    parseQuery(location.search).screen,
  ); // ?screen= 장면 고정
  const rings = buildRings(shared, atlas.texture, catalog, P.rings);
  const holos = buildHolograms(shared, atlas.texture, catalog, P.holos);
  const halos = buildHalos(shared, haloList(P));
  const decals = buildReflections(
    shared,
    decalList(P, street, faces, roadY, nearestRoadIndex(L, DECAL_ROAD_GAP), L.buildings),
  );
  for (const m of [screens, rings, holos, halos, decals, paint]) {
    disposables.push(m.geometry, m.material as THREE.Material);
  }
  const nozzles = ctx.infra?.fountainNozzles;
  const jets = nozzles
    ? fountainJetsFromNozzles(nozzles, L.river.waterY)
    : infra
      ? fountainJets(L.bridges, L.river.waterY)
      : []; // infra 청크를 못 받으면 대교가 없으니 분수도 없다
  const fountains = buildFountains(shared, jets);
  disposables.push(fountains.geometry, fountains.material as THREE.Material);
  let drones: THREE.Mesh | null = null;
  let disposed = false;
  void load.drones().then(async ({ buildDrones }) => {
    // 첫 프레임에 필요 없어 나중에 불러오고, 대형 글자는 간판 글꼴을 받은 뒤 굽는다
    await atlas.ready;
    if (disposed) return;
    drones = buildDrones(shared, L);
    if (!drones) return;
    group.add(drones);
    disposables.push(drones.geometry, drones.material as THREE.Material);
  });
  let peds: import('./pedestrians').Pedestrians | null = null;
  let stationSigns: import('./stationSigns').StationSigns | null = null;
  void Promise.all([load.stationSigns(), atlas.ready]).then(
    ([{ buildStationSigns, planRiverPark }]) => {
      if (disposed) return;
      stationSigns = buildStationSigns(shared, {
        props: planStreetProps(L),
        parkItems: planRiverPark(L).items,
        parkY: RIVER.parkY,
        font: fontStack(STATION_FONT),
        reach: (q) => lodDistancesFor(q)[1],
        buildFlatSigns,
      });
      if (!stationSigns) return;
      group.add(stationSigns.mesh);
      disposables.push(stationSigns);
    },
  );
  let parkLights: import('./parkLights').ParkLights | null = null;
  // atlas.ready는 첫 프레임 뒤에 풀린다. 공원 배치 계산(약 30 ms)을 부팅에서 뺀다
  void Promise.all([load.parkLights(), atlas.ready]).then(([{ buildParkLights }]) => {
    if (disposed) return;
    parkLights = buildParkLights(shared, L);
    group.add(parkLights.mesh);
    disposables.push(parkLights);
  });
  let signWalls: import('./signWalls').SignWalls | null = null;
  let signWallsAsked = env.quality === 'ci';
  const loadSignWalls = (): void => {
    signWallsAsked = true;
    void Promise.all([load.signWalls(), atlas.ready])
      .then(([{ buildSignWalls }]) => {
        if (disposed) return null;
        return buildSignWalls(shared, ctx.renderer, L, faces, P, strings);
      })
      .then((built) => {
        if (!built) return;
        if (disposed) {
          built.dispose();
          return;
        }
        signWalls = built;
        group.add(built.group);
        disposables.push(built);
      });
  };
  let skyHolos: THREE.Mesh | null = null;
  void Promise.all([load.skyHolos(), atlas.ready]).then(([{ buildSkyHolos }]) => {
    if (disposed) return;
    const built = buildSkyHolos(shared, L);
    if (!built) return;
    skyHolos = built.mesh;
    group.add(skyHolos);
    disposables.push(skyHolos.geometry, skyHolos.material as THREE.Material, built.texture);
  });
  group.add(
    flats,
    tubeMesh,
    crossMesh,
    crossPoles,
    bannerCables,
    bulbMesh,
    paint,
    screens,
    rings,
    holos,
    halos,
    decals,
    fountains,
  );

  const streetMeshes = buildStreet(street, solidMat);
  group.add(streetMeshes.group);
  disposables.push(streetMeshes);

  const sky = skyPaths(L.skyLanes);
  let traffic: Traffic | null = null;
  let trains: Trains | null = null;
  let boats: Boats | null = null;
  let polesNear: ((x: number, z: number) => void) | null = null;
  const poleCam = new THREE.Vector3(Infinity, 0, 0);
  const camNow = new THREE.Vector3();
  // 워커가 1초쯤 걸려 첫 프레임 뒤, 전원이 켜지는 동안 돌린다. 더 일찍 시작하면 첫 프레임이 늦어진다
  let framed = (): void => {};
  const firstFrame = new Promise<void>((ok) => (framed = ok));
  const life = env.quality === 'ci' ? null : firstFrame.then(() => load.streetLife(L));
  void load.signals().then(async ({ planTrafficLater, crossingWindows, parkedCars }) => {
    const busStops = L.slots.filter((q) => q.kind === 'busStop');
    const paths = await later(groundPathSteps(L.roads, (x, z, r) => roadHeight(r, x, z))); // 첫 프레임 뒤에 나눠 계산한다
    if (infra) paths.push(...bridgePaths(L.bridges)); // infra 없이 뜬 도시에는 대교와 고가가 없어 그 위 교통도 뺀다
    for (const hw of infra ? L.highways : []) {
      const s = curveSamples(hw.id);
      if (s) paths.push(highwayPath(hw.id, s, curveFor(hw.id)?.closed ?? hw.closed));
    }
    paths.push(...sky);
    const streams = vehicleStreams(paths, L.highways, { fleet: FLEET });
    // 열차나 배 청크를 못 받아도 차는 다닌다
    const [plan, rail, river] = await Promise.all([
      planTrafficLater(L.roads, paths, streams, busStops),
      infra?.railTracks ? import('./trains').catch(() => null) : null,
      infra ? import('./boats').catch(() => null) : null,
    ]);
    if (disposed) return;
    const parked = parkedCars(plan, L.taxiStands, L.roads, roadHeight, FLEET.seedOf);
    const routes = [...plan.paths, ...parked.paths];
    const lines = rail && infra?.railTracks ? rail.railLines(infra.railTracks) : [];
    const railPlan = rail?.planTrains(lines, routes.length, plan.sched.length / 4);
    routes.push(...lines.map((l) => l.path));
    const lanes = river?.boatPaths(L) ?? [];
    const fleet = river?.planBoats(lanes, routes.length) ?? [];
    routes.push(...lanes);
    const moving = pathTextures(routes, [plan.sched, ...(railPlan ? [railPlan.sched] : [])]);
    traffic = buildTraffic(
      shared,
      moving,
      [...plan.vehicles, ...parked.vehicles],
      ctx.camera,
      plan.sched,
    );
    if (rail && railPlan?.cars.length) trains = rail.buildTrains(shared, railPlan.cars, moving);
    if (river) boats = river.buildBoats(shared, fleet, moving);
    for (const m of [traffic, trains, boats]) {
      if (!m) continue;
      group.add(m.group);
      disposables.push(m);
    }
    disposables.push(moving);
    applyVisibility();
    applyQuality(env.quality);
    void load.trafficLights().then((tl) => {
      if (disposed) return;
      const heads = tl.signalHeads(plan, L.roads, roadSurfaceY);
      ctx.buildings?.addSignals(heads, { head: tl.HEAD_H, out: tl.POLE_OUT, arm: tl.ARM_UP });
      const lamps = tl.buildTrafficLights(shared, heads);
      const all = tl.signalPoles(heads);
      const write = streetMeshes.extraPoles(tl.NEAR_POLES * 2);
      const find = tl.nearPoleFinder(heads, all);
      polesNear = (x, z) => {
        const near = find(x, z);
        if (near) write(near);
      };
      group.add(lamps);
      disposables.push(lamps.geometry, lamps.material as THREE.Material);
      publish();
    });
    if (!life) return;
    const windows = crossingWindows(plan, paths);
    void load.pedestrians().then(({ buildPedestrians }) => {
      if (disposed) return;
      peds = buildPedestrians(shared, life, windows, env.quality === 'low');
      group.add(peds.mesh);
      disposables.push(peds);
    });
  });
  let siteRobots: THREE.Mesh | null = null;
  if (env.quality !== 'ci')
    void load.robotsSite().then(({ buildSiteRobots }) => {
      if (disposed) return;
      const built = buildSiteRobots(shared, L);
      siteRobots = built.mesh;
      group.add(siteRobots);
      disposables.push(built);
      applyVisibility();
    });
  let ribbons: THREE.Mesh | null = null;
  void load.skyRibbons().then(({ buildSkyRibbons }) => {
    if (disposed) return;
    ribbons = buildSkyRibbons(shared, sky);
    if (!ribbons) return;
    group.add(ribbons);
    disposables.push(ribbons.geometry, ribbons.material as THREE.Material);
  });

  const lights = createLightPool(lightCandidates(P, street));
  group.add(lights.group);
  disposables.push(lights);
  const selection = createSelection(shared);
  group.add(selection.mesh);
  disposables.push(selection);

  for (const o of group.children) o.castShadow = false;
  scene.add(group);

  const folder = ctx.gui.addFolder('Neon');
  const view = {
    signs: true,
    traffic: true,
    halos: true,
    reflections: true,
    holograms: true,
    fountains: true,
  };
  let lowFx = false;
  let tier: UserTier = 'high';
  const publish = (): void => {
    if (typeof window === 'undefined') return;
    const drawn = traffic?.drawn() ?? { vehicles: 0, flying: 0 };
    window.__neon = {
      quality: tier,
      signs: P.flats.length + street.flats.length,
      tubes: P.tubes.length,
      crosses: P.crosses.length,
      screens: P.screens.length,
      rings: P.rings.length,
      holograms: P.holos.length,
      halos: halos.visible ? instances(halos) : 0,
      decals: decals.visible ? instances(decals) : 0,
      lamps: street.lamps.length,
      vehicles: drawn.vehicles,
      flying: drawn.flying,
      trains: trains?.count ?? 0,
      fountainJets: fountains.visible ? jets.length : 0,
      pointLights: Object.values(LIGHT_BUDGETS[tier]).reduce((a, n) => a + n, 0),
      drawCalls: countDrawables(group),
    };
  };
  const signMeshes = [flats, tubeMesh, crossMesh, crossPoles, bannerCables, paint, screens, rings];
  const applyVisibility = (): void => {
    for (const m of signMeshes) m.visible = view.signs;
    bulbMesh.visible = view.signs && !lowFx;
    if (traffic) traffic.group.visible = view.traffic;
    if (trains) trains.group.visible = view.traffic;
    if (boats) boats.group.visible = view.traffic;
    halos.visible = view.halos && !lowFx;
    decals.visible = view.reflections && !lowFx;
    holos.visible = view.holograms;
    fountains.visible = view.fountains && !lowFx;
    if (siteRobots) siteRobots.visible = !lowFx; // 외벽·공사장 로봇은 low에서 끈다
  };
  const applyQuality = (q: Quality): void => {
    tier = userTier(q);
    lowFx = tier === 'low';
    if (!lowFx) atlas.sharpen();
    lights.setBudget(LIGHT_BUDGETS[tier]);
    applyVisibility();
    bannerCables.count = lowFx ? bannerWireList.length : wires.length;
    traffic?.setShare(TRAFFIC_SHARE[tier]);
    publish();
  };
  applyQuality(env.quality);
  const offQuality = ctx.onQuality(applyQuality);
  for (const key of Object.keys(view) as (keyof typeof view)[]) {
    folder.add(view, key).onChange(applyVisibility);
  }
  folder.close();

  return {
    update(dt, elapsed) {
      framed();
      atlas.start(); // 첫 프레임 뒤에 글꼴을 받는다(첫 프레임 전 0바이트)
      shared.uTime.value = elapsed;
      shared.uGain.value = env.neonGain;
      shared.uScreenGain.value = Math.max(env.neonGain, SCREEN_MIN_GAIN);
      shared.uPower.value = env.powerOn;
      if (!signWallsAsked && env.powerOn >= 1) loadSignWalls(); // 아틀라스를 그리는 일이 전원 켜짐을 늦추지 않게
      shared.uWet.value = env.wetness;
      shared.uNight.value = env.nightFactor;
      if (ribbons) ribbons.visible = view.traffic && env.nightFactor > 0.45;
      if (skyHolos) skyHolos.visible = view.holograms; // 드로콜 하나라 low(폰 기본)에서도 둔다
      if (drones) drones.visible = view.holograms && env.nightFactor > 0.45; // 낮에는 그리지 않음
      if (env.skyFill) shared.uSkyFill.value.copy(env.skyFill);
      shared.uViewH.value = ctx.renderer.getDrawingBufferSize(viewSize).y;
      traffic?.update(dt);
      if (polesNear) {
        ctx.camera.getWorldPosition(camNow);
        if ((camNow.x - poleCam.x) ** 2 + (camNow.z - poleCam.z) ** 2 > 40 * 40) {
          poleCam.copy(camNow); // 40 m 움직일 때마다 가까운 신호등 기둥을 다시 고른다
          polesNear(camNow.x, camNow.z);
        }
      }
      peds?.update(ctx.camera, env);
      signWalls?.update(ctx.camera.position, env.quality, view.signs);
      stationSigns?.update(ctx.camera.position, env.quality);
      parkLights?.update(dt, ctx.camera.position, env.nightFactor, view.reflections && !lowFx);
      lights.update(dt, ctx.camera.position, env.neonGain * env.nightFactor * env.powerOn);
      selection.update(env.selectedBuilding, specs);
    },
    dispose() {
      disposed = true;
      scene.remove(group);
      folder.destroy();
      offQuality();
      crossPoles.dispose();
      bannerCables.dispose();
      for (const d of disposables) d.dispose();
    },
  };
}

type UserTier = keyof typeof LIGHT_BUDGETS;

// 'ci'와 모르는 값은 high
function userTier(q: Quality): UserTier {
  return q === 'medium' || q === 'low' ? q : 'high';
}

const TRAFFIC_SHARE: Readonly<Record<UserTier, number>> = { high: 1, medium: 0.7, low: 0.4 };

function instances(m: THREE.Mesh): number {
  return m.geometry instanceof THREE.InstancedBufferGeometry ? m.geometry.instanceCount : 0;
}

function countDrawables(root: THREE.Object3D): number {
  let n = 0;
  root.traverseVisible((o) => {
    if (o instanceof THREE.InstancedMesh ? o.count > 0 : o instanceof THREE.Mesh) n++;
  });
  return n;
}
