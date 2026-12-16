import * as THREE from 'three';
import { unpackGeometry } from '../core/packedGeometry';
import { takePrebuilt } from '../core/prebuilt';
import { buildingTop } from '../city/layout';
import { fillColorOrNight } from '../core/color';
import { reducedMotion } from '../core/reducedMotion';
import type { BuildingsApi, CityModuleInstance, Ctx } from '../core/types';
import { LOD0_BUDGET_MS } from './lod';
import { apiFaces } from './archetypes';
import { formSpec } from './futureForm';
import { createFacadeMaterial, createFacadeUniforms } from './facadeMaterial';
import { createFacadeDetail } from './facadeDetail';

const SKYWORKS_FRAME = 4; // 첫 프레임 뒤에 동적 import
import { chunkGrid, lodDistancesFor } from './params';
import { ROAD_Y, SIDEWALK_H } from './roads';
import { createRoadMarks } from './roadMarks';
import { SIZE, planStreetProps } from './streetProps';
import { GeoBuilder } from './builder';
import { createWetMaterial, puddleTexture } from './wetSurface';
import { streetTest, collectChunks } from './chunks';
import { createChunkLods } from './chunkLod';

function streetSurfaces(LAYOUT: Ctx['LAYOUT']) {
  const pre = takePrebuilt('buildings', LAYOUT);
  if (!pre) throw new Error('buildings: no prebuilt roads (main awaits awaitPrebuilt before init)');
  const puddle = puddleTexture(LAYOUT.seed, pre.puddle);
  const wet = { value: 0.55 };
  const puddleNight = { value: 1 };
  const roadMat = createWetMaterial('road', puddle, wet, puddleNight, 0.6);
  const walkMat = createWetMaterial('sidewalk', puddle, wet, puddleNight, 0.7);
  const roadGeo = unpackGeometry(pre.roads);
  const walkGeo = unpackGeometry(pre.walks);
  const roads = new THREE.Mesh(roadGeo, roadMat);
  roads.name = 'roads';
  roads.receiveShadow = true;
  const walks = new THREE.Mesh(walkGeo, walkMat);
  walks.name = 'sidewalks';
  walks.receiveShadow = true;
  return {
    meshes: [roads, walks] as const,
    marks: createRoadMarks(roadGeo),
    roadMat,
    walkMat,
    wet,
    puddleNight,
    dispose(): void {
      roadGeo.dispose();
      walkGeo.dispose();
      roadMat.dispose();
      walkMat.dispose();
      puddle.dispose();
    },
  };
}

export function init(ctx: Ctx): CityModuleInstance {
  const { scene, LAYOUT, CITY, env, gui } = ctx;
  const group = new THREE.Group();
  group.name = 'buildings';
  scene.add(group);

  const onStreet = streetTest(LAYOUT.roads);
  const grid = chunkGrid(LAYOUT, CITY.chunkSize);
  const chunks = collectChunks(LAYOUT, grid, onStreet);
  const ci = env.quality === 'ci'; // 부팅 때 고정, 중간에 바뀌지 않음

  const uniforms = createFacadeUniforms();
  const cycleMotion = reducedMotion() ? 0 : 1;
  const facade = createFacadeMaterial(uniforms, false);
  const facadeNear = ci ? facade : createFacadeMaterial(uniforms, true);
  const lods = createChunkLods(ctx, group, chunks, facade, facadeNear, ci, grid);
  const detail = ci ? null : createFacadeDetail(ctx, uniforms);
  let skyworks: { dispose(): void } | null = null;
  let skyworksPending = !ci; // SKYWORKS_FRAME에 불러와 근처 청크 LOD0을 다시 만든다. 캡처가 기다린다
  let vendors: import('./streetVendors').StreetVendors | null = null;
  let frames = 0;
  let disposed = false;
  let lakeside: { dispose(): void } | null = null;
  let lakesidePending = !ci && LAYOUT.lakes.length > 0; // 붙기 전에는 lod0Pending에 1을 더해 캡처가 기다린다
  if (lakesidePending) {
    import('./lakeside')
      .then((m) => {
        if (disposed) return;
        lakeside = m.createLakeside(LAYOUT, group, facade);
        ctx.requestShadowUpdate();
      })
      .catch(() => undefined) // 없어도 호수 수면과 산책로는 terrain이 그린다
      .finally(() => {
        lakesidePending = false;
      });
  }
  let plaza: { dispose(): void } | null = null;
  let plazaPending = true;
  import('./gwanghwamun')
    .then((m) => {
      if (disposed) return;
      plaza = m.createGwanghwamunPlaza(LAYOUT, group, facade);
      ctx.requestShadowUpdate();
    })
    .catch(() => undefined) // 없어도 광장 자리는 빈 땅으로 남는다
    .finally(() => {
      plazaPending = false;
    });
  let blueHouse: { dispose(): void } | null = null;
  let blueHousePending = true;
  import('./cheongwadae')
    .then((m) => {
      if (disposed) return;
      blueHouse = m.createBlueHouse(LAYOUT, group, facade);
      ctx.requestShadowUpdate();
    })
    .catch(() => undefined) // 없어도 청와대 터는 빈 땅으로 남는다
    .finally(() => {
      blueHousePending = false;
    });
  let cityHall: { dispose(): void } | null = null;
  let cityHallPending = true;
  import('./seoulCityHall')
    .then((m) => {
      if (disposed) return;
      cityHall = m.createCityHall(LAYOUT, group, facade);
      ctx.requestShadowUpdate();
    })
    .catch(() => undefined) // 없어도 시청 부지는 빈 땅으로 남는다
    .finally(() => {
      cityHallPending = false;
    });
  let nodeul: { dispose(): void } | null = null;
  let nodeulPending = true;
  import('./nodeul')
    .then((m) => {
      if (disposed) return;
      nodeul = m.createNodeul(LAYOUT, group, facade);
      ctx.requestShadowUpdate();
    })
    .catch(() => undefined) // 없어도 섬은 terrain이 그린다
    .finally(() => {
      nodeulPending = false;
    });
  let gwanak: { dispose(): void } | null = null;
  let gwanakPending = true;
  import('./gwanak')
    .then((m) => {
      if (disposed) return;
      gwanak = m.createGwanak(group, facade);
      ctx.requestShadowUpdate();
    })
    .catch(() => undefined) // 없어도 산동네와 캠퍼스는 그대로다
    .finally(() => {
      gwanakPending = false;
    });
  const loadSkyworks = (): void => {
    import('./skyworks')
      .then((m) => {
        if (disposed) return;
        skyworks = m.createSkyworks(LAYOUT, group, facade, lods.addLod0);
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
    maxHeight: specs.reduce((m, s) => Math.max(m, buildingTop(s)), 0),
    roadY: ROAD_Y,
    sidewalkHeight: SIDEWALK_H,
    materials: { facade, facadeNear, road: street.roadMat, sidewalk: street.walkMat },
    lod0Pending: () =>
      lods.pending() +
      (lakesidePending ? 1 : 0) +
      (plazaPending ? 1 : 0) +
      (blueHousePending ? 1 : 0) +
      (cityHallPending ? 1 : 0) +
      (nodeulPending ? 1 : 0) +
      (gwanakPending ? 1 : 0) +
      (skyworksPending ? 1 : 0),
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
      if (env.skyFill) uniforms.uSkyFill.value.copy(env.skyFill);
      else uniforms.uSkyFill.value.setRGB(0, 0, 0);
      uniforms.uPower.value = env.powerOn;
      uniforms.uTime.value = elapsed;
      uniforms.uCycle.value = cycleMotion * elapsed;
      detail?.update(dt);
      if (++frames === SKYWORKS_FRAME && !ci) loadSkyworks();
      street.wet.value = Math.max(env.wetness, 0.55 * env.nightFactor);
      street.puddleNight.value = env.nightFactor;
      lods.update(ci ? 0 : LOD0_BUDGET_MS);
      vendors?.update(ctx.camera.position, lodDistancesFor(env.quality)[1]);
      street.marks.update(ctx.camera);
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
      skyworks?.dispose();
      vendors?.dispose();
      lakeside?.dispose();
      plaza?.dispose();
      blueHouse?.dispose();
      cityHall?.dispose();
      nodeul?.dispose();
      gwanak?.dispose();
      if (detail) detail.dispose();
      else uniforms.uDetail.value.dispose();
      folder.destroy();
      if (ctx.buildings === api) delete ctx.buildings;
    },
  };
}
