import * as THREE from 'three';
import { unpackGeometry } from '../core/packedGeometry';
import { takePrebuilt } from '../core/prebuilt';
import { DRAW_LAST } from '../core/drawOrder';
import { tileMesh } from '../core/tileMesh';
import { CITY, type Layout } from '../city/layout';
import { fillColorOrNight } from '../core/color';
import { reducedMotion } from '../core/reducedMotion';
import type { BuildingsApi, CityModuleInstance, Ctx } from '../core/types';
import { LOD0_BUDGET_MS } from './lod';
import { apiFaces } from './archetypes';
import { formSpec } from './futureForm';
import { createFacadeMaterial, createFacadeUniforms } from './facadeMaterial';
import { createFacadeDetail } from './facadeDetail';

const ROAD_FILL = 0.8; // 지면 채움빛에 대한 길과 보도의 몫
const SKYWORKS_FRAME = 4; // 첫 프레임 뒤에 동적 import
const SLICE_MS = 8; // 한 프레임에 쓰는 준비 시간
import { chunkGrid, lodDistancesFor } from './params';
import { ROAD_Y, SIDEWALK_H } from './roads';
import { createRoadMarks } from './roadMarks';
import { SIZE, planStreetProps } from './streetProps';
import { GeoBuilder } from './builder';
import { createMaterialUniforms } from '../materials/uniforms';
import type { MaterialLibrary } from '../materials/library';
import { createWetMaterial, puddleTexture } from './wetSurface';
import { streetTest, collectChunks } from './chunks';
import { createChunkLods } from './chunkLod';

// 늘 그리는 윗면(묶음 0)은 walks에 남겨 조각으로 나누고, 칸마다 가까이서만 그리는 턱은 따로 뗀다
function splitCurbs(walks: THREE.BufferGeometry): THREE.BufferGeometry {
  const index = walks.getIndex();
  const top = walks.groups.find((g) => g.materialIndex === 0);
  if (!index || !top || top.start !== 0) throw new Error('buildings: sidewalk groups are missing');
  const curbs = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(walks.attributes)) curbs.setAttribute(name, a);
  curbs.setIndex(new THREE.BufferAttribute(index.array.slice(top.count), 1));
  for (const g of walks.groups)
    if (g !== top) curbs.addGroup(g.start - top.count, g.count, g.materialIndex);
  curbs.boundingSphere = walks.boundingSphere;
  walks.setIndex(new THREE.BufferAttribute(index.array.slice(0, top.count), 1));
  walks.clearGroups();
  return curbs;
}

function streetSurfaces(LAYOUT: Ctx['LAYOUT']) {
  const pre = takePrebuilt('buildings', LAYOUT);
  if (!pre) throw new Error('buildings: no prebuilt roads (main awaits awaitPrebuilt before init)');
  const puddle = puddleTexture(LAYOUT.seed, pre.puddle);
  const wet = { value: 0.55 };
  const puddleNight = { value: 1 };
  const rain = { uRain: { value: 0 }, uTime: { value: 0 } };
  const sky = { value: new THREE.Color(0, 0, 0) };
  const floor = createMaterialUniforms();
  const roadMat = createWetMaterial('road', puddle, wet, puddleNight, 0.6, rain, sky, floor);
  const walkMat = createWetMaterial('sidewalk', puddle, wet, puddleNight, 0.7, rain, sky, floor);
  const roadGeo = unpackGeometry(pre.roads);
  const walkGeo = unpackGeometry(pre.walks);
  const roads = new THREE.Mesh(roadGeo, roadMat);
  roads.name = 'roads';
  roads.receiveShadow = true;
  roads.renderOrder = DRAW_LAST.road;
  const curbGeo = splitCurbs(walkGeo);
  const curbs = new THREE.Mesh(curbGeo, walkMat);
  curbs.name = 'curbs';
  curbs.receiveShadow = true;
  curbs.renderOrder = DRAW_LAST.road;
  const walks = new THREE.Mesh(walkGeo, walkMat);
  walks.name = 'sidewalks';
  walks.receiveShadow = true;
  walks.renderOrder = DRAW_LAST.road;
  const walkTiles = tileMesh(walks, 4); // 도로는 roadMarks가 인덱스 순서와 그룹을 쓰므로 나누지 않는다
  return {
    meshes: [roads, walkTiles.group, curbs] as const,
    marks: [createRoadMarks(roadGeo), createRoadMarks(curbGeo)],
    roadMat,
    walkMat,
    wet,
    puddleNight,
    rain,
    sky,
    floor,
    dispose(): void {
      walkTiles.dispose();
      roadGeo.dispose();
      walkGeo.dispose();
      curbGeo.dispose();
      roadMat.dispose();
      walkMat.dispose();
      puddle.dispose();
    },
  };
}

type Site = { dispose(): void };
type CreateSite = (L: Layout, group: THREE.Group, facade: THREE.Material) => Site | null;

// 첫 프레임 뒤에 붙는 랜드마크 부지. 새 부지는 여기에 한 줄을 더한다(문자열 import라야 청크가 나뉜다)
const LAZY_SITES: readonly {
  load: () => Promise<CreateSite>;
  skip?: (L: Layout, ci: boolean) => boolean;
}[] = [
  {
    load: () => import('./lakeside').then((m) => m.createLakeside),
    skip: (L, ci) => ci || L.lakes.length === 0, // 없어도 호수 수면과 산책로는 terrain이 그린다
  },
  { load: () => import('./gwanghwamun').then((m) => m.createGwanghwamunPlaza) },
  { load: () => import('./cheongwadae').then((m) => m.createBlueHouse) },
  { load: () => import('./seoulCityHall').then((m) => m.createCityHall) },
  { load: () => import('./nodeul').then((m) => m.createNodeul) },
  {
    load: () =>
      import('./gwanak').then((m) => (_L, group, facade) => m.createGwanak(group, facade)),
  },
];

// 배치만 읽는 계산. 지면 높이도 읽으므로 배치가 공개된 뒤에만 부른다
function plan(L: Layout) {
  const onStreet = streetTest(L.roads);
  const grid = chunkGrid(L, CITY.chunkSize);
  const chunks = collectChunks(L, grid, onStreet);
  for (const c of chunks) c.built = [c.l1.build(), c.l2.build()];
  return { L, onStreet, grid, chunks };
}

let ready: ReturnType<typeof plan> | null = null;

export function prepare(L: Layout): void {
  ready = plan(L);
}

export function init(ctx: Ctx): CityModuleInstance {
  const { scene, LAYOUT, env, gui } = ctx;
  const group = new THREE.Group();
  group.name = 'buildings';
  scene.add(group);

  const { onStreet, grid, chunks } = ready?.L === LAYOUT ? ready : plan(LAYOUT);
  ready = null; // 청크의 빌더는 한 번만 쓸 수 있다
  const ci = env.quality === 'ci'; // 부팅 때 고정, 중간에 바뀌지 않음

  const uniforms = createFacadeUniforms();
  const cycleMotion = reducedMotion() ? 0 : 1;
  const facade = createFacadeMaterial(uniforms, false);
  const facadeNear = ci ? facade : createFacadeMaterial(uniforms, true);
  const lods = createChunkLods(ctx, group, chunks, facade, facadeNear, ci, grid);
  const detail = ci ? null : createFacadeDetail(ctx, uniforms);
  let skyworks: { dispose(): void } | null = null;
  let skyworksPending = !ci; // SKYWORKS_FRAME에 불러와 근처 청크 LOD0을 다시 만든다. 캡처가 기다린다
  let nearDetail: import('./streetNear').NearDetail | null = null;
  const lateItems: import('./streetNear').NearItem[] = []; // 신호등과 노점. nearDetail보다 먼저 올 수도, 늦게 올 수도 있다
  let vendors: import('./streetVendors').StreetVendors | null = null;
  let frames = 0;
  let disposed = false;
  const sites: Site[] = [];
  let sitesPending = 0; // 붙기 전에는 lod0Pending에 더해 캡처가 기다린다
  for (const site of LAZY_SITES) {
    if (site.skip?.(LAYOUT, ci)) continue;
    sitesPending++;
    site
      .load()
      .then((create) => {
        if (disposed) return;
        const site = create(LAYOUT, group, facade);
        if (site) sites.push(site);
        ctx.requestShadowUpdate();
      })
      .catch(() => undefined) // 없어도 그 자리는 빈 땅이나 terrain이 그린 바닥으로 남는다
      .finally(() => {
        sitesPending--;
      });
  }
  let floorLibrary: MaterialLibrary | null = null;
  let floorAsked = false;
  const loadFloor = (): void => {
    import('../materials/library')
      .then((m) => {
        if (disposed) return;
        floorLibrary = m.createMaterialLibrary({
          renderer: ctx.renderer,
          set: 'floor',
          uniforms: street.floor,
          quality: env.quality,
          onQuality: ctx.onQuality,
        });
      })
      .catch(() => undefined); // 없어도 바닥은 단색으로 남는다
  };
  const loadSkyworks = (): void => {
    const gone = (): boolean => disposed; // await 사이에 바뀐다
    Promise.all([import('./skyworks'), import('./streetFurniture'), import('./streetNear')])
      .then(async ([m, furniture, near]) => {
        if (gone()) return;
        nearDetail = near.createNearDetail(furniture.nearDetails(LAYOUT), group, facadeNear);
        nearDetail.add(lateItems);
        const attach = (): void => furniture.addStreetFurniture(LAYOUT, lods.addLod0);
        const steps = m.skyworksSteps(LAYOUT, group, facade, lods.addLod0, attach);
        skyworks = await m.runSliced(steps, SLICE_MS, m.nextFrame, gone);
        if (gone()) skyworks?.dispose();
        ctx.requestShadowUpdate();
      })
      .catch(() => undefined) // 없어도 도시는 그대로
      .finally(() => {
        skyworksPending = false;
      });
    import('./streetVendors')
      .then((m) => {
        if (disposed) return;
        const taken = planStreetProps(LAYOUT).map((p) => {
          const [w, d] = SIZE[p.kind];
          return { x: p.x, z: p.z, r: Math.hypot(w, d) / 2 };
        });
        vendors = m.createStreetVendors(LAYOUT, taken, group, facadeNear, GeoBuilder);
        lateItems.push(...vendors.details);
        nearDetail?.add(vendors.details);
      })
      .catch(() => undefined);
  };
  const info = {
    chunks: chunks.length,
    'tris LOD1': lods.triangles.l1,
    'tris LOD2': lods.triangles.l2,
    'LOD0 chunks': 0,
  };

  const street = streetSurfaces(LAYOUT);
  group.add(...street.meshes);

  const specs = LAYOUT.buildings.map(formSpec); // neon은 이 tier로 간판 면을 고른다
  const api: BuildingsApi = {
    group,
    specs,
    faces: LAYOUT.buildings.map((s) => apiFaces(s, onStreet)),
    roadY: ROAD_Y,
    sidewalkHeight: SIDEWALK_H,
    addSignals: (heads, dims) => {
      if (ci) return;
      void import('./streetSignals')
        .then((m) => {
          if (disposed) return;
          const items = m.signalDetails(heads, dims);
          lateItems.push(...items);
          nearDetail?.add(items);
        })
        .catch(() => undefined); // 없어도 기둥과 등은 neon이 그린다
    },
    lod0Pending: () => lods.pending() + sitesPending + (skyworksPending ? 1 : 0),
  };
  ctx.buildings = api;

  const params = { litScale: 1 };
  const folder = gui.addFolder('Buildings');
  folder.add(params, 'litScale', 0, 3, 0.05).name('Lit windows ×');
  for (const k of Object.keys(info) as (keyof typeof info)[])
    folder.add(info, k).listen().disable();
  folder.close();

  return {
    update(dt, elapsed) {
      uniforms.uLitRatio.value = env.windowLitRatio * params.litScale;
      uniforms.uNight.value = env.nightFactor;
      uniforms.uLamps.value = env.lampsOn;
      fillColorOrNight(env, uniforms.uFillColor.value);
      if (env.surfaceFill) uniforms.uSkyFill.value.copy(env.surfaceFill);
      else uniforms.uSkyFill.value.setRGB(0, 0, 0);
      uniforms.uPower.value = env.powerOn;
      uniforms.uTime.value = elapsed;
      uniforms.uCycle.value = cycleMotion * elapsed;
      detail?.update(dt);
      if (++frames === SKYWORKS_FRAME && !ci) loadSkyworks();
      if (!floorAsked && !ci && env.powerOn >= 1) {
        floorAsked = true; // 질감 7 MB가 전원 켜짐이 기다리는 청크와 회선을 다투지 않게
        loadFloor();
      }
      floorLibrary?.update(dt);
      street.wet.value = Math.max(env.wetness, 0.55 * env.nightFactor);
      street.puddleNight.value = env.nightFactor;
      // 채움빛이 없으면 밤과 노을에 길만 땅보다 검게 뚫린다
      for (const m of [street.roadMat, street.walkMat])
        fillColorOrNight(env, m.emissive).multiplyScalar(ROAD_FILL);
      if (env.surfaceFill) street.sky.value.copy(env.surfaceFill);
      street.rain.uRain.value = env.rain;
      street.rain.uTime.value = elapsed;
      lods.update(ci ? 0 : LOD0_BUDGET_MS);
      vendors?.update(ctx.camera.position, lodDistancesFor(env.quality)[1]);
      nearDetail?.update(ctx.camera.position, lodDistancesFor(env.quality)[1] > 0);
      for (const m of street.marks) m.update(ctx.camera);
      info['LOD0 chunks'] = lods.lod0Count();
    },
    dispose() {
      scene.remove(group);
      lods.dispose();
      street.dispose();
      facade.dispose();
      if (facadeNear !== facade) facadeNear.dispose();
      uniforms.uDigits.value.dispose();
      disposed = true;
      if (floorLibrary) floorLibrary.dispose();
      else street.floor.detail.value.dispose();
      skyworks?.dispose();
      vendors?.dispose();
      nearDetail?.dispose();
      for (const site of sites) site.dispose();
      if (detail) detail.dispose();
      else uniforms.uDetail.value.dispose();
      folder.destroy();
      if (ctx.buildings === api) delete ctx.buildings;
    },
  };
}
