import * as THREE from 'three';
import { GROUND_SAMPLES, GROUND_STEP, UNIT } from './format';
import { SURFACE_COLORS } from './ground/surfaces';

// 이웃 타일이 없을 수 있는 네 방향 [dx, dz]
export const SIDES = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
] as const;

const REACH = [0, 80, 400, 1400, 5000]; // m, 가장자리에서 바깥으로
const ALPHA = [1, 1, 0.75, 0.3, 0];
const FLOOR = 15; // m, 해발. 멀어지며 이 높이로 가라앉는다
const LAST = GROUND_SAMPLES - 1;

// 열린 변마다 바깥으로 뻗는 띠. 열린 두 변이 만나는 모서리는 네모로 메운다
export function apronGeometry(
  ground: ArrayLike<number>,
  open: readonly boolean[],
): THREE.BufferGeometry | null {
  if (!open.some(Boolean)) return null;
  const position: number[] = [];
  const color: number[] = [];
  const index: number[] = [];
  const tint = new THREE.Color(SURFACE_COLORS.land).multiplyScalar(0.7);
  const vertex = (ix: number, iz: number, ox: number, oz: number, ring: number): void => {
    const h = (ground[iz * GROUND_SAMPLES + ix] ?? 0) * UNIT;
    const k = ring / (REACH.length - 1);
    position.push(ix * GROUND_STEP + ox, h + (Math.min(h, FLOOR) - h) * k, iz * GROUND_STEP + oz);
    color.push(tint.r, tint.g, tint.b, ALPHA[ring] ?? 0);
  };
  const sheet = (cols: number, put: (i: number, ring: number) => void): void => {
    const base = position.length / 3;
    for (let ring = 0; ring < REACH.length; ring++) for (let i = 0; i < cols; i++) put(i, ring);
    for (let ring = 0; ring + 1 < REACH.length; ring++) {
      for (let i = 0; i + 1 < cols; i++) {
        const a = base + ring * cols + i;
        index.push(a, a + 1, a + cols, a + 1, a + cols + 1, a + cols);
      }
    }
  };
  SIDES.forEach(([dx, dz], s) => {
    if (!open[s]) return;
    sheet(GROUND_SAMPLES, (i, ring) => {
      const d = REACH[ring] ?? 0;
      vertex(
        dx === 0 ? i : dx > 0 ? LAST : 0,
        dz === 0 ? i : dz > 0 ? LAST : 0,
        dx * d,
        dz * d,
        ring,
      );
    });
    const n = (s + 1) % 4;
    if (!open[n]) return;
    const [ex, ez] = SIDES[n] ?? [0, 0];
    const cx = dx + ex > 0 ? LAST : 0;
    const cz = dz + ez > 0 ? LAST : 0;
    sheet(REACH.length, (i, ring) => {
      const a = REACH[ring] ?? 0;
      const b = REACH[i] ?? 0;
      vertex(cx, cz, dx * a + ex * b, dz * a + ez * b, Math.max(i, ring));
    });
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute(
    'normal',
    new THREE.Float32BufferAttribute(
      position.map((_, i) => (i % 3 === 1 ? 1 : 0)),
      3,
    ),
  );
  g.setAttribute('color', new THREE.Float32BufferAttribute(color, 4));
  g.setIndex(index);
  g.computeBoundingSphere();
  return g;
}

export function createApronMaterial(): THREE.Material {
  const m = new THREE.MeshStandardMaterial({
    roughness: 1,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  m.name = 'world.apron';
  return m;
}
