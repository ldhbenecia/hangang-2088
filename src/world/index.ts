import type { CityModuleInstance, Ctx } from '../core/types';
import { createWorldFacade } from './buildings/material';
import { createFuture } from './future';
import { showCredit } from './credit';
import { createGroundMaterial } from './ground/material';
import { createPool } from './pool';
import { createWorldHolos } from './holo';
import { ringKnobs } from './rings';
import { world } from './state';
import { createWorldSigns } from './signs';
import { createTileLayer, type TileView } from './tiles';

const FAR = 40000; // m
const NEAR = 0.3; // m, 눈높이
const READY_RADIUS = 900; // m, 부팅이 기다리는 타일
const READY_TIMEOUT = 20000; // ms

// 지붕들보다 높이 뜨면 가까운 면을 밀어 먼 땅의 깊이 정밀도를 얻는다
export function nearPlane(aboveRoofs: number): number {
  return Math.min(30, Math.max(NEAR, aboveRoofs * 0.25));
}

export function init(ctx: Ctx): CityModuleInstance {
  const state = world.state;
  if (!state) throw new Error('world: not prepared');
  const { store, index, plan, base } = state;
  const { camera, env, scene } = ctx;
  const ground = createGroundMaterial();
  const facade = createWorldFacade(ctx);
  const pool = createPool(env.quality === 'ci' ? 1 : 2, { base, tiles: index.tiles });
  const signs = env.quality === 'ci' ? null : createWorldSigns(ctx);
  const tiles = createTileLayer({
    tiles: index.tiles,
    store,
    plan,
    pool,
    ground,
    facade,
    knobs: ringKnobs(env.quality),
    signs,
  });
  scene.add(tiles.group);
  const roofs = store.site.maxHeight; // 실제 건물의 지붕. setSolids 뒤에는 타워 꼭대기까지 오른다
  const future = createFuture(ctx, { base, onSolids: (list) => store.setSolids(list) });
  const holos = signs
    ? createWorldHolos(ctx, signs.shared, (x, z) => store.site.groundHeight(x, z))
    : null;
  const hideCredit = showCredit(index.attribution);
  const offQuality = ctx.onQuality((q) => tiles.setKnobs(ringKnobs(q)));
  ctx.world = { pending: () => tiles.pending() };
  const previous = { near: camera.near, far: camera.far };

  const view: TileView = { x: 0, z: 0, above: 0 };
  const step = (): void => {
    const p = camera.position;
    view.x = p.x;
    view.z = p.z;
    view.above = Math.max(0, p.y - roofs);
    if (tiles.update(view)) ctx.requestShadowUpdate();
    const near = Math.min(nearPlane(view.above), Math.max(NEAR, future.clearance(p) * 0.4));
    if (Math.abs(near - camera.near) > camera.near * 0.1 || camera.far !== FAR) {
      camera.near = near;
      camera.far = FAR;
      camera.updateProjectionMatrix();
    }
  };

  return {
    async ready(progress) {
      const deadline = performance.now() + READY_TIMEOUT;
      step();
      while (!tiles.settled(READY_RADIUS) && performance.now() < deadline) {
        await new Promise((r) => setTimeout(r, 16));
        step();
        const { done, total } = tiles.counts();
        progress(`서울 지도 ${done} / ${total} 타일`);
      }
      const late = new Promise<void>((r) =>
        setTimeout(r, Math.max(0, deadline - performance.now())),
      );
      await Promise.race([future.ready(), late]);
    },
    update(dt, elapsed) {
      step();
      ground.update(env, elapsed);
      facade.update(env, dt, elapsed);
      future.update(dt, elapsed);
      signs?.update(elapsed);
      holos?.update(elapsed);
    },
    dispose() {
      offQuality();
      hideCredit();
      tiles.dispose();
      signs?.dispose();
      future.dispose();
      holos?.dispose();
      pool.dispose();
      ground.dispose();
      facade.dispose();
      scene.remove(tiles.group);
      delete ctx.world;
      camera.near = previous.near;
      camera.far = previous.far;
      camera.updateProjectionMatrix();
    },
  };
}
