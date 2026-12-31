import * as THREE from 'three';
import { SCREEN_MIN_GAIN } from '../../core/palette';
import { reducedMotion } from '../../core/reducedMotion';
import type { Ctx } from '../../core/types';
import { loadSignFonts, WORLD_FONT_ROLES } from '../../neon/fonts';
import { createNeonUniforms, type NeonUniforms } from '../../neon/glsl';
import { buildFlatSigns, flatSignMesh } from '../../neon/signs';
import { buildWallAtlas } from '../../neon/signWallArt';
import { wallCatalog } from '../../neon/signWallCatalog';
import { boxMesh, glowMesh, signMetal } from '../../neon/signWalls';
import type { SignWall, TilePart } from '../buildings/types';
import { TILE_SIZE } from '../format';
import { QUARTERS, boxDistance, partOf, slotId } from '../rings';
import type { TileSignHooks } from '../tiles';
import { bakeNames } from './nameAtlas';
import { shopsOf, type Shop } from './names';
import type { NameChunk, Sphere, TileSigns } from './plan';
import type { SignReply, SignRequest } from './signs.worker';

const REACH = 700; // m, 간판 셰이더의 먼 페이드가 끝나는 거리
const KEEP = 1000; // m, 이보다 멀어지면 버린다
const NEAR = 180; // m, 상자와 벽에 비친 빛
const NAMES = 110; // m, 상호 글자를 굽는 거리
const FULL = 160; // m, 여기까지는 모든 간판
const HIGH = { up: 200, down: 170 }; // m, 땅 위. 이보다 높으면 읽을 수 없는 작은 간판을 그리지 않는다
const BIG = 14; // m², 높은 곳에서도 남기는 옥상 광고와 큰 화면
const SLOTS = ['whole', ...QUARTERS] as const;
const FONT_WAIT = 8000; // ms

// 멀수록 작은 간판부터 뺀다(목록은 넓은 것부터다)
export const shareAt = (d: number): number =>
  d <= FULL ? 1 : Math.max(0.15, 1 - ((d - FULL) / (REACH - FULL)) * 1.3);

// 넓은 것부터 늘어놓은 iSize(w, h, …)에서 BIG을 넘는 것의 수
export function bigCount(iSize: Float32Array): number {
  let n = 0;
  while (n * 4 < iSize.length && (iSize[n * 4] ?? 0) * (iSize[n * 4 + 1] ?? 0) >= BIG) n++;
  return n;
}

interface Chunk {
  at: THREE.Vector3;
  r: number;
  flat: THREE.Mesh;
  glow: THREE.Mesh;
  boxes: THREE.InstancedMesh;
  total: number;
  big: number; // 넓은 것부터라 앞의 이만큼이 BIG을 넘는다
  boxTotal: number;
}

interface Names {
  at: THREE.Vector3;
  plan: NameChunk;
  mesh: THREE.Mesh | null;
  texture: THREE.Texture | null;
}

// 타일의 조각 하나(rings.ts의 Slot)
interface Tile {
  id: string;
  key: string;
  tx: number;
  tz: number;
  part: TilePart | undefined;
  parent: THREE.Group;
  walls: readonly SignWall[];
  ids: number[];
  state: 'idle' | 'asked' | 'shown';
  group: THREE.Group | null;
  chunks: Chunk[];
  names: Names[];
}

export interface WorldSigns extends TileSignHooks {
  readonly shared: NeonUniforms;
  update(elapsed: number): void;
  dispose(): void;
}

export function createWorldSigns(ctx: Ctx, groundAt: (x: number, z: number) => number): WorldSigns {
  const { env, camera, renderer } = ctx;
  const shared = createNeonUniforms();
  const still = reducedMotion();
  shared.uMotion.value = still ? 0 : 1;
  shared.uScroll.value = still ? 0.3 : 1;
  const cat = wallCatalog();
  const box = new THREE.BoxGeometry(1, 1, 1);
  const metal = signMetal();
  const tiles = new Map<string, Tile>();
  const shops = new Map<string, Shop[]>(); // 타일의 key로
  const asked = new Map<number, Tile>();
  const viewSize = new THREE.Vector2();
  let next = 1;
  let atlas: THREE.CanvasTexture | null = null;
  let flatMat: THREE.Material | null = null;
  let glowMat: THREE.Material | null = null;
  let disposed = false;
  let high = false;

  const ready: { tile: Tile; signs: TileSigns }[] = [];
  let worker: Worker | null = null;
  // 워커와 글꼴은 화면이 켜진 뒤에 받는다. 부팅의 받기와 다투지 않게 한다
  const begin = (): Worker => {
    const w = new Worker(new URL('./signs.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<SignReply>) => {
      const tile = asked.get(e.data.id);
      asked.delete(e.data.id);
      if (tile) ready.push({ tile, signs: e.data.signs });
    };
    w.onerror = (e) => {
      console.warn('world: sign worker failed', e.message);
      asked.clear();
    };
    void loadSignFonts(FONT_WAIT, WORLD_FONT_ROLES).then(() => {
      if (!disposed) atlas = buildWallAtlas(cat, renderer);
    });
    return w;
  };

  const sphere = (t: Tile, s: Sphere): { at: THREE.Vector3; bound: THREE.Sphere } => ({
    at: new THREE.Vector3(s.x + t.parent.position.x, s.y, s.z + t.parent.position.z),
    bound: new THREE.Sphere(new THREE.Vector3(s.x, s.y, s.z), s.r),
  });
  const show = (t: Tile, signs: TileSigns, tex: THREE.Texture): void => {
    const group = new THREE.Group();
    group.name = 'world.signs';
    t.chunks = signs.chunks.map((c): Chunk => {
      const flat = flatSignMesh(shared, tex, c.flat);
      const glow = glowMesh(shared, tex, c.glow);
      const boxes = boxMesh(c.boxes, box, metal);
      if (flatMat) (flat.material as THREE.Material).dispose();
      if (glowMat) (glow.material as THREE.Material).dispose();
      flat.material = flatMat ??= flat.material as THREE.Material;
      glow.material = glowMat ??= glow.material as THREE.Material;
      const { at, bound } = sphere(t, c);
      flat.geometry.boundingSphere = glow.geometry.boundingSphere = boxes.boundingSphere = bound;
      for (const m of [flat, glow, boxes]) {
        m.frustumCulled = true;
        m.visible = false;
        group.add(m);
      }
      flat.name = 'world.signs.flat';
      glow.name = 'world.signs.glow';
      boxes.name = 'world.signs.boxes';
      return {
        at,
        r: c.r,
        flat,
        glow,
        boxes,
        total: c.flat.count,
        big: bigCount(c.flat.iSize),
        boxTotal: c.boxes.count,
      };
    });
    t.names = signs.names.map((plan) => ({
      at: sphere(t, plan).at,
      plan,
      mesh: null,
      texture: null,
    }));
    t.group = group;
    t.state = 'shown';
    t.parent.add(group);
    group.updateMatrixWorld(true);
  };
  const dropNames = (n: Names): void => {
    if (!n.mesh) return;
    n.mesh.removeFromParent();
    n.mesh.geometry.dispose();
    (n.mesh.material as THREE.Material).dispose();
    n.texture?.dispose();
    n.mesh = n.texture = null;
  };
  const hide = (t: Tile): void => {
    for (const c of t.chunks) {
      c.flat.geometry.dispose();
      c.glow.geometry.dispose();
      c.boxes.dispose();
    }
    t.names.forEach(dropNames);
    t.group?.removeFromParent();
    t.group = null;
    t.chunks = [];
    t.names = [];
    t.state = 'idle';
  };
  const bake = (t: Tile, n: Names): void => {
    const baked = bakeNames(n.plan.names, renderer);
    if (!baked || !t.group) return;
    const mesh = buildFlatSigns(
      shared,
      baked.texture,
      baked,
      n.plan.names.map((p, i) => ({
        kind: p.style === 'tube' ? ('band' as const) : ('ad' as const),
        x: p.x,
        y: p.y,
        z: p.z,
        nx: p.nx,
        nz: p.nz,
        w: p.w,
        h: p.h,
        cell: i,
        color: p.color,
        anim: 0,
        zone: 0.4,
        seed: p.seed,
        doubleSided: false,
        dim: 1,
      })),
    );
    mesh.name = 'world.signs.names';
    mesh.geometry.boundingSphere = sphere(t, n.plan).bound;
    mesh.frustumCulled = true;
    t.group.add(mesh);
    mesh.updateMatrixWorld(true);
    n.mesh = mesh;
    n.texture = baked.texture;
  };

  return {
    shared,
    tile(key, tile) {
      shops.set(key, shopsOf(tile));
    },
    add(key, slot, parent, b) {
      const id = slotId(key, slot);
      if (b.signWalls.length === 0 || tiles.has(id)) return; // near와 mid의 벽은 같다
      tiles.set(id, {
        id,
        key,
        tx: parent.position.x / TILE_SIZE,
        tz: parent.position.z / TILE_SIZE,
        part: partOf(slot),
        parent,
        walls: b.signWalls,
        ids: Array.from(b.ids),
        state: 'idle',
        group: null,
        chunks: [],
        names: [],
      });
    },
    remove(key, slot) {
      if (slot === undefined) shops.delete(key);
      for (const s of slot === undefined ? SLOTS : [slot]) {
        const t = tiles.get(slotId(key, s));
        if (!t) continue;
        hide(t);
        for (const [n, q] of asked) if (q === t) asked.delete(n);
        tiles.delete(t.id);
      }
    },
    update(elapsed) {
      shared.uTime.value = elapsed;
      shared.uGain.value = env.neonGain;
      shared.uScreenGain.value = Math.max(env.neonGain, SCREEN_MIN_GAIN);
      shared.uPower.value = env.powerOn;
      shared.uWet.value = env.wetness;
      shared.uNight.value = env.nightFactor;
      if (env.skyFill) shared.uSkyFill.value.copy(env.skyFill);
      shared.uViewH.value = renderer.getDrawingBufferSize(viewSize).y;
      if (env.powerOn >= 1) worker ??= begin();
      if (!worker || !atlas) return;
      const p = camera.position;
      const above = p.y - groundAt(p.x, p.z);
      if (above > HIGH.up) high = true;
      else if (above < HIGH.down) high = false;
      const low = env.quality === 'low';
      const reach = low ? REACH / 2 : REACH;
      const got = ready.shift(); // 한 프레임에 타일 하나
      if (got && tiles.get(got.tile.id) === got.tile) show(got.tile, got.signs, atlas);
      let nearest: Tile | null = null;
      let least = reach;
      let budget = got ? 0 : 1; // 상호는 한 프레임에 한 덩어리만 굽는다
      for (const t of tiles.values()) {
        const d = boxDistance(t, p.x, p.z, 0, t.part);
        // 높이까지 친 거리로 골라, 높이 떠 있는 동안에는 새로 만들지 않는다
        if (t.state === 'idle' && d < least && Math.hypot(d, above) < reach && shops.has(t.key)) {
          least = d;
          nearest = t;
        }
        if (t.state === 'shown' && d > KEEP) hide(t);
        for (const c of t.chunks) {
          const e = Math.max(0, c.at.distanceTo(p) - c.r);
          c.flat.visible = e < reach && (!high || c.big > 0);
          const g = c.flat.geometry;
          if (g instanceof THREE.InstancedBufferGeometry)
            g.instanceCount = high ? c.big : Math.ceil(c.total * shareAt(e));
          c.boxes.visible = e < NEAR && !high;
          c.boxes.count = Math.ceil(c.boxTotal * (e < NEAR / 2 ? 1 : 0.6));
          c.glow.visible = e < NEAR && !low && !high;
        }
        for (const n of t.names) {
          const e = n.at.distanceTo(p) - n.plan.r;
          if (n.mesh) {
            if (e > NAMES * 1.4) dropNames(n);
          } else if (e < NAMES && budget > 0) {
            budget--;
            bake(t, n);
          }
        }
      }
      if (nearest && asked.size < 2) {
        const id = next++;
        nearest.state = 'asked';
        asked.set(id, nearest);
        const { walls, ids, key, part } = nearest;
        const job = { walls, ids, shops: shops.get(key) ?? [], ...(part ? { part } : {}) };
        worker.postMessage({ id, job } satisfies SignRequest);
      }
    },
    dispose() {
      disposed = true;
      worker?.terminate();
      for (const t of tiles.values()) hide(t);
      tiles.clear();
      ready.length = 0;
      flatMat?.dispose();
      glowMat?.dispose();
      box.dispose();
      metal.dispose();
      atlas?.dispose();
    },
  };
}
