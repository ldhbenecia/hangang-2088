import * as THREE from 'three';
import type { Ctx, Quality } from '../../core/types';
import { ringKnobs } from '../rings';
import type { MaterialUniforms } from '../../materials/uniforms';
import type { FutureAnchors } from './anchors';
import type { FutureBeacon } from './beacons';
import { CELL, type Level } from './build';
import { mergeCells, runsOf, type Range } from './cluster';
import type { FutureReply, FutureRequest } from './future.worker';
import { createFutureMaterial } from './material';
import type { FutureMesh } from './mesh';
import { PLAN_URL } from './plan';
import type { FutureSolid } from './solids';
import type { WaistLight } from './waistLight';

export interface Future {
  ready(): Promise<void>;
  update(dt: number, elapsed: number): void;
  clearance(p: THREE.Vector3): number; // m, 가장 가까운 덩어리의 상자까지
  dispose(): void;
}

type Near = Exclude<Level, 'dist'>;

// 먼 칸 3 × 3을 한 메시로 그린다
interface Cluster {
  x: number;
  z: number;
  left: number; // 아직 오지 않은 칸
  parts: { cell: Cell; mesh: FutureMesh }[]; // 모두 오면 비운다
  cells: Cell[]; // ranges와 같은 차례
  ranges: Range[];
  mesh: THREE.Mesh | null;
}

interface Cell {
  x: number;
  z: number;
  box: THREE.Box3 | null;
  cluster: Cluster;
  mesh: Record<Near, THREE.Mesh | null>;
  asked: Record<Near, boolean>; // 워커에 부탁했고 아직 버리지 않았다
}

// m, 칸의 상자까지. 이 안에서는 더 자세한 단계를 쓴다
const REACH: Record<Quality, Record<Near, number>> = {
  high: { near: 360, far: 1000, sky: 760 },
  medium: { near: 240, far: 700, sky: 560 },
  low: { near: 0, far: 500, sky: 400 },
  ci: { near: 0, far: 0, sky: 0 },
};
const SLACK = 90; // m
const GROUP = CELL * 3; // m
const NO_EDGE = 1e6; // m
const SKY = { up: 330, down: 290 }; // m, 해발. 도심의 땅은 30~40 m다

// 타워 밑에 땅이 그려지는 수평 거리. 먼 땅이 없으면 땅과 옛 건물의 고리까지다
export function groundEdge(quality: Quality, y: number, farLand: boolean): number {
  if (farLand) return NO_EDGE;
  const { far } = ringKnobs(quality);
  return Math.sqrt(Math.max(far * far - y * y, (far * 0.3) ** 2));
}

// 타워, 아크, 스카이브리지. 가장 먼 모습은 부팅 때 모두 만들어 두고, 가까운 칸만 자세한 것으로 바꾼다
export function createFuture(
  ctx: Ctx,
  opts: {
    base: string | null;
    light: WaistLight;
    walls: MaterialUniforms;
    farLand(): boolean; // 먼 땅이 화면에 올라왔는가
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
  const clusters = new Map<string, Cluster>();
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
  const add = (m: FutureMesh, name: string, x: number, z: number, far = false): THREE.Mesh => {
    const mesh = new THREE.Mesh(skin.geometry(m), far ? skin.far : skin.material);
    mesh.name = `world.future.${name}`;
    mesh.position.set(x, 0, z);
    mesh.castShadow = true;
    mesh.receiveShadow = !far;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    group.add(mesh);
    mesh.updateMatrixWorld(true);
    return mesh;
  };
  const bestOf = ({ mesh }: Cell): THREE.Mesh | null => mesh.near ?? mesh.far ?? mesh.sky;
  const redraw = (q: Cluster): void => {
    if (!q.mesh) return;
    const runs = runsOf(q.ranges, (i) => !bestOf(q.cells[i] as Cell));
    q.mesh.geometry.clearGroups();
    for (const r of runs) q.mesh.geometry.addGroup(r.start, r.count, 0);
    q.mesh.visible = runs.length > 0;
  };
  // 가진 것 가운데 가장 자세한 단계만 보인다
  const show = (c: Cell): void => {
    const best = bestOf(c);
    for (const m of Object.values(c.mesh)) if (m) m.visible = m === best;
    redraw(c.cluster);
  };
  const placeFar = (key: string, c: Cell, m: FutureMesh | null): void => {
    const q = c.cluster;
    if (m) {
      c.box = new THREE.Box3(new THREE.Vector3(...m.min), new THREE.Vector3(...m.max));
      c.box.translate(at.set(c.x, 0, c.z));
      q.parts.push({ cell: c, mesh: m });
    }
    if (--q.left === 0 && q.parts.length > 0) {
      const parts = q.parts.map(({ cell, mesh }) => ({ mesh, dx: cell.x - q.x, dz: cell.z - q.z }));
      const merged = mergeCells(parts);
      q.cells = q.parts.map((p) => p.cell);
      q.ranges = merged.ranges;
      q.parts = [];
      q.mesh = add(merged.mesh, `${key}.dist`, q.x, q.z, true);
      q.mesh.material = [skin.far]; // 그룹은 재질이 배열일 때만 쓰인다
      redraw(q);
      ctx.requestShadowUpdate();
    }
    if (--left === 0) settle();
  };
  const place = (key: string, detail: Level, r: Extract<FutureReply, { key: string }>): void => {
    const c = cells.get(key);
    if (!c) return;
    if (detail === 'dist') return placeFar(key, c, r.mesh);
    if (!c.asked[detail]) return; // 기다리는 사이에 멀어졌다
    drop(c.mesh[detail]); // 취소했다 다시 부탁하면 답이 두 번 온다
    c.mesh[detail] = r.mesh && add(r.mesh, `${key}.${detail}`, c.x, c.z);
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
        const [gx, gz] = [Math.floor(x / GROUP), Math.floor(z / GROUP)];
        const id = `${gx}_${gz}`;
        const cluster = clusters.get(id) ?? {
          x: (gx + 0.5) * GROUP,
          z: (gz + 0.5) * GROUP,
          left: 0,
          parts: [],
          cells: [],
          ranges: [],
          mesh: null,
        };
        clusters.set(id, cluster);
        cluster.left++;
        cells.set(key, {
          x,
          z,
          box: null,
          cluster,
          mesh: { near: null, far: null, sky: null },
          asked: { near: false, far: false, sky: false },
        });
        send({ key, detail: 'dist' });
      }
      if (left === 0) settle();
    };
    worker.onerror = (e) => giveUp(e.message);
    send({ open: `${opts.base}${PLAN_URL}` });
  } else settle();

  return {
    ready: () => settled,
    update(_dt, elapsed) {
      const { y } = ctx.camera.position;
      skin.update(ctx.env, elapsed, groundEdge(ctx.env.quality, y, opts.farLand()));
      light.update(ctx.env);
      const reach = REACH[ctx.env.quality];
      if (y > SKY.up) high = true;
      else if (y < SKY.down) high = false;
      const [mid, old] = high ? (['sky', 'far'] as const) : (['far', 'sky'] as const);
      for (const [key, c] of cells) {
        if (!c.box) continue;
        const d = c.box.distanceToPoint(ctx.camera.position);
        const want = (level: Near): void => {
          if (c.asked[level]) return;
          c.asked[level] = true;
          send({ key, detail: level });
        };
        const leave = (level: Near): void => {
          if (!c.asked[level]) return;
          c.asked[level] = false;
          drop(c.mesh[level]);
          c.mesh[level] = null;
          show(c);
        };
        const away = d > reach[mid] + SLACK;
        if (d < reach[mid]) want(mid);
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
      for (const q of clusters.values()) drop(q.mesh);
      clusters.clear();
      cells.clear();
      group.removeFromParent();
      skin.dispose();
    },
  };
}
