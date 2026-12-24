import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import { createFarmMesh } from '../src/terrain/farmMesh';
import { farmCount, planFarm } from '../src/terrain/farmPlan';
import { fieldAt } from '../src/terrain/fieldPlan';
import { buildGreenbeltData, groundHeightAt } from '../src/terrain/greenbelt';
import { FARM, FARM_STRIDE, FIELD } from '../src/terrain/greenbeltFormat';

const { cells } = buildGreenbeltData(LAYOUT).field;
const height = groundHeightAt();
const farm = planFarm(cells, height);

describe('farm plan', () => {
  it('has every kind, greenhouses on greenhouse plots and the rest on meadows', () => {
    const n = new Map<number, number>();
    for (let k = 0; k < farm.length; k += FARM_STRIDE) {
      const id = farm[k]!;
      n.set(id, (n.get(id) ?? 0) + 1);
      const at = fieldAt(cells, farm[k + 1]!, farm[k + 3]!).kind;
      if (id === FARM.post) {
        expect([FIELD.paddy, FIELD.dry, FIELD.greenhouse]).toContain(at);
        continue;
      }
      const house = id === FARM.vault || id === FARM.vaultLit || id === FARM.glass;
      const want = house ? FIELD.greenhouse : id === FARM.agri ? FIELD.dry : FIELD.meadow;
      expect(at).toBe(want);
    }
    for (const id of Object.values(FARM)) expect(n.get(id) ?? 0, `kind ${id}`).toBeGreaterThan(0);
    expect(farmCount(farm)).toBeLessThan(1500);
  });

  it('stands on the ground, never in the air at either end of a greenhouse', () => {
    let worst = 0;
    for (let k = 0; k < farm.length; k += FARM_STRIDE) {
      if (farm[k] !== FARM.vault && farm[k] !== FARM.vaultLit) continue;
      const yaw = farm[k + 4]!;
      for (const s of [-34, 34]) {
        const x = farm[k + 1]! + Math.sin(yaw) * s;
        const z = farm[k + 3]! + Math.cos(yaw) * s;
        worst = Math.max(worst, farm[k + 2]! + farm[k + 7]! * s - height(x, z));
      }
    }
    expect(worst).toBeLessThan(0.6);
  });
});

describe('farm mesh', () => {
  const mesh = createFarmMesh(farm, new THREE.MeshBasicMaterial());
  const meshes = mesh.group.children.filter((o) => o instanceof THREE.InstancedMesh);
  const far = meshes.find((m) => m.name === 'greenbelt-farm-far')!;
  const near = meshes.filter((m) => m !== far);
  const farTris = (): number => (far.geometry as THREE.BufferGeometry).drawRange.count / 3;
  const nearTris = (): number =>
    near.reduce(
      (n, m) =>
        n +
        (m.visible
          ? ((m.geometry as THREE.BufferGeometry).getAttribute('position').count / 3) * m.count
          : 0),
      0,
    );

  it('keeps every building as one far mesh and swaps in detail only near the camera', () => {
    mesh.update(new THREE.Vector3(1500, 2900, 1200));
    const all = farTris();
    expect(nearTris()).toBe(0);
    expect(all).toBeGreaterThan(3000);
    expect(all).toBeLessThan(16000);
    let most = 0;
    for (let k = 0; k < farm.length; k += FARM_STRIDE * 5) {
      mesh.update(new THREE.Vector3(farm[k + 1], farm[k + 2]! + 2, farm[k + 3]));
      expect(farTris()).toBeLessThan(all);
      most = Math.max(most, nearTris());
    }
    expect(most).toBeGreaterThan(1000);
    expect(most).toBeLessThan(28000);
    mesh.update(new THREE.Vector3(1500, 2900, 1200));
    expect(farTris()).toBe(all);
  });

  it('frees its geometry', () => {
    let freed = 0;
    for (const m of meshes)
      (m.geometry as THREE.BufferGeometry).addEventListener('dispose', () => freed++);
    mesh.dispose();
    expect(freed).toBe(meshes.length);
  });
});
