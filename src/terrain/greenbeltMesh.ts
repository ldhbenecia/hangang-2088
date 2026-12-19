import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { GREENBELT_COLORS } from '../core/palette';
import { PYLON_STRIDE, TREE_STRIDE, treeKindOf, type GreenbeltData } from './greenbelt';

const PYLON_H = 46; // m
const ARMS = [
  { y: 0.78, half: 7 },
  { y: 0.9, half: 5 },
] as const;
const SAG = 5; // m, 전선 가운데 처짐
const SECTORS = 8; // 방위 부채꼴마다 따로 그려 거리 시점에서 등 뒤 나무를 컬링한다

interface Tower {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

function pylonGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const mast = new THREE.CylinderGeometry(0.35, 2.8, PYLON_H, 4, 1, true);
  mast.rotateY(Math.PI / 4);
  mast.translate(0, PYLON_H / 2, 0);
  parts.push(mast);
  for (const a of ARMS) {
    const arm = new THREE.BoxGeometry(a.half * 2, 0.6, 0.6);
    arm.translate(0, PYLON_H * a.y, 0);
    parts.push(arm);
  }
  const merged = mergeGeometries(parts.map((g) => g.toNonIndexed()));
  for (const g of parts) g.dispose();
  return merged;
}

function towersOf(pylons: Float32Array): Tower[][] {
  const lines = new Map<number, { x: number; y: number; z: number }[]>();
  for (let k = 0; k < pylons.length; k += PYLON_STRIDE) {
    const li = pylons[k] ?? 0;
    const list = lines.get(li) ?? [];
    list.push({ x: pylons[k + 1] ?? 0, y: pylons[k + 2] ?? 0, z: pylons[k + 3] ?? 0 });
    lines.set(li, list);
  }
  return [...lines.values()].map((line) =>
    line.map((pt, k) => {
      const next = line[Math.min(k + 1, line.length - 1)] ?? pt;
      const prev = line[Math.max(k - 1, 0)] ?? pt;
      return { ...pt, yaw: Math.atan2(-(next.z - prev.z), next.x - prev.x) + Math.PI / 2 };
    }),
  );
}

function wireGeometry(lines: readonly Tower[][]): THREE.BufferGeometry | null {
  const parts: THREE.BufferGeometry[] = [];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const seg = (p: THREE.Vector3, q: THREE.Vector3): void => {
    const g = new THREE.BoxGeometry(0.3, 0.3, p.distanceTo(q));
    const m = new THREE.Matrix4().lookAt(p, q, up);
    m.setPosition(p.clone().add(q).multiplyScalar(0.5));
    g.applyMatrix4(m);
    parts.push(g);
  };
  for (const line of lines) {
    for (let k = 0; k < line.length - 1; k++) {
      const p = line[k] as Tower;
      const q = line[k + 1] as Tower;
      const len = Math.hypot(q.x - p.x, q.z - p.z);
      const nx = -(q.z - p.z) / len;
      const nz = (q.x - p.x) / len;
      for (const arm of ARMS) {
        for (const side of [-1, 1]) {
          const o = arm.half * side;
          a.set(p.x + nx * o, p.y + PYLON_H * arm.y - 0.5, p.z + nz * o);
          b.set(q.x + nx * o, q.y + PYLON_H * arm.y - 0.5, q.z + nz * o);
          const mid = a.clone().add(b).multiplyScalar(0.5);
          mid.y -= SAG;
          seg(a, mid);
          seg(mid, b);
        }
      }
    }
  }
  if (parts.length === 0) return null;
  const merged = mergeGeometries(parts);
  for (const g of parts) g.dispose();
  return merged;
}

export interface GreenbeltMesh {
  group: THREE.Group;
  dispose(): void;
}

// 나무 무리와 송전탑, 전선은 같은 재질의 인스턴스 메시라 셰이더 프로그램이 하나다
export function createGreenbeltMesh(data: GreenbeltData): GreenbeltMesh {
  const group = new THREE.Group();
  group.name = 'greenbelt';
  const material = new THREE.MeshStandardMaterial({
    name: 'Greenbelt',
    roughness: 0.92,
    metalness: 0,
  });
  const geos: THREE.BufferGeometry[] = [];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  const color = new THREE.Color();
  const up = new THREE.Vector3(0, 1, 0);

  const tree = new THREE.ConeGeometry(1, 1, 6, 1, true); // 6삼각형 수관, 밑면은 땅에 묻힌다
  tree.translate(0, 0.5, 0);
  const tn = tree.getAttribute('normal');
  const tp = tree.getAttribute('position');
  for (let i = 0; i < tn.count; i++) {
    const x = tp.getX(i);
    const z = tp.getZ(i);
    const top = tp.getY(i) > 0.99;
    const v = new THREE.Vector3(top ? 0 : x, top ? 1 : 0.9, top ? 0 : z).normalize(); // 둥근 수관처럼 보이게 법선을 위로 모은다
    tn.setXYZ(i, v.x, v.y, v.z);
  }
  geos.push(tree);
  const tint = {
    broadleaf: new THREE.Color().setHex(GREENBELT_COLORS.tree),
    conifer: new THREE.Color().setHex(GREENBELT_COLORS.conifer),
    shrub: new THREE.Color().setHex(GREENBELT_COLORS.shrub),
  };
  const t = data.trees;
  const sectors: number[][] = Array.from({ length: SECTORS }, () => []);
  for (let k = 0; k < t.length; k += TREE_STRIDE) {
    const a = Math.atan2(t[k + 2] ?? 0, t[k] ?? 0) + Math.PI;
    sectors[Math.min(SECTORS - 1, Math.floor((a / (Math.PI * 2)) * SECTORS))]?.push(k);
  }
  sectors.forEach((ks, si) => {
    if (ks.length === 0) return;
    const mesh = new THREE.InstancedMesh(tree, material, ks.length);
    mesh.name = `greenbelt-trees-${si}`;
    ks.forEach((k, i) => {
      const shade = t[k + 5] ?? 0.5;
      const r = t[k + 3] ?? 10;
      const h = t[k + 4] ?? 10;
      const kind = treeKindOf(r, h);
      q.setFromAxisAngle(up, shade * Math.PI);
      s.set(r, h, r * (kind === 'conifer' ? 0.95 : 0.85));
      p.set(t[k] ?? 0, (t[k + 1] ?? 0) - (kind === 'shrub' ? 0.6 : 1.5), t[k + 2] ?? 0);
      mesh.setMatrixAt(i, m.compose(p, q, s));
      mesh.setColorAt(i, color.copy(tint[kind]).multiplyScalar(0.7 + 0.6 * shade));
    });
    mesh.computeBoundingSphere();
    group.add(mesh);
  });

  const lines = towersOf(data.pylons);
  const towers = lines.flat();
  if (towers.length > 0) {
    const pylon = pylonGeometry();
    geos.push(pylon);
    const mesh = new THREE.InstancedMesh(pylon, material, towers.length);
    mesh.name = 'greenbelt-pylons';
    color.setHex(GREENBELT_COLORS.pylon);
    towers.forEach((tw, i) => {
      q.setFromAxisAngle(up, tw.yaw);
      p.set(tw.x, tw.y - 0.5, tw.z);
      mesh.setMatrixAt(i, m.compose(p, q, s.set(1, 1, 1)));
      mesh.setColorAt(i, color);
    });
    mesh.computeBoundingSphere();
    group.add(mesh);
    const wires = wireGeometry(lines);
    if (wires) {
      geos.push(wires);
      const w = new THREE.InstancedMesh(wires, material, 1);
      w.name = 'greenbelt-wires';
      w.setMatrixAt(0, m.identity());
      w.setColorAt(0, color.setHex(GREENBELT_COLORS.pylon).multiplyScalar(0.5));
      w.computeBoundingSphere();
      group.add(w);
    }
  }
  return {
    group,
    dispose() {
      for (const o of group.children) if (o instanceof THREE.InstancedMesh) o.dispose();
      for (const g of geos) g.dispose();
      material.dispose();
    },
  };
}
