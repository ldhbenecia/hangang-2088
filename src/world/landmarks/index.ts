import * as THREE from 'three';
import { TILE_SIZE, type WorldTile } from '../format';
import { tileKey } from '../rings';
import { landmarksIn, type SeatedLandmark } from './seats';

export interface LandmarkLayer {
  readonly group: THREE.Group;
  add(tile: WorldTile): void;
  remove(key: string): void;
  pending(): number;
  update(): boolean; // 한 프레임에 하나만 짓는다. 그린 것이 바뀌었으면 true
  dispose(): void;
}

type Forms = typeof import('./forms');

// 타일 자료가 오면 그 안의 랜드마크를 메인 스레드에서 짓는다. 형태 코드는 처음 필요할 때 받는다
export function createLandmarkLayer(
  material: THREE.Material,
  load: () => Promise<Forms> = () => import('./forms'),
): LandmarkLayer {
  const group = new THREE.Group();
  group.name = 'world.landmarks';
  const queue: { key: string; tile: THREE.Group; seated: SeatedLandmark }[] = [];
  const tiles = new Map<string, THREE.Group>();
  const built = new Map<string, THREE.Mesh[]>(); // 타일의 것이 다 지어지면 하나로 합친다
  let forms: Forms | null = null;
  let loading = false;
  let failed = false;
  let disposed = false;

  const drop = (key: string): void => {
    const tile = tiles.get(key);
    if (!tile) return;
    for (const m of tile.children)
      if (m instanceof THREE.Mesh) (m.geometry as THREE.BufferGeometry).dispose();
    for (const m of built.get(key) ?? []) m.geometry.dispose();
    built.delete(key);
    tile.removeFromParent();
    tiles.delete(key);
    for (let i = queue.length - 1; i >= 0; i--) if (queue[i]?.key === key) queue.splice(i, 1);
  };
  const fetchForms = (): void => {
    if (forms || loading) return;
    loading = true;
    failed = false;
    load()
      .then((m) => {
        if (!disposed) forms = m;
      })
      .catch((err: unknown) => {
        failed = true;
        console.warn('world: landmark forms failed', err);
      })
      .finally(() => {
        loading = false;
      });
  };

  return {
    group,
    add(t) {
      const key = tileKey(t.tx, t.tz);
      if (tiles.has(key)) return;
      const seated = landmarksIn(t);
      if (seated.length === 0) return;
      const tile = new THREE.Group();
      tile.position.set(t.tx * TILE_SIZE, 0, t.tz * TILE_SIZE);
      tiles.set(key, tile);
      group.add(tile);
      queue.push(...seated.map((s) => ({ key, tile, seated: s })));
      fetchForms();
    },
    remove: drop,
    pending: () => (failed ? 0 : queue.length),
    update() {
      if (!forms) return false;
      const next = queue.shift();
      if (!next) return false;
      const { landmark, seat, y, id } = next.seated;
      const mesh = forms.landmarkMesh(landmark, seat, y, material);
      if (mesh) {
        mesh.userData['landmark'] = { id, name: landmark.name };
        built.set(next.key, [...(built.get(next.key) ?? []), mesh]);
      }
      if (queue.some((q) => q.key === next.key)) return false;
      const parts = built.get(next.key);
      built.delete(next.key);
      if (!parts) return false;
      const whole = forms.mergeLandmarks(parts, material);
      whole.userData['landmarks'] = parts.map((m) => m.name);
      whole.castShadow = true;
      whole.receiveShadow = true;
      next.tile.add(whole);
      return true;
    },
    dispose() {
      disposed = true;
      for (const key of [...tiles.keys()]) drop(key);
      group.removeFromParent();
    },
  };
}
