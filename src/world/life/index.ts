import * as THREE from 'three';
import type { Ctx } from '../../core/types';
import { createNeonUniforms } from '../../neon/glsl';
import { later } from '../../neon/lanes';
import { buildPedestrians, type Pedestrians } from '../../neon/pedestrians';
import type { CrossingWindow } from '../../neon/signals';
import { mergePeople, packPeople, type Life } from '../../neon/streetLifeData';
import { type WorldIndexTile, type WorldTile } from '../format';
import { boxDistance, tileKey } from '../rings';
import type { WorldStore } from '../store';
import { planTile } from './plan';

const REACH = 720; // m, 사람이 보이는 끝보다 조금 멀리
const DROP = 160; // m, 이만큼 더 멀어지면 버린다
const SLICE = 3; // ms, 한 번에 계획하는 시간
const SIGNAL = 48; // s, 횡단보도의 주기
const GREEN = 26; // s

export interface WorldLife {
  update(elapsed: number): void;
  settled(): boolean; // 카메라 둘레의 배치가 다 놓였는가
  dispose(): void;
}

const crossingWindow = (_road: number, s: number): CrossingWindow => ({
  period: SIGNAL,
  open: [s, s + GREEN],
});

// 카메라 둘레 타일의 사람과 로봇. 옛 도시와 같은 메시와 셰이더로 그린다
export function createWorldLife(
  ctx: Ctx,
  opts: { tiles: readonly WorldIndexTile[]; store: WorldStore },
): WorldLife {
  const { env, scene, camera, renderer } = ctx;
  const { tiles, store } = opts;
  const shared = createNeonUniforms();
  const listed = new Set(tiles.map((t) => tileKey(t.tx, t.tz)));
  const lives = new Map<string, Life>();
  const plain = env.quality === 'low' || env.quality === 'ci';
  const size = new THREE.Vector2();
  let folk: Pedestrians | null = null;
  let known = store.solids();
  let busy = false;
  let dirty = false;
  let done = false;
  let disposed = false;

  const near = (reach: number): WorldIndexTile[] =>
    tiles.filter((t) => boxDistance(t, camera.position.x, camera.position.z, 0) < reach);

  // 이웃 여덟이 모두 온 뒤에 세워야 도착 순서와 상관없이 같은 배치가 된다
  const ringOf = (t: WorldIndexTile): WorldTile[] | null => {
    const out: WorldTile[] = [];
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        const key = tileKey(t.tx + dx, t.tz + dz);
        if ((dx === 0 && dz === 0) || !listed.has(key)) continue;
        const tile = store.tile(key);
        if (!tile) return null;
        out.push(tile);
      }
    return out;
  };

  const plan = async (key: string, tile: WorldTile, around: WorldTile[]): Promise<void> => {
    const solids = known;
    const { walkers, kinds, street, big, sky } = await later(planTile(tile, around, solids), SLICE);
    if (disposed || solids !== known) return; // 그사이 타워가 섰으면 다시 세운다
    const kindOf = new Map(walkers.map((w, i) => [w, kinds[i] ?? 'midtown'] as const));
    lives.set(key, {
      people: packPeople(walkers, (w) => kindOf.get(w) ?? 'midtown'),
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
    if (busy) return;
    const p = camera.position;
    for (const key of lives.keys()) {
      const [tx = 0, tz = 0] = key.split('_').map(Number);
      if (boxDistance({ tx, tz }, p.x, p.z, 0) > REACH + DROP) {
        lives.delete(key);
        dirty = true;
      }
    }
    const wanted = near(REACH)
      .filter((t) => !lives.has(tileKey(t.tx, t.tz)))
      .sort((a, b) => boxDistance(a, p.x, p.z, 0) - boxDistance(b, p.x, p.z, 0));
    for (const t of wanted) {
      const key = tileKey(t.tx, t.tz);
      const tile = store.tile(key);
      const around = tile && ringOf(t);
      if (!tile || !around) continue;
      busy = true;
      void plan(key, tile, around)
        .catch((err: unknown) => {
          console.warn(`world: life of ${key} skipped`, err);
          lives.set(key, {
            people: packPeople([]),
            robots: { street: [], yard: [], big: [], sky: [] },
          });
        })
        .finally(() => (busy = false));
      return;
    }
    done = wanted.length === 0;
    if (dirty) show();
  };

  return {
    settled: () => done && !dirty,
    update(elapsed) {
      step();
      shared.uTime.value = elapsed;
      shared.uGain.value = env.neonGain;
      shared.uPower.value = env.powerOn;
      shared.uWet.value = env.wetness;
      shared.uNight.value = env.nightFactor;
      if (env.skyFill) shared.uSkyFill.value.copy(env.skyFill);
      shared.uViewH.value = renderer.getDrawingBufferSize(size).y;
      const { x, z } = camera.position;
      folk?.update(camera, env, store.site.groundHeight(x, z));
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
