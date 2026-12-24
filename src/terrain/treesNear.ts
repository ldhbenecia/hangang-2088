import * as THREE from 'three';
import { GREENBELT_COLORS as GB } from '../core/palette';
import { TREE_STRIDE, type TreeFill } from './greenbeltFormat';
import type { Rim } from './rim';
import { BLOB_KIND, createTreeCards, type TreeCards } from './treeCards';
import {
  CLUMP_PARTS,
  FORM,
  bakeTreeAtlas,
  buildTreeForms,
  type TreeAtlas,
  type TreeForm,
} from './treeForms';

const NEAR_R = 90; // m, 이 안의 무리는 카드 대신 줄기와 수관이 있는 나무로 그린다
const REFRESH = 14; // m, 카메라가 이만큼 움직이면 다시 고른다
const CELL = 120; // m
export const MAX_TREES = 420; // 형태마다
const BLOB_R = [3.6, 4.4, 3.2, 1.9]; // m, 형태마다 발밑 그림자 반경

export interface GreenbeltTrees {
  group: THREE.Group;
  update(camera: THREE.Vector3): void;
  dispose(): void;
}

// 줄기 색은 인스턴스 잎 색에 곱해 나무껍질이 되도록 잎 색으로 나눠 둔다
function geometryOf(f: TreeForm, leaf: THREE.Color): THREE.BufferGeometry {
  const bark = new THREE.Color().setHex(GB.bark);
  const color = new Float32Array(f.shade.length * 3);
  f.shade.forEach((s, i) => {
    if (s < 0.05) color.set([bark.r / leaf.r, bark.g / leaf.g, bark.b / leaf.b], i * 3);
    else color.fill(0.25 + 1.15 * s, i * 3, i * 3 + 3);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(f.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(f.nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(color, 3));
  g.setAttribute(
    'aLeaf',
    new THREE.Float32BufferAttribute(
      f.shade.map((s) => (s < 0.05 ? 0 : 1)),
      1,
    ),
  );
  return g;
}

export function createNearTrees(
  trees: Float32Array,
  material: THREE.Material,
  cards: Pick<TreeCards, 'setNear' | 'addBlobs'>,
): GreenbeltTrees {
  const group = new THREE.Group();
  group.name = 'greenbelt-trees-near';
  const leaf = [GB.tree, GB.tree, GB.conifer, GB.shrub].map((h) => new THREE.Color().setHex(h));
  const meshes = buildTreeForms().map((f, i) => {
    const m = new THREE.InstancedMesh(geometryOf(f, leaf[i] as THREE.Color), material, MAX_TREES);
    m.name = `greenbelt-tree-${i}`;
    m.setColorAt(0, new THREE.Color());
    m.count = 0;
    m.visible = false;
    group.add(m);
    return m;
  });
  const blobs = cards.addBlobs(MAX_TREES * 4);

  const cells = new Map<string, number[]>();
  for (let k = 0; k < trees.length; k += TREE_STRIDE) {
    const key = `${Math.floor((trees[k] ?? 0) / CELL)},${Math.floor((trees[k + 2] ?? 0) / CELL)}`;
    const list = cells.get(key);
    if (list) list.push(k);
    else cells.set(key, [k]);
  }

  const at = new THREE.Vector3(Infinity, 0, 0);
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const m4 = new THREE.Matrix4();
  const c = new THREE.Color();
  const count = [0, 0, 0, 0];

  const plant = (k: number, n: number): number => {
    const t = (i: number): number => trees[k + i] ?? 0;
    const [scale, shade, gx, gz] = [t(4), t(5), t(6), t(7)];
    const yaw = shade * Math.PI * 2;
    const co = Math.cos(yaw);
    const si = Math.sin(yaw);
    const warm = ((shade * 13) % 1) * 0.7;
    for (const part of CLUMP_PARTS[t(3)] ?? []) {
      const i = count[part.form] ?? 0;
      const mesh = meshes[part.form];
      if (!mesh || i >= MAX_TREES) continue;
      const dx = (part.x * co + part.z * si) * scale;
      const dz = (part.z * co - part.x * si) * scale;
      const y = t(1) + gx * dx + gz * dz;
      const size = part.s * scale;
      p.set(t(0) + dx, y, t(2) + dz);
      mesh.setMatrixAt(i, m4.compose(p, q.setFromAxisAngle(up, yaw + part.yaw), s.setScalar(size)));
      const v = 0.72 + 0.56 * shade;
      c.copy(leaf[part.form] as THREE.Color);
      c.setRGB(
        c.r * v * (1 + 0.28 * warm),
        c.g * v * (1 + 0.08 * warm),
        c.b * v * (1 - 0.28 * warm),
      );
      mesh.setColorAt(i, c);
      count[part.form] = i + 1;
      if ((n + 1) * TREE_STRIDE <= blobs.data.length) {
        const r = (BLOB_R[part.form] ?? BLOB_R[FORM.round] ?? 0) * size;
        blobs.data.set([p.x, y, p.z, BLOB_KIND, r, 0, gx, gz], n * TREE_STRIDE);
        n++;
      }
    }
    return n;
  };

  const reserve = (k: number): boolean => {
    for (const part of CLUMP_PARTS[trees[k + 3] ?? 0] ?? []) {
      const c = (count[part.form] ?? 0) + 1;
      if (c > MAX_TREES) return false;
      count[part.form] = c;
    }
    return true;
  };

  return {
    group,
    update(camera) {
      if (camera.distanceTo(at) < REFRESH) return;
      at.copy(camera);
      count.fill(0);
      const close: { k: number; d: number }[] = [];
      const i0 = Math.floor((at.x - NEAR_R) / CELL);
      const i1 = Math.floor((at.x + NEAR_R) / CELL);
      const j0 = Math.floor((at.z - NEAR_R) / CELL);
      const j1 = Math.floor((at.z + NEAR_R) / CELL);
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          for (const k of cells.get(`${i},${j}`) ?? []) {
            const d = p.set(trees[k] ?? 0, trees[k + 1] ?? 0, trees[k + 2] ?? 0).distanceTo(at);
            if (d < NEAR_R) close.push({ k, d });
          }
        }
      }
      close.sort((a, b) => a.d - b.d);
      const full = close.findIndex(({ k }) => !reserve(k)); // 한도에 닿으면 그보다 먼 무리는 카드로 남긴다
      const shown = full < 0 ? close : close.slice(0, full);
      count.fill(0);
      let n = 0;
      for (const { k } of shown) n = plant(k, n);
      const edge = full < 0 ? NEAR_R : (close[full]?.d ?? 0);
      cards.setNear(at, Math.max(0, edge - 0.05)); // 반올림으로 경계의 나무가 비지 않게 조금 겹친다
      blobs.commit(n);
      meshes.forEach((m, i) => {
        m.count = count[i] ?? 0;
        m.visible = m.count > 0;
        if (!m.visible) return;
        m.instanceMatrix.needsUpdate = true;
        if (m.instanceColor) m.instanceColor.needsUpdate = true;
        m.computeBoundingSphere();
      });
    },
    dispose() {
      for (const m of meshes) {
        m.geometry.dispose();
        m.dispose();
      }
    },
  };
}

// 굽는 데 수십 ms가 걸려 워커에서 한다. 워커를 못 쓰면 여기서 굽는다
export function loadTreeAtlas(): Promise<TreeAtlas> {
  return new Promise<TreeAtlas>((resolve, reject) => {
    const w = new Worker(new URL('./treeAtlas.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<TreeAtlas>) => {
      w.terminate();
      resolve(e.data);
    };
    w.onerror = () => {
      w.terminate();
      reject(new Error('tree atlas worker failed'));
    };
  }).catch(() => bakeTreeAtlas()); // new Worker가 던져도 이리로 온다
}

// 먼 카드와 가까운 나무를 함께 늦게 불러온다. material은 송전탑과 나눠 쓰는 재질이다
export function createGreenbeltTrees(
  trees: Float32Array,
  atlas: TreeAtlas,
  material: THREE.Material,
  fill: TreeFill,
  rim?: Pick<Rim, 'patchShader'>,
): GreenbeltTrees {
  const cards = createTreeCards(trees, atlas, fill, rim);
  const near = createNearTrees(trees, material, cards);
  const group = new THREE.Group();
  group.add(cards.group, near.group);
  return {
    group,
    update: (camera) => {
      near.update(camera);
    },
    dispose() {
      near.dispose();
      cards.dispose();
    },
  };
}
