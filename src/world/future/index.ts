import * as THREE from 'three';
import type { Ctx } from '../../core/types';
import type { Detail } from './emit';
import type { FutureReply, FutureRequest } from './future.worker';
import { createFutureMaterial } from './material';
import { PLAN_FILE } from './plan';
import type { FutureSolid } from './solids';

export interface Future {
  ready(): Promise<void>;
  update(dt: number, elapsed: number): void;
  clearance(p: THREE.Vector3): number; // m, 가장 가까운 덩어리의 상자까지
  dispose(): void;
}

interface Cell {
  x: number;
  z: number;
  far: THREE.Mesh | null;
  near: THREE.Mesh | null;
  asked: boolean; // 가까운 것을 워커에 부탁해 두었다
}

const nearReach = (quality: string): number =>
  quality === 'high' ? 620 : quality === 'medium' ? 380 : 0; // m, 칸의 상자까지
const SLACK = 90; // m

// 타워, 아크, 스카이브리지. 먼 모습은 부팅 때 모두 만들어 두고, 가까운 칸만 자세한 것으로 바꾼다
export function createFuture(
  ctx: Ctx,
  opts: { base: string | null; onSolids(list: FutureSolid[]): void },
): Future {
  const group = new THREE.Group();
  group.name = 'world.future';
  group.matrixAutoUpdate = false;
  ctx.scene.add(group);
  const skin = createFutureMaterial();
  const cells = new Map<string, Cell>();
  const boxes: THREE.Box3[] = [];
  let left = Infinity; // 아직 오지 않은 먼 칸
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
  const place = (key: string, detail: Detail, r: Extract<FutureReply, { key: string }>): void => {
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
    if (detail === 'far') {
      c.far = mesh;
      if (--left === 0) settle();
    } else if (c.asked) c.near = mesh;
    else drop(mesh); // 기다리는 사이에 멀어졌다
    if (c.far) c.far.visible = !c.near;
    ctx.requestShadowUpdate();
  };

  if (worker && opts.base) {
    worker.onmessage = (e: MessageEvent<FutureReply>) => {
      if (disposed) return;
      const m = e.data;
      if ('failed' in m) return giveUp(m.failed);
      if ('key' in m) return place(m.key, m.detail, m);
      left = m.cells.length;
      for (const { rings, y0, y1 } of m.solids) {
        const b = new THREE.Box3();
        const r = rings[0] ?? [];
        for (let i = 0; i + 1 < r.length; i += 2)
          for (const y of [y0, y1]) b.expandByPoint(at.set(r[i] as number, y, r[i + 1]));
        boxes.push(b);
      }
      opts.onSolids(m.solids);
      for (const { key, x, z } of m.cells) {
        cells.set(key, { x, z, far: null, near: null, asked: false });
        send({ key, detail: 'far' });
      }
      if (left === 0) settle();
    };
    worker.onerror = (e) => giveUp(e.message);
    send({ open: `${opts.base}${PLAN_FILE}` });
  } else settle();

  const box = new THREE.Box3();
  return {
    ready: () => settled,
    update(_dt, elapsed) {
      skin.update(ctx.env, elapsed);
      const reach = nearReach(ctx.env.quality);
      for (const [key, c] of cells) {
        if (!c.far?.geometry.boundingBox) continue;
        box.copy(c.far.geometry.boundingBox).translate(c.far.position);
        const d = box.distanceToPoint(ctx.camera.position);
        if (!c.asked && d < reach) {
          c.asked = true;
          send({ key, detail: 'near' });
        } else if (c.asked && d > reach + SLACK) {
          c.asked = false;
          drop(c.near);
          c.near = null;
          c.far.visible = true;
        }
      }
    },
    clearance: (p) => boxes.reduce((d, b) => Math.min(d, b.distanceToPoint(p)), Infinity),
    dispose() {
      disposed = true;
      settle();
      worker?.terminate();
      for (const c of cells.values()) {
        drop(c.far);
        drop(c.near);
      }
      cells.clear();
      group.removeFromParent();
      skin.dispose();
    },
  };
}
