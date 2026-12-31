import * as THREE from 'three';
import type { Ctx } from '../../core/types';
import { createNeonUniforms } from '../../neon/glsl';
import { later } from '../../neon/lanes';
import { buildPedestrians, type Pedestrians } from '../../neon/pedestrians';
import type { CrossingWindow } from '../../neon/signals';
import { mergePeople, packPeople, packPeopleSteps, type Life } from '../../neon/streetLifeData';
import { TILE_SIZE, type WorldIndexTile, type WorldTile } from '../format';
import { Role, rolesOf, type Plan, type TileRoles } from '../future/plan';
import { boxDistance, tileKey } from '../rings';
import type { WorldStore } from '../store';
import { feetOf } from '../future/feet';
import { planTile } from './plan';

const REACH = 720; // m, 사람이 보이는 끝보다 조금 멀리
const DROP = 160; // m, 이만큼 더 멀어지면 버린다
const CEILING = 900; // m, 이보다 높으면 사람도 로봇도 그리지 않아 계획하지 않는다
const SLICE = 3; // ms, 한 번에 계획하는 시간
const SIGNAL = 48; // s, 횡단보도의 주기
const GREEN = 26; // s

export interface WorldLife {
  update(elapsed: number): void;
  pending(): number; // 카메라 둘레에서 아직 놓지 않은 것. 이웃을 기다리는 타일은 타일 쪽이 센다
  dispose(): void;
}

const crossingWindow = (_road: number, s: number): CrossingWindow => ({
  period: SIGNAL,
  open: [s, s + GREEN],
});

// 카메라 둘레 타일의 사람과 로봇. 옛 도시와 같은 메시와 셰이더로 그린다
export function createWorldLife(
  ctx: Ctx,
  opts: { tiles: readonly WorldIndexTile[]; store: WorldStore; plan: Plan | null },
): WorldLife {
  const { env, scene, camera, renderer } = ctx;
  const { tiles, store } = opts;
  const shared = createNeonUniforms();
  const cells = tiles.map(({ tx, tz }) => ({ tx, tz, key: tileKey(tx, tz) }));
  type Cell = (typeof cells)[number];
  const listed = new Map(cells.map((c) => [c.key, c] as const));
  // 이웃 여덟이 모두 온 뒤에 세워야 도착 순서와 상관없이 같은 배치가 된다
  const rings = new Map(
    cells.map((c) => [
      c.key,
      [-1, 0, 1]
        .flatMap((dz) => [-1, 0, 1].map((dx) => tileKey(c.tx + dx, c.tz + dz)))
        .filter((k) => k !== c.key && listed.has(k)),
    ]),
  );
  const roles = new Map<string, TileRoles | null>();
  const gone = (t: WorldTile, building: number): boolean => {
    const key = tileKey(t.tx, t.tz);
    let r = roles.get(key);
    if (r === undefined) roles.set(key, (r = opts.plan && rolesOf(opts.plan, t.tx, t.tz)));
    return r?.roles[building] === Role.gone;
  };
  const feet = opts.plan ? feetOf(opts.plan) : [];
  const lives = new Map<string, Life>();
  const plain = env.quality === 'low' || env.quality === 'ci';
  const size = new THREE.Vector2();
  let folk: Pedestrians | null = null;
  let known = store.solids();
  let busy = false;
  let dirty = false;
  let high = false;
  let disposed = false;

  const ready = (c: Cell): boolean => {
    if (!store.has(c.key)) return false;
    for (const k of rings.get(c.key) ?? []) if (!store.has(k)) return false;
    return true;
  };

  // 지금 세울 수 있는 가장 가까운 타일
  const next = (): Cell | null => {
    const { x, z } = camera.position;
    let best: Cell | null = null;
    let least = REACH;
    for (const c of cells) {
      const d = boxDistance(c, x, z, 0);
      if (d >= least || lives.has(c.key) || !ready(c)) continue;
      best = c;
      least = d;
    }
    return best;
  };

  const plan = async (key: string, tile: WorldTile, around: WorldTile[]): Promise<void> => {
    const solids = known;
    const [ox, oz] = [tile.tx * TILE_SIZE, tile.tz * TILE_SIZE];
    const own = feet.filter(([x = 0, z = 0]) => {
      const [u, v] = [x - ox, z - oz];
      return Math.min(u, v) > -12 && Math.max(u, v) < TILE_SIZE + 12;
    });
    const { walkers, kinds, street, big, sky } = await later(
      planTile(tile, around, solids, gone, own),
      SLICE,
    );
    const kindOf = new Map(walkers.map((w, i) => [w, kinds[i] ?? 'midtown'] as const));
    const people = await later(
      packPeopleSteps(walkers, (w) => kindOf.get(w) ?? 'midtown'),
      SLICE,
    );
    if (disposed || solids !== known) return; // 그사이 타워가 섰으면 다시 세운다
    lives.set(key, {
      people,
      robots: { street, big, sky, yard: [] },
    });
    dirty = true;
  };

  const merged = (): Life => {
    const all = [...lives.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, l]) => l);
    return {
      people: mergePeople(all.map((l) => l.people)),
      robots: {
        street: all.flatMap((l) => l.robots.street),
        yard: [],
        big: all.flatMap((l) => l.robots.big),
        sky: all.flatMap((l) => l.robots.sky),
      },
    };
  };

  const show = (): void => {
    dirty = false;
    if (folk) return folk.load(merged());
    folk = buildPedestrians(shared, Promise.resolve(merged()), crossingWindow, plain, false);
    scene.add(folk.mesh);
  };

  const step = (): void => {
    if (store.solids() !== known) {
      known = store.solids();
      lives.clear();
    }
    if (busy || high) return;
    const { x, z } = camera.position;
    for (const key of lives.keys()) {
      const c = listed.get(key);
      if (c && boxDistance(c, x, z, 0) <= REACH + DROP) continue;
      lives.delete(key);
      dirty = true;
    }
    const c = next();
    if (!c) {
      if (dirty) show();
      return;
    }
    const tile = store.tile(c.key);
    const around = (rings.get(c.key) ?? []).flatMap((k) => store.tile(k) ?? []);
    if (!tile) return;
    busy = true;
    void plan(c.key, tile, around)
      .catch((err: unknown) => {
        console.warn(`world: life of ${c.key} skipped`, err);
        lives.set(c.key, {
          people: packPeople([]),
          robots: { street: [], yard: [], big: [], sky: [] },
        });
      })
      .finally(() => (busy = false));
  };

  return {
    pending: () =>
      high ? 0 : Number(busy) + Number(dirty || next() !== null) + Number(folk?.ready() === false),
    update(elapsed) {
      const { x, y, z } = camera.position;
      const floor = store.site.groundHeight(x, z);
      high = y - floor > CEILING;
      step();
      shared.uTime.value = elapsed;
      shared.uGain.value = env.neonGain;
      shared.uPower.value = env.powerOn;
      shared.uWet.value = env.wetness;
      shared.uNight.value = env.nightFactor;
      if (env.skyFill) shared.uSkyFill.value.copy(env.skyFill);
      shared.uViewH.value = renderer.getDrawingBufferSize(size).y;
      folk?.update(camera, env, floor);
    },
    dispose() {
      disposed = true;
      if (folk) {
        scene.remove(folk.mesh);
        folk.dispose();
      }
      lives.clear();
    },
  };
}
