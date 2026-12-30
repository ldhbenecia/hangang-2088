import * as THREE from 'three';
import { buildingsGeometry, type WorldFacade } from './buildings/material';
import { TILE_SIZE, type WorldIndexTile } from './format';
import type { GroundMaterial } from './ground/material';
import type { TilePool } from './pool';
import { boxDistance, selectTiles, tileKey, type Level, type RingKnobs, type Want } from './rings';
import type { WorldStore } from './store';
import type { TileResult } from './work';

interface Shown {
  group: THREE.Group;
  ground: THREE.Mesh | null;
  buildings: THREE.Mesh | null;
  level: Level | null; // 지금 그리는 건물의 레벨
  bytes: number;
  coarse: number; // 멀리서 그리는 땅의 index 수
}

export interface TileView {
  x: number;
  z: number;
  above: number;
}

export interface TileLayer {
  readonly group: THREE.Group;
  setKnobs(knobs: RingKnobs): void;
  update(view: TileView): boolean; // 그린 것이 바뀌었으면 true
  pending(): number;
  settled(radius: number): boolean; // radius m 안의 타일이 모두 왔거나 포기했는가
  counts(): { done: number; total: number };
  dispose(): void;
}

const MOVE = 24; // m, 이만큼 움직이면 고리를 다시 고른다
const MEMORY_LIMIT = 420 * 1024 * 1024; // 바이트, 지오메트리 합
const RETRY_FRAMES = [120, 600]; // 실패한 타일을 다시 부르기까지의 프레임 수

const geometryBytes = (g: THREE.BufferGeometry): number =>
  Object.values(g.attributes).reduce((n, a) => n + a.array.byteLength, 0) +
  (g.index?.array.byteLength ?? 0);

export function createTileLayer(opts: {
  tiles: readonly WorldIndexTile[];
  store: WorldStore;
  pool: TilePool;
  ground: GroundMaterial;
  facade: WorldFacade;
  knobs: RingKnobs;
}): TileLayer {
  const { tiles, store, pool, ground, facade } = opts;
  let knobs = opts.knobs;
  const group = new THREE.Group();
  group.name = 'world.tiles';
  group.matrixAutoUpdate = false;
  const byKey = new Map(tiles.map((t) => [tileKey(t.tx, t.tz), t]));
  const shown = new Map<string, Shown>();
  const running = new Map<string, Level>();
  const failures = new Map<string, { count: number; again: number }>();
  const ready: { want: Want; result: TileResult }[] = [];
  let wants: Want[] = [];
  let wanted = new Map<string, Want>();
  let picked: TileView = { x: NaN, z: NaN, above: 0 };
  let frame = 0;
  let bytes = 0;
  let reach = Infinity; // m, 메모리 상한에 걸린 뒤로 이보다 먼 타일은 부르지 않는다
  let disposed = false;

  const mesh = (
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    bounds: { min: [number, number, number]; max: [number, number, number] },
    name: string,
  ): THREE.Mesh => {
    geometry.boundingBox = new THREE.Box3(
      new THREE.Vector3(...bounds.min),
      new THREE.Vector3(...bounds.max),
    );
    geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new THREE.Sphere());
    const m = new THREE.Mesh(geometry, material);
    m.name = name;
    m.receiveShadow = true;
    m.matrixAutoUpdate = false;
    return m;
  };
  const drop = (m: THREE.Mesh | null): number => {
    if (!m) return 0;
    const n = geometryBytes(m.geometry);
    m.removeFromParent();
    m.geometry.dispose();
    return n;
  };
  const trimGround = (s: Shown, dist: number): void => {
    s.ground?.geometry.setDrawRange(0, dist <= knobs.ground ? Infinity : s.coarse);
  };
  const remove = (key: string): void => {
    const s = shown.get(key);
    if (!s) return;
    drop(s.ground);
    drop(s.buildings);
    bytes -= s.bytes;
    group.remove(s.group);
    shown.delete(key);
    store.remove(key);
  };

  const attach = (key: string, level: Level, r: TileResult): void => {
    const t = byKey.get(key);
    if (!t) return;
    let s = shown.get(key);
    if (!s) {
      const g = new THREE.Group();
      g.name = `world.tile.${key}`;
      g.position.set(t.tx * TILE_SIZE, 0, t.tz * TILE_SIZE);
      g.matrixAutoUpdate = false;
      g.updateMatrix();
      s = { group: g, ground: null, buildings: null, level: null, bytes: 0, coarse: 0 };
      shown.set(key, s);
      group.add(g);
    }
    let delta = 0;
    if (r.tile) store.add(r.tile);
    if (r.ground) {
      delta -= drop(s.ground);
      s.ground = mesh(ground.geometry(r.ground), ground.material, r.ground.bounds, 'world.ground');
      delta += geometryBytes(s.ground.geometry);
      s.group.add(s.ground);
      s.coarse = r.ground.coarse;
      trimGround(s, wanted.get(key)?.dist ?? 0);
    }
    delta -= drop(s.buildings);
    s.buildings = null;
    if (r.buildings) {
      s.buildings = mesh(
        buildingsGeometry(r.buildings),
        facade[level],
        r.buildings.bounds,
        'world.buildings',
      );
      s.buildings.castShadow = true;
      delta += geometryBytes(s.buildings.geometry);
      s.group.add(s.buildings);
    }
    s.level = level;
    s.bytes += delta;
    bytes += delta;
    s.group.updateMatrixWorld(true);
  };

  const finished = (w: Want): boolean =>
    shown.get(w.key)?.level === w.level || (failures.get(w.key)?.count ?? 0) > RETRY_FRAMES.length;

  const start = (w: Want): void => {
    const t = byKey.get(w.key);
    if (!t) return;
    running.set(w.key, w.level);
    pool
      .run({ tx: t.tx, tz: t.tz, level: w.level, ground: !shown.has(w.key) })
      .then((result) => {
        failures.delete(w.key);
        if (!disposed) ready.push({ want: w, result });
      })
      .catch((err: unknown) => {
        running.delete(w.key);
        if (disposed) return;
        const count = (failures.get(w.key)?.count ?? 0) + 1;
        failures.set(w.key, { count, again: frame + (RETRY_FRAMES[count - 1] ?? Infinity) });
        console.warn(`world: tile ${w.key} failed (${count})`, err);
      });
  };

  return {
    group,
    setKnobs(next) {
      knobs = next;
      picked = { x: NaN, z: NaN, above: 0 };
    },
    update(view) {
      frame++;
      let changed = false;
      const moved = Math.hypot(view.x - picked.x, view.z - picked.z, view.above - picked.above);
      if (!(moved < MOVE)) {
        picked = { ...view };
        const held = new Map<string, Level>();
        for (const [key, s] of shown) if (s.level) held.set(key, s.level);
        if (bytes < MEMORY_LIMIT * 0.8) reach = Infinity;
        wants = selectTiles(tiles, held, view, knobs).filter((w) => w.dist < reach);
        wanted = new Map(wants.map((w) => [w.key, w]));
        for (const [key, s] of shown) trimGround(s, wanted.get(key)?.dist ?? Infinity);
        for (const key of [...shown.keys()]) {
          if (wanted.has(key) || running.has(key)) continue;
          remove(key);
          changed = true;
        }
      }
      // 한 프레임에 하나만 올린다: 큰 버퍼 여럿을 한꺼번에 올리면 프레임이 튄다
      const next = ready.shift();
      if (next) {
        running.delete(next.want.key);
        if (wanted.has(next.want.key)) {
          attach(next.want.key, next.want.level, next.result);
          changed = true;
        }
      }
      if (bytes > MEMORY_LIMIT) {
        const far = wants.filter((w) => shown.has(w.key) && !running.has(w.key)).at(-1);
        if (far) {
          remove(far.key);
          reach = far.dist;
          wants = wants.filter((w) => w.dist < reach);
          wanted = new Map(wants.map((w) => [w.key, w]));
          changed = true;
        }
      }
      let free = pool.free;
      for (const w of wants) {
        if (free <= 0) break;
        if (finished(w) || running.has(w.key)) continue;
        if ((failures.get(w.key)?.again ?? 0) > frame) continue;
        start(w);
        free--;
      }
      const done = wants.reduce((n, w) => n + (shown.has(w.key) ? 1 : 0), 0);
      store.setProgress(done, wants.length);
      return changed;
    },
    pending: () => wants.reduce((n, w) => n + (finished(w) ? 0 : 1), 0),
    settled(radius) {
      return wants.every(
        (w) =>
          finished(w) ||
          boxDistance(byKey.get(w.key) ?? { tx: 0, tz: 0 }, picked.x, picked.z, 0) > radius,
      );
    },
    counts: () => ({
      done: wants.reduce((n, w) => n + (finished(w) ? 1 : 0), 0),
      total: wants.length,
    }),
    dispose() {
      disposed = true;
      for (const key of [...shown.keys()]) remove(key);
      ready.length = 0;
    },
  };
}
