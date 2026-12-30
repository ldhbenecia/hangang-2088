import * as THREE from 'three';
import type { Ctx, Quality } from '../../core/types';
import type { MaterialUniforms } from '../../materials/uniforms';
import type { FutureAnchors } from './anchors';
import type { FutureBeacon } from './beacons';
import type { Level } from './build';
import type { FutureReply, FutureRequest } from './future.worker';
import { createFutureMaterial } from './material';
import { PLAN_FILE } from './plan';
import type { FutureSolid } from './solids';
import type { WaistLight } from './waistLight';

export interface Future {
  ready(): Promise<void>;
  update(dt: number, elapsed: number): void;
  clearance(p: THREE.Vector3): number; // m, 가장 가까운 덩어리의 상자까지
  dispose(): void;
}

interface Cell {
  x: number;
  z: number;
  box: THREE.Box3 | null;
  mesh: Record<Level, THREE.Mesh | null>;
  asked: Record<Level, boolean>; // 워커에 부탁했고 아직 버리지 않았다
}

// m, 칸의 상자까지. 이 안에서는 더 자세한 단계를 쓴다
const REACH: Record<Quality, Record<'near' | 'far', number>> = {
  high: { near: 360, far: 1000 },
  medium: { near: 240, far: 700 },
  low: { near: 0, far: 500 },
  ci: { near: 0, far: 0 },
};
const SLACK = 90; // m
const SKY = { up: 330, down: 290 }; // m, 해발. 도심의 땅은 30~40 m다

// 타워, 아크, 스카이브리지. 가장 먼 모습은 부팅 때 모두 만들어 두고, 가까운 칸만 자세한 것으로 바꾼다
export function createFuture(
  ctx: Ctx,
  opts: {
    base: string | null;
    light: WaistLight;
    walls: MaterialUniforms;
    onSolids(list: FutureSolid[]): void;
    onAnchors?(a: FutureAnchors): void; // 간판과 홀로그램의 자리. 한 번 부른다
    onTowers?(list: FutureBeacon[]): void; // 물에 비칠 불빛. 한 번 부른다
  },
): Future {
  const group = new THREE.Group();
  group.name = 'world.future';
  group.matrixAutoUpdate = false;
  ctx.scene.add(group);
  const { light } = opts;
  const skin = createFutureMaterial(opts.walls);
  const cells = new Map<string, Cell>();
  const boxes: THREE.Box3[] = [];
  let left = Infinity; // 아직 오지 않은 먼 칸
  let high = false;
  let disposed = false;
  let settle = (): void => undefined;
  const settled = new Promise<void>((done) => (settle = done));
  const worker = opts.base
    ? new Worker(new URL('./future.worker.ts', import.meta.url), { type: 'module' })
    : null;
  const send = (q: FutureRequest): void => worker?.postMessage(q);
  const giveUp = (reason: string): void => {
    console.warn(`world: future layer failed: ${reason}`);
    settle();
  };

  const at = new THREE.Vector3();
  const drop = (m: THREE.Mesh | null): void => {
    m?.removeFromParent();
    m?.geometry.dispose();
  };
  // 가진 것 가운데 가장 자세한 단계만 보인다
  const show = ({ mesh }: Cell): void => {
    const best = mesh.near ?? mesh.far ?? mesh.sky ?? mesh.dist;
    for (const m of Object.values(mesh)) if (m) m.visible = m === best;
  };
  const place = (key: string, detail: Level, r: Extract<FutureReply, { key: string }>): void => {
    const c = cells.get(key);
    if (!c) return;
    let mesh: THREE.Mesh | null = null;
    if (r.mesh) {
      mesh = new THREE.Mesh(skin.geometry(r.mesh), skin.material);
      mesh.name = `world.future.${key}.${detail}`;
      mesh.position.set(c.x, 0, c.z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      group.add(mesh);
      mesh.updateMatrixWorld(true);
    }
    if (c.asked[detail]) {
      drop(c.mesh[detail]); // 취소했다 다시 부탁하면 답이 두 번 온다
      c.mesh[detail] = mesh;
    }
    if (!c.asked[detail]) drop(mesh); // 기다리는 사이에 멀어졌다
    if (detail === 'dist') {
      c.box = mesh?.geometry.boundingBox?.clone().translate(mesh.position) ?? null;
      if (--left === 0) settle();
    }
    show(c);
    ctx.requestShadowUpdate();
  };

  if (worker && opts.base) {
    worker.onmessage = (e: MessageEvent<FutureReply>) => {
      if (disposed) return;
      const m = e.data;
      if ('failed' in m) return giveUp(m.failed);
      if ('key' in m) return place(m.key, m.detail, m);
      left = m.cells.length;
      for (const { rings, y0, y1 } of [...m.solids, ...m.spires]) {
        const b = new THREE.Box3();
        const r = rings[0] ?? [];
        for (let i = 0; i + 1 < r.length; i += 2)
          for (const y of [y0, y1]) b.expandByPoint(at.set(r[i] as number, y, r[i + 1]));
        boxes.push(b);
      }
      opts.onSolids(m.solids);
      opts.onTowers?.(m.beacons);
      opts.onAnchors?.(m.anchors);
      light.set(m.glow);
      for (const { key, x, z } of m.cells) {
        cells.set(key, {
          x,
          z,
          box: null,
          mesh: { near: null, far: null, sky: null, dist: null },
          asked: { near: false, far: false, sky: false, dist: true },
        });
        send({ key, detail: 'dist' });
      }
      if (left === 0) settle();
    };
    worker.onerror = (e) => giveUp(e.message);
    send({ open: `${opts.base}${PLAN_FILE}` });
  } else settle();

  return {
    ready: () => settled,
    update(_dt, elapsed) {
      skin.update(ctx.env, elapsed);
      light.update(ctx.env);
      const reach = REACH[ctx.env.quality];
      const { y } = ctx.camera.position;
      if (y > SKY.up) high = true;
      else if (y < SKY.down) high = false;
      const [mid, old] = high ? (['sky', 'far'] as const) : (['far', 'sky'] as const);
      for (const [key, c] of cells) {
        if (!c.box) continue;
        const d = c.box.distanceToPoint(ctx.camera.position);
        const want = (level: Level): void => {
          if (c.asked[level]) return;
          c.asked[level] = true;
          send({ key, detail: level });
        };
        const leave = (level: Level): void => {
          if (!c.asked[level]) return;
          c.asked[level] = false;
          drop(c.mesh[level]);
          c.mesh[level] = null;
          show(c);
        };
        const away = d > reach.far + SLACK;
        if (d < reach.far) want(mid);
        else if (away) leave(mid);
        if (!high && d < reach.near) want('near');
        else if (high ? c.mesh.sky || away : d > reach.near + SLACK) leave('near');
        if (c.mesh[mid] || away) leave(old); // 새 단계가 온 뒤에 버려 빈 순간이 없다
      }
    },
    clearance: (p) => boxes.reduce((d, b) => Math.min(d, b.distanceToPoint(p)), Infinity),
    dispose() {
      disposed = true;
      settle();
      worker?.terminate();
      for (const c of cells.values()) {
        for (const m of Object.values(c.mesh)) drop(m);
      }
      cells.clear();
      group.removeFromParent();
      skin.dispose();
    },
  };
}
