import * as THREE from 'three';
import type { Ctx } from '../core/types';
import { GeoBuilder } from './builder';
import type { Chunk } from './chunks';
import {
  LOD0_KEEP,
  LOD0_RELEASE_FACTOR,
  lod0Job,
  pickLevel,
  type Level,
  type Lod0Job,
} from './lod';
import { hostChunk, lodDistancesFor, LOD_HYSTERESIS, type ChunkGrid } from './params';

interface ChunkLod {
  key: string; // 'i,j'
  o: Chunk['o'];
  lod0: Chunk['lod0']; // 다 만든 LOD1/2 빌더를 붙잡지 않도록 Chunk 전체는 들고 있지 않음
  group: THREE.Group;
  pos: THREE.Vector3;
  l1: THREE.Object3D;
  l2: THREE.Object3D;
  l0: THREE.Object3D | null; // null: 아직 안 만듦, 지오메트리 없는 Object3D: 만들었지만 빈 청크
  stale: boolean; // l0이 늦게 붙은 디테일을 빠뜨렸다. 새 l0이 다 될 때까지 옛것을 보인다
  level: Level;
}

export interface ChunkLods {
  update(budgetMs: number): void;
  pending: () => number; // 스크린샷 스크립트가 0이 되기를 기다림
  lod0Count: () => number;
  addLod0: (x: number, z: number, part: (b: GeoBuilder) => void) => boolean; // 늦게 불러온 근경 디테일, 가까운 청크가 없으면 false
  triangles: { l1: number; l2: number };
  dispose(): void;
}

export function createChunkLods(
  ctx: Ctx,
  parent: THREE.Group,
  chunks: readonly Chunk[],
  facade: THREE.Material,
  facadeNear: THREE.Material,
  ci: boolean,
  grid?: ChunkGrid, // addLod0이 점을 청크에 대응시키는 격자(가장자리 청크는 지도 밖 점까지 받는다)
): ChunkLods {
  const geometries: THREE.BufferGeometry[] = [];
  const triangles = [0, 0];
  const makeMesh = (g: THREE.BufferGeometry | null, level: Level): THREE.Object3D => {
    if (!g) return new THREE.Object3D();
    const mesh = new THREE.Mesh(g, level === 0 ? facadeNear : facade);
    mesh.castShadow = true;
    mesh.receiveShadow = level < 2;
    mesh.matrixAutoUpdate = false;
    return mesh;
  };
  let distances = lodDistancesFor(ctx.env.quality);
  const lods: ChunkLod[] = chunks.map((chunk) => {
    const group = new THREE.Group();
    group.name = `chunk ${chunk.i},${chunk.j}`;
    group.position.set(chunk.o.x, 0, chunk.o.z);
    const built = chunk.built ?? [chunk.l1.build(), chunk.l2.build()];
    built.forEach((g, k) => {
      if (!g) return;
      geometries.push(g);
      triangles[k] = (triangles[k] ?? 0) + (g.index ? g.index.count / 3 : 0);
    });
    const l1 = makeMesh(built[0] ?? null, 1);
    const l2 = makeMesh(built[1] ?? null, 2);
    l2.visible = false;
    group.add(l1, l2);
    group.updateMatrix();
    group.matrixAutoUpdate = false;
    group.traverse((o2) => o2.updateMatrix());
    group.updateMatrixWorld(true);
    const { o, lod0 } = chunk;
    return {
      key: `${chunk.i},${chunk.j}`,
      o,
      lod0,
      group,
      pos: group.position.clone(),
      l1,
      l2,
      l0: null,
      stale: false,
      level: 1,
    };
  });
  for (const c of lods) parent.add(c.group);

  let lod0Count = 0;
  const shadowsChanged = (): void => ctx.requestShadowUpdate();
  const releaseLod0 = (c: ChunkLod): void => {
    if (!c.l0) return;
    c.group.remove(c.l0);
    if (c.l0 instanceof THREE.Mesh) (c.l0.geometry as THREE.BufferGeometry).dispose();
    c.l0 = null;
    c.stale = false;
    lod0Count--;
    shadowsChanged();
  };
  const attachLod0 = (c: ChunkLod, g: THREE.BufferGeometry | null): void => {
    const shown = c.l0?.visible ?? false; // 옛 l0이 보이던 중이면 LOD1은 이미 숨어 있다
    releaseLod0(c);
    const obj = makeMesh(g, 0);
    obj.visible = shown;
    c.group.add(obj);
    obj.updateMatrixWorld(true);
    c.l0 = obj;
    lod0Count++;
    shadowsChanged();
  };
  // LOD0 없는 품질로 내려가면 한꺼번에 해제해야 그림자 맵을 프레임마다가 아니라 한 번만 다시 그림
  const offQuality = ctx.onQuality((q) => {
    distances = lodDistancesFor(q);
    if (distances[1] === 0) {
      job = null;
      for (const c of lods) releaseLod0(c);
    }
  });
  const newJob = (c: ChunkLod): Lod0Job => lod0Job(new GeoBuilder(c.o.x, c.o.z), c.lod0);
  let job: { c: ChunkLod; job: Lod0Job } | null = null;
  let warm: ChunkLod | null = null; // 부팅 컴파일용으로만 만든 LOD0, 먼 LOD0처럼 해제
  let pending = 0;

  const camPos = new THREE.Vector3();
  const update = (budgetMs: number): void => {
    ctx.camera.getWorldPosition(camPos);
    let nearest: ChunkLod | null = null;
    let nearestD = Infinity;
    let farthest: ChunkLod | null = null;
    const noLod0 = distances[1] === 0;
    let farthestD = noLod0 ? -1 : distances[1] * LOD0_RELEASE_FACTOR;
    for (const c of lods) {
      const d = camPos.distanceTo(c.pos) / ctx.camera.zoom; // THREE.LOD와 같은 기준
      c.level = pickLevel(d, c.level, distances, LOD_HYSTERESIS);
      if (c.l0 && d > farthestD) {
        farthest = c;
        farthestD = d;
      }
      if (c.level === 0 && (!c.l0 || c.stale) && d < nearestD) {
        nearest = c;
        nearestD = d;
      }
      const shown = c.level === 0 && !c.l0 ? 1 : c.level;
      if (c.l0) c.l0.visible = shown === 0;
      c.l1.visible = shown === 1;
      c.l2.visible = shown === 2;
    }
    if (farthest && (noLod0 || lod0Count > LOD0_KEEP)) releaseLod0(farthest);
    if (warm) {
      if (warm.level !== 0) releaseLod0(warm);
      warm = null;
    }
    pending = job || nearest ? 1 : 0;
    if (job && job.c.level !== 0) job = null;
    if (!job && nearest) job = { c: nearest, job: newJob(nearest) };
    if (!job) return;
    const g = job.job.step(performance.now() + budgetMs);
    if (g === undefined) return;
    attachLod0(job.c, g);
    job = null;
  };
  // 부팅 때 근처 LOD0을 다 만들어야 interior mapping 셰이더가 부팅 컴파일 단계에 함께 컴파일됨
  for (let k = 0; k < lods.length && !ci; k++) {
    update(Infinity);
    if (!lods.some((c) => c.level === 0 && !c.l0)) break;
  }
  update(0);
  // 먼 시작 위치에서도 컴파일용으로 가장 가까운 청크의 LOD0을 만들어 둠. 첫 update가 다시 숨김
  if (!ci && lod0Count === 0) {
    let first: ChunkLod | null = null;
    for (const c of lods) {
      if (!first || camPos.distanceTo(c.pos) < camPos.distanceTo(first.pos)) first = c;
    }
    if (first) {
      attachLod0(first, newJob(first).step(Infinity) ?? null);
      if (first.l0) first.l0.visible = true;
      warm = first;
    }
  }

  const byKey = new Map(lods.map((c) => [c.key, c]));
  const addLod0 = (x: number, z: number, part: (b: GeoBuilder) => void): boolean => {
    if (!grid) return false;
    const host = hostChunk(chunks, x, z, grid);
    const best = host && byKey.get(`${host.i},${host.j}`);
    if (!best) return false;
    best.lod0.push(part);
    if (best.l0) best.stale = true;
    if (job?.c === best) job = null;
    return true;
  };

  return {
    update,
    addLod0,
    pending: () => pending,
    lod0Count: () => lod0Count,
    triangles: { l1: triangles[0] ?? 0, l2: triangles[1] ?? 0 },
    dispose() {
      offQuality();
      for (const g of geometries) g.dispose();
      for (const c of lods) releaseLod0(c);
    },
  };
}
