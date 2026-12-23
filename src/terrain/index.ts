import * as THREE from 'three';
import { unpackGeometry } from '../core/packedGeometry';
import { awaitPrebuilt, takePrebuilt } from '../core/prebuilt';
import { DRAW_LAST } from '../core/drawOrder';
import { tileMesh } from '../core/tileMesh';
import { fillColorOrNight } from '../core/color';
import type { Ctx, CityModuleInstance } from '../core/types';
import { createGreenbeltMesh, type GreenbeltMesh } from './greenbeltMesh';
import { createGroundDetail } from './groundDetail';
import { createRidges, type RidgeEnv } from './ridges';
import { createRim } from './rim';
import { nearRidge } from './shape';
import { createWater } from './water';

export function init(ctx: Ctx): CityModuleInstance {
  const { scene, renderer, env, LAYOUT } = ctx;
  const group = new THREE.Group();
  group.name = 'terrain';

  const rim = createRim(nearRidge());
  const pre = takePrebuilt('terrain', LAYOUT);
  if (!pre)
    throw new Error('terrain: no prebuilt geometry (main awaits awaitPrebuilt before init)');
  const greenbeltData = pre.greenbelt;
  const detail = createGroundDetail(greenbeltData.field);
  const groundGeo = unpackGeometry(pre.ground);
  const groundMat = new THREE.MeshStandardMaterial({
    name: 'TerrainGround',
    vertexColors: true,
    roughness: 0.93,
    metalness: 0,
    polygonOffset: true,
    polygonOffsetFactor: 0, // 기울기 계수는 비스듬한 각도에서 수십 m로 커져 묻힌 물체가 비친다
    polygonOffsetUnits: 4, // 같은 높이의 도로·보도가 지면을 이기게 한다
  });
  rim.patch(groundMat);
  detail.patch(groundMat);
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.name = 'ground';
  ground.receiveShadow = true;
  ground.renderOrder = DRAW_LAST.ground;
  const groundTiles = tileMesh(ground, 8);
  group.add(groundTiles.group);

  const channelGeo = unpackGeometry(pre.channel);
  const channelMat = new THREE.MeshStandardMaterial({
    name: 'RiverChannel',
    vertexColors: true,
    roughness: 0.85,
    metalness: 0,
    polygonOffset: true,
    polygonOffsetFactor: 0,
    polygonOffsetUnits: 2, // 지면(4)보다 앞, y = 0의 도로·보도(0)보다 뒤
  });
  rim.patch(channelMat);
  detail.patch(channelMat);
  const channel = new THREE.Mesh(channelGeo, channelMat);
  channel.name = 'river-channel';
  channel.receiveShadow = true;
  channel.renderOrder = DRAW_LAST.ground;
  channel.matrixAutoUpdate = false;
  group.add(channel);

  const water = createWater(env.quality !== 'ci', rim);
  water.mesh.matrixAutoUpdate = false;
  water.mesh.renderOrder = DRAW_LAST.water;
  group.add(water.mesh);

  const greenbelt: GreenbeltMesh | null =
    env.quality === 'ci'
      ? null
      : createGreenbeltMesh(
          greenbeltData,
          () => awaitPrebuilt('trees', LAYOUT).then(() => takePrebuilt('trees', LAYOUT)),
          rim,
        );
  if (greenbelt) group.add(greenbelt.group);

  const ridges = createRidges(LAYOUT.ridges);
  group.add(ridges.group);
  let metro: { dispose(): void } | null = null;
  let disposed = false;
  import('./metroSkyline')
    .then((m) => {
      if (disposed) return;
      const sky = m.createMetroSkyline(LAYOUT.ridges, ridges.material);
      metro = sky;
      ridges.group.add(sky.mesh);
    })
    .catch(() => undefined); // 없어도 능선은 그대로

  scene.add(group);

  const ridgeEnv: RidgeEnv = {
    horizon: env.horizonColor,
    horizonAnti: env.horizonAntiColor ?? env.horizonColor,
    sunDirection: env.sunDirection,
    dayFactor: env.dayFactor,
    rain: env.rain,
    clear: env.clear,
    fogColor: env.fogColor,
  };

  return {
    update(_dt, elapsed) {
      // lighting이 fill을 내기 전에는 건물과 같은 밤 바닥값을 써서 지면과 벽이 어긋나지 않게 한다.
      fillColorOrNight(env, groundMat.emissive);
      channelMat.emissive.copy(groundMat.emissive);
      detail.update(env.skyFill, env.nightFactor);
      ridgeEnv.dayFactor = env.dayFactor;
      ridgeEnv.rain = env.rain;
      ridgeEnv.clear = env.clear;
      water.update(elapsed, env.nightFactor, env.skyColor, env.horizonColor);
      ridges.update(elapsed, ridgeEnv, renderer.getPixelRatio());
      rim.update(ridgeEnv);
      greenbelt?.update(ctx.camera.position, env);
    },
    dispose() {
      disposed = true;
      metro?.dispose();
      rim.dispose();
      scene.remove(group);
      groundTiles.dispose();
      groundGeo.dispose();
      groundMat.dispose();
      channelGeo.dispose();
      channelMat.dispose();
      water.dispose();
      ridges.dispose();
      detail.dispose();
      greenbelt?.dispose();
    },
  };
}
