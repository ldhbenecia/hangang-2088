import * as THREE from 'three';
import { SIDES, apronGeometry, createApronMaterial } from './apron';
import { buildingsGeometry, type WorldFacade } from './buildings/material';
import type { TileBuildingsMesh } from './buildings/types';
import { TILE_SIZE, type WorldIndexTile, type WorldTile } from './format';
import type { GroundMaterial } from './ground/material';
import type { RiverWater } from './ground/water';
import type { LandmarkLayer } from './landmarks';
import type { TilePool } from './pool';
import { rolesOf, type Plan, type TileRoles } from './future/plan';
import {
  QUARTERS,
  boxDistance,
  partOf,
  selectTiles,
  slotId,
  tileKey,
  type Level,
  type RingKnobs,
  type Slot,
  type Want,
} from './rings';
import type { WorldStore } from './store';
import type { SignWall } from './buildings/types';
import type { TileResult } from './work';

interface Shown {
  group: THREE.Group;
  ground: THREE.Mesh | null;
  water: THREE.Mesh | null;
  apron: THREE.Mesh | null; // 지도 끝에서 바깥으로 사라지는 땅
  units: Map<Slot, { mesh: THREE.Mesh | null; level: Level }>; // 건물이 없는 조각은 mesh가 null
  bytes: number;
  coarse: number; // 멀리서 그리는 땅의 index 수
  waterCoarse: number;
}

export interface TileView {
  x: number;
  z: number;
  above: number;
}

// 타일 자료와 조각은 어느 쪽이 먼저 올지 모른다. 레벨만 바뀐 조각도 add로 다시 온다
export interface TileSignHooks {
  tile(key: string, tile: WorldTile): void;
  add(key: string, slot: Slot, parent: THREE.Group, buildings: TileBuildingsMesh): void;
  remove(key: string, slot?: Slot): void; // slot이 없으면 타일 전체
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
  landmarks: LandmarkLayer;
  plan: Plan | null;
  pool: TilePool;
  ground: GroundMaterial;
  water: RiverWater;
  facade: WorldFacade;
  knobs: RingKnobs;
  onProps?(id: string, x: number, z: number, props: Float32Array | null): void; // 내려간 조각은 null
  signs: TileSignHooks | null;
  onWalls?(id: string, x: number, z: number, walls: readonly SignWall[]): void; // 조각의 id. 내려간 조각은 빈 목록
}): TileLayer {
  const { tiles, store, landmarks, plan, pool, ground, water, facade, signs } = opts;
  let knobs = opts.knobs;
  const apronMaterial = createApronMaterial();
  const group = new THREE.Group();
  group.name = 'world.tiles';
  group.matrixAutoUpdate = false;
  const byKey = new Map(tiles.map((t) => [tileKey(t.tx, t.tz), t]));
  const shown = new Map<string, Shown>();
  const running = new Map<string, Want>(); // 조각의 id로
  const grounding = new Set<string>(); // 땅을 만들러 간 타일
  const roles = new Map<string, TileRoles | null>();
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
  // 보도와 골목, 작은 면과 못은 조각으로 나눈 가까운 타일에서만 그린다
  const trimGround = (key: string, s: Shown): void => {
    const close = wanted.has(slotId(key, 0));
    s.ground?.geometry.setDrawRange(0, close ? Infinity : s.coarse);
    s.water?.geometry.setDrawRange(0, close ? Infinity : s.waterCoarse);
    if (s.water) s.water.visible = close || s.waterCoarse > 0;
  };
  const rolesAt = (t: WorldIndexTile): TileRoles | null => {
    const key = tileKey(t.tx, t.tz);
    let r = roles.get(key);
    if (r === undefined) {
      r = plan && rolesOf(plan, t.tx, t.tz);
      roles.set(key, r);
    }
    return r;
  };
  const dropUnit = (key: string, s: Shown, slot: Slot): void => {
    const unit = s.units.get(slot);
    if (!unit) return;
    const n = drop(unit.mesh);
    s.bytes -= n;
    bytes -= n;
    s.units.delete(slot);
    opts.onWalls?.(slotId(key, slot), 0, 0, []);
    opts.onProps?.(slotId(key, slot), 0, 0, null);
  };
  // 통째와 조각이 겹쳐 보이지 않게, 바라는 쪽이 다 온 다음에 다른 쪽을 내린다
  const settle = (key: string, s: Shown): void => {
    const quarters = QUARTERS.every((q) => s.units.has(q));
    if (wanted.has(slotId(key, 'whole'))) {
      if (s.units.has('whole')) {
        for (const q of QUARTERS) {
          dropUnit(key, s, q);
          signs?.remove(key, q);
        }
      }
    } else if (quarters) dropUnit(key, s, 'whole');
    const whole = s.units.has('whole');
    for (const [slot, { mesh: m }] of s.units) if (m) m.visible = slot === 'whole' || !whole;
  };
  const busy = (key: string): boolean => [...running.values()].some((w) => w.key === key);
  const remove = (key: string): void => {
    const s = shown.get(key);
    if (!s) return;
    signs?.remove(key);
    drop(s.ground);
    drop(s.apron);
    drop(s.water);
    for (const slot of [...s.units.keys()]) dropUnit(key, s, slot);
    bytes -= s.bytes;
    group.remove(s.group);
    shown.delete(key);
    store.remove(key);
    landmarks.remove(key);
  };

  const attach = (w: Want, r: TileResult): void => {
    const t = byKey.get(w.key);
    if (!t) return;
    let s = shown.get(w.key);
    if (!s) {
      const g = new THREE.Group();
      g.name = `world.tile.${w.key}`;
      g.position.set(t.tx * TILE_SIZE, 0, t.tz * TILE_SIZE);
      g.matrixAutoUpdate = false;
      g.updateMatrix();
      s = {
        group: g,
        ground: null,
        water: null,
        units: new Map(),
        apron: null,
        bytes: 0,
        coarse: 0,
        waterCoarse: 0,
      };
      shown.set(w.key, s);
      group.add(g);
    }
    let delta = 0;
    if (r.tile) {
      store.add(r.tile, rolesAt(t));
      signs?.tile(w.key, r.tile);
      landmarks.add(r.tile);
      const open = SIDES.map(([dx, dz]) => !byKey.has(tileKey(t.tx + dx, t.tz + dz)));
      const geometry = apronGeometry(r.tile.ground, open);
      delta -= drop(s.apron);
      s.apron = geometry && new THREE.Mesh(geometry, apronMaterial);
      if (s.apron) {
        s.apron.name = 'world.apron';
        s.apron.matrixAutoUpdate = false;
        delta += geometryBytes(s.apron.geometry);
        s.group.add(s.apron);
      }
    }
    if (r.ground) {
      delta -= drop(s.ground);
      s.ground = mesh(ground.geometry(r.ground), ground.material, r.ground.bounds, 'world.ground');
      delta += geometryBytes(s.ground.geometry);
      s.group.add(s.ground);
      drop(s.water); // 정점은 땅과 함께 써서 크기를 따로 세지 않는다
      s.water = null;
      if (r.ground.water.length > 0) {
        const wet = new THREE.BufferGeometry();
        for (const [name, a] of Object.entries(s.ground.geometry.attributes))
          wet.setAttribute(name, a);
        wet.setIndex(new THREE.BufferAttribute(r.ground.water, 1));
        s.water = mesh(wet, water.material, r.ground.waterBounds, 'world.water');
        s.group.add(s.water);
      }
      s.coarse = r.ground.coarse;
      s.waterCoarse = r.ground.waterCoarse;
      trimGround(w.key, s);
    }
    // 오는 사이에 통째와 조각이 바뀌었으면 건물은 버린다
    if (wanted.has(w.id)) {
      dropUnit(w.key, s, w.slot);
      let m: THREE.Mesh | null = null;
      if (r.buildings) {
        m = mesh(
          buildingsGeometry(r.buildings),
          w.level === 'near' ? facade.near : facade.mid,
          r.buildings.bounds,
          'world.buildings',
        );
        m.castShadow = true;
        delta += geometryBytes(m.geometry);
        s.group.add(m);
        signs?.add(w.key, w.slot, s.group, r.buildings);
      }
      s.units.set(w.slot, { mesh: m, level: w.level });
      opts.onProps?.(w.id, t.tx * TILE_SIZE, t.tz * TILE_SIZE, r.buildings?.props ?? null);
      opts.onWalls?.(w.id, t.tx * TILE_SIZE, t.tz * TILE_SIZE, r.buildings?.signWalls ?? []);
    }
    s.bytes += delta;
    bytes += delta;
    settle(w.key, s);
    s.group.updateMatrixWorld(true);
  };

  const gaveUp = (w: Want): boolean => (failures.get(w.id)?.count ?? 0) > RETRY_FRAMES.length;
  const finished = (w: Want): boolean => {
    const s = shown.get(w.key);
    return (s?.ground != null && s.units.get(w.slot)?.level === w.level) || gaveUp(w);
  };

  const start = (w: Want): void => {
    const t = byKey.get(w.key);
    if (!t) return;
    const withGround = !shown.get(w.key)?.ground && !grounding.has(w.key);
    running.set(w.id, w);
    if (withGround) grounding.add(w.key);
    pool
      .run({
        tx: t.tx,
        tz: t.tz,
        level: w.level,
        part: partOf(w.slot),
        roles: rolesAt(t),
        ground: withGround,
      })
      .then((result) => {
        failures.delete(w.id);
        if (!disposed) ready.push({ want: w, result });
      })
      .catch((err: unknown) => {
        running.delete(w.id);
        if (withGround) grounding.delete(w.key);
        if (disposed) return;
        const count = (failures.get(w.id)?.count ?? 0) + 1;
        failures.set(w.id, { count, again: frame + (RETRY_FRAMES[count - 1] ?? Infinity) });
        console.warn(`world: tile ${w.id} failed (${count})`, err);
      });
  };
  const tileCounts = (): { done: number; total: number } => {
    const open = new Set(wants.filter((w) => !finished(w)).map((w) => w.key));
    const total = new Set(wants.map((w) => w.key)).size;
    return { done: total - open.size, total };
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
        for (const [key, s] of shown) {
          for (const [slot, u] of s.units) held.set(slotId(key, slot), u.level);
        }
        if (bytes < MEMORY_LIMIT * 0.8) reach = Infinity;
        wants = selectTiles(tiles, held, view, knobs).filter((w) => w.dist < reach);
        wanted = new Map(wants.map((w) => [w.id, w]));
        const keep = new Set(wants.map((w) => w.key));
        for (const [key, s] of [...shown]) {
          if (keep.has(key)) {
            settle(key, s);
            trimGround(key, s);
          } else if (!busy(key)) {
            remove(key);
            changed = true;
          }
        }
      }
      // 한 프레임에 하나만 올린다: 큰 버퍼 여럿을 한꺼번에 올리면 프레임이 튄다
      const next = ready.shift();
      if (next) {
        running.delete(next.want.id);
        if (next.result.ground) grounding.delete(next.want.key);
        if (wants.some((w) => w.key === next.want.key)) {
          attach(next.want, next.result);
          changed = true;
        }
      }
      if (bytes > MEMORY_LIMIT) {
        const far = wants.filter((w) => shown.has(w.key) && !busy(w.key)).at(-1);
        if (far) {
          remove(far.key);
          reach = far.dist;
          wants = wants.filter((w) => w.dist < reach && w.key !== far.key);
          wanted = new Map(wants.map((w) => [w.id, w]));
          changed = true;
        }
      }
      let free = pool.free;
      for (const w of wants) {
        if (free <= 0) break;
        if (finished(w) || running.has(w.id)) continue;
        if ((failures.get(w.id)?.again ?? 0) > frame) continue;
        start(w);
        free--;
      }
      const { done, total } = tileCounts();
      store.setProgress(done, total);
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
    counts: tileCounts,
    dispose() {
      disposed = true;
      for (const key of [...shown.keys()]) remove(key);
      ready.length = 0;
      apronMaterial.dispose();
    },
  };
}
