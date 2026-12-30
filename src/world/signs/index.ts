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
import type { TileBuildingsMesh } from '../buildings/types';
import { boxDistance } from '../rings';
import type { WorldTile } from '../format';
import { bakeNames } from './nameAtlas';
import { shopsOf } from './names';
import type { NameChunk, SignJob, Sphere, TileSigns } from './plan';
import type { SignReply, SignRequest } from './signs.worker';

const REACH = 700; // m, 간판 셰이더의 먼 페이드가 끝나는 거리
const KEEP = 1000; // m, 이보다 멀어지면 버린다
const NEAR = 180; // m, 상자와 벽에 비친 빛
const NAMES = 110; // m, 상호 글자를 굽는 거리
const FULL = 160; // m, 여기까지는 모든 간판
const FONT_WAIT = 8000; // ms

// 멀수록 작은 간판부터 뺀다(목록은 넓은 것부터다)
export const shareAt = (d: number): number =>
  d <= FULL ? 1 : Math.max(0.15, 1 - ((d - FULL) / (REACH - FULL)) * 1.3);

interface Chunk {
  at: THREE.Vector3;
  r: number;
  flat: THREE.Mesh;
  glow: THREE.Mesh;
  boxes: THREE.InstancedMesh;
  total: number;
  boxTotal: number;
}

interface Names {
  at: THREE.Vector3;
  plan: NameChunk;
  mesh: THREE.Mesh | null;
  texture: THREE.Texture | null;
}

interface Tile {
  tx: number;
  tz: number;
  parent: THREE.Group;
  job: SignJob;
  state: 'idle' | 'asked' | 'shown';
  group: THREE.Group | null;
  chunks: Chunk[];
  names: Names[];
}

export interface WorldSigns {
  readonly shared: NeonUniforms;
  add(key: string, parent: THREE.Group, tile: WorldTile, buildings: TileBuildingsMesh): void;
  remove(key: string): void;
  update(elapsed: number): void;
  dispose(): void;
}

export function createWorldSigns(ctx: Ctx): WorldSigns {
  const { env, camera, renderer } = ctx;
  const shared = createNeonUniforms();
  const still = reducedMotion();
  shared.uMotion.value = still ? 0 : 1;
  shared.uScroll.value = still ? 0.3 : 1;
  const cat = wallCatalog();
  const box = new THREE.BoxGeometry(1, 1, 1);
  const metal = signMetal();
  const tiles = new Map<string, Tile>();
  const asked = new Map<number, Tile>();
  const viewSize = new THREE.Vector2();
  let next = 1;
  let atlas: THREE.CanvasTexture | null = null;
  let flatMat: THREE.Material | null = null;
  let glowMat: THREE.Material | null = null;
  let disposed = false;

  const worker = new Worker(new URL('./signs.worker.ts', import.meta.url), { type: 'module' });
  const ready: { tile: Tile; signs: TileSigns }[] = [];
  worker.onmessage = (e: MessageEvent<SignReply>) => {
    const tile = asked.get(e.data.id);
    asked.delete(e.data.id);
    if (tile) ready.push({ tile, signs: e.data.signs });
  };
  worker.onerror = (e) => {
    console.warn('world: sign worker failed', e.message);
    asked.clear();
  };
  void loadSignFonts(FONT_WAIT, WORLD_FONT_ROLES).then(() => {
    if (!disposed) atlas = buildWallAtlas(cat, renderer);
  });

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
      return { at, r: c.r, flat, glow, boxes, total: c.flat.count, boxTotal: c.boxes.count };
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
    add(key, parent, tile, b) {
      tiles.set(key, {
        tx: tile.tx,
        tz: tile.tz,
        parent,
        job: { walls: b.signWalls, ids: Array.from(b.ids), shops: shopsOf(tile) },
        state: 'idle',
        group: null,
        chunks: [],
        names: [],
      });
    },
    remove(key) {
      const t = tiles.get(key);
      if (!t) return;
      hide(t);
      for (const [id, q] of asked) if (q === t) asked.delete(id);
      tiles.delete(key);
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
      if (!atlas) return;
      const p = camera.position;
      const low = env.quality === 'low';
      const reach = low ? REACH / 2 : REACH;
      const got = ready.shift(); // 한 프레임에 타일 하나
      if (got && tiles.get(`${got.tile.tx}_${got.tile.tz}`) === got.tile)
        show(got.tile, got.signs, atlas);
      let nearest: Tile | null = null;
      let least = reach;
      let budget = got ? 0 : 1; // 상호는 한 프레임에 한 덩어리만 굽는다
      for (const t of tiles.values()) {
        const d = boxDistance(t, p.x, p.z, 0);
        if (t.state === 'idle' && d < least) {
          least = d;
          nearest = t;
        }
        if (t.state === 'shown' && d > KEEP) hide(t);
        for (const c of t.chunks) {
          const e = Math.max(0, c.at.distanceTo(p) - c.r);
          c.flat.visible = e < reach;
          const g = c.flat.geometry;
          if (g instanceof THREE.InstancedBufferGeometry)
            g.instanceCount = Math.ceil(c.total * shareAt(e));
          c.boxes.visible = e < NEAR;
          c.boxes.count = Math.ceil(c.boxTotal * (e < NEAR / 2 ? 1 : 0.6));
          c.glow.visible = e < NEAR && !low;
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
        worker.postMessage({ id, job: nearest.job } satisfies SignRequest);
      }
    },
    dispose() {
      disposed = true;
      worker.terminate();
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
