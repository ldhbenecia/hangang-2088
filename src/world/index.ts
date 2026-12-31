import type { CityModuleInstance, Ctx } from '../core/types';
import { createWorldFacade } from './buildings/material';
import { createPropLayer } from './buildings/props';
import { createSpill } from '../lighting/spill';
import { createFuture } from './future';
import { createWaistLight } from './future/waistLight';
import { showCredit } from './credit';
import { createGroundMaterial } from './ground/material';
import { createRiverWater } from './ground/water';
import { Surface } from './ground/surfaces';
import { createLandmarkLayer } from './landmarks';
import { createPool } from './pool';
import { createWorldHolos } from './holo';
import { ringKnobs } from './rings';
import { shopSpill } from './spill';
import type { WorldLife } from './life';
import { WIDE_FILE } from './format';
import type { WideLand } from './wide';
import { world } from './state';
import { createWorldSigns } from './signs';
import { createTileLayer, type TileView } from './tiles';

const FAR = 40000; // m
const NEAR = 0.3; // m, 눈높이
const READY_RADIUS = 900; // m, 부팅이 기다리는 타일
const READY_TIMEOUT = 20000; // ms
const SHADOW_GAP = 500; // ms, 타일이 몰려오는 동안 그림자 지도를 다시 그리는 간격

// 지붕들보다 높이 뜨면 가까운 면을 밀어 먼 땅의 깊이 정밀도를 얻는다
export function nearPlane(aboveRoofs: number): number {
  return Math.min(30, Math.max(NEAR, aboveRoofs * 0.25));
}

const propReach = (q: Ctx['env']['quality']): number => (q === 'high' ? 45 : 28); // m

export function init(ctx: Ctx): CityModuleInstance {
  const state = world.state;
  if (!state) throw new Error('world: not prepared');
  const { store, index, plan, base } = state;
  const { camera, env, scene } = ctx;
  const light = createWaistLight();
  const ground = createGroundMaterial(ctx);
  const water = createRiverWater();
  const facade = createWorldFacade(ctx);
  const props = createPropLayer(facade.walls);
  for (const m of [ground.material, facade.near, facade.mid, props.material]) light.shine(m);
  const spill = createSpill();
  spill.light(ground.material, 'ground', `gKind != ${Surface.water}`); // 물의 반사는 땅 재질이 맡는다
  spill.light(facade.near, 'wall');
  spill.light(facade.mid, 'wall');
  spill.light(props.material, 'wall');
  const pool = createPool(env.quality === 'ci' ? 1 : 2, {
    base,
    tiles: index.tiles,
    bundles: index.bundles,
  });
  const signs =
    env.quality === 'ci' ? null : createWorldSigns(ctx, (x, z) => store.site.groundHeight(x, z));
  const landmarks = createLandmarkLayer(facade.near);
  const tiles = createTileLayer({
    tiles: index.tiles,
    store,
    landmarks,
    plan,
    pool,
    ground,
    water,
    facade,
    knobs: ringKnobs(env.quality),
    onProps: (id, x, z, list) => props.set(id, x, z, list),
    signs,
    onWalls(id, x, z, walls) {
      if (walls.length) spill.set(`shops ${id}`, shopSpill(walls, x, z));
      else spill.remove(`shops ${id}`);
    },
  });
  scene.add(tiles.group, landmarks.group, props.group);
  const roofs = store.site.maxHeight; // 실제 건물의 지붕. setSolids 뒤에는 타워 꼭대기까지 오른다
  const future = createFuture(ctx, {
    base,
    light,
    walls: facade.walls,
    farLand: () => store.site.farLand(),
    onSolids: (list) => store.setSolids(list),
    onTowers: (list) => water.setTowers(list),
  });
  const holos = signs
    ? createWorldHolos(ctx, signs.shared, (x, z) => store.site.groundHeight(x, z))
    : null;
  const hideCredit = showCredit(index.attribution);
  const offQuality = ctx.onQuality((q) => {
    tiles.setKnobs(ringKnobs(q));
    props.setReach(propReach(q));
  });
  props.setReach(propReach(env.quality));
  let life: WorldLife | null = null;
  let wide: WideLand | null = null;
  let lifeless = false; // 받지 못했다
  ctx.world = {
    pending: () =>
      tiles.pending() + landmarks.pending() + (life ? life.pending() : lifeless ? 0 : 1),
  };
  store.setFarLand(() => wide?.ready() ?? false);
  let disposed = false;
  let asked = false;
  let widened = false;
  // 거리의 사람과 로봇은 첫 프레임 뒤에 받는다
  const wake = (): void => {
    asked = true;
    import('./life')
      .then(({ createWorldLife }) => {
        if (!disposed) life = createWorldLife(ctx, { tiles: index.tiles, store, plan });
      })
      .catch((err: unknown) => {
        lifeless = true;
        console.warn('world: street life skipped', err);
      });
  };
  // 먼 땅은 전원이 켜진 뒤에 받는다
  const widen = (): void => {
    widened = true;
    const file =
      index.wide && base && env.quality !== 'ci' && `${base}${WIDE_FILE}?${index.wide.hash}`;
    if (!file) return;
    import('./wide')
      .then(({ createWideLand }) => {
        if (disposed) return;
        wide = createWideLand(ctx, file);
        wide.setDrawn(tiles.drawn());
      })
      .catch((err: unknown) => console.warn('world: wide land skipped', err));
  };
  let propsAsked = false;
  const askProps = (): void => {
    if (propsAsked || env.powerOn < 1 || env.quality === 'low' || env.quality === 'ci') return;
    propsAsked = true;
    fetch(`${import.meta.env.BASE_URL}assets/models/walls.bin`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`walls.bin answered ${res.status}`);
        const file = new Uint8Array(await res.arrayBuffer());
        if (!disposed && !props.load(file)) throw new Error('walls.bin could not be read');
      })
      .catch((err: unknown) => console.warn('world: wall props drawn as boxes', err));
  };
  const previous = { near: camera.near, far: camera.far };

  const view: TileView = { x: 0, z: 0, above: 0 };
  let stale = false; // 그림자 지도에 아직 없는 타일이 있다
  let shadowAt = -Infinity;
  const step = (): void => {
    const p = camera.position;
    view.x = p.x;
    view.z = p.z;
    view.above = Math.max(0, p.y - roofs);
    const changed = tiles.update(view);
    if (changed) wide?.setDrawn(tiles.drawn());
    if (landmarks.update() || changed) stale = true;
    const now = performance.now();
    if (stale && (now - shadowAt > SHADOW_GAP || tiles.pending() === 0)) {
      ctx.requestShadowUpdate();
      stale = false;
      shadowAt = now;
    }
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
      ground.update(env, dt, elapsed);
      water.update(env, camera.position, elapsed);
      facade.update(env, dt, elapsed);
      spill.update(camera.position, env);
      props.update(camera.position, env);
      if (!asked) wake();
      if (!widened && env.powerOn >= 1) widen();
      askProps();
      life?.update(elapsed);
      wide?.update(env);
      future.update(dt, elapsed);
      signs?.update(elapsed);
      holos?.update(elapsed);
    },
    dispose() {
      disposed = true;
      life?.dispose();
      wide?.dispose();
      offQuality();
      hideCredit();
      tiles.dispose();
      signs?.dispose();
      landmarks.dispose();
      props.dispose();
      future.dispose();
      holos?.dispose();
      light.dispose();
      pool.dispose();
      ground.dispose();
      water.dispose();
      facade.dispose();
      spill.dispose();
      scene.remove(tiles.group);
      delete ctx.world;
      camera.near = previous.near;
      camera.far = previous.far;
      camera.updateProjectionMatrix();
    },
  };
}
