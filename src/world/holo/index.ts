import * as THREE from 'three';
import type { Ctx } from '../../core/types';
import type { NeonUniforms } from '../../neon/glsl';
import { later } from '../../neon/lanes';
import { Cloud, type CloudData } from './cloud';
import { holoMaterial } from './material';
import { HOLO_PLACES, poseAt, type HoloPlace } from './places';

const REACH = 6000; // m

export interface WorldHolos {
  update(elapsed: number): void;
  dispose(): void;
}

// 바닥의 투사기 고리와 그 위로 오르는 빛
export function projector(r: number, top: number): CloudData {
  const c = new Cloud(3);
  for (const q of [1, 0.94, 0.86])
    c.ring([0, 0, 0], r * q, 420, { color: 'neonCyan', gain: 1.4 }, 'flat');
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    const [x, z] = [Math.cos(a) * r, Math.sin(a) * r];
    c.line(
      [
        [x, 0, z],
        [x * 0.96, top, z * 0.96],
      ],
      40,
      { color: 'neonCyan', gain: 0.35 },
    );
  }
  return c.done();
}

function* build(): Generator<
  void,
  { place: HoloPlace; data: CloudData; base: CloudData | null }[]
> {
  const out = [];
  for (const place of HOLO_PLACES) {
    out.push({ place, data: place.build(), base: place.beam ? projector(place.beam, 14) : null });
    yield;
  }
  return out;
}

function points(d: CloudData, mat: THREE.Material): THREE.Points {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(d.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(d.normal, 3));
  g.setAttribute('aColor', new THREE.BufferAttribute(d.color, 3, true));
  g.setAttribute('aMove', new THREE.BufferAttribute(d.move, 4));
  g.computeBoundingSphere();
  if (g.boundingSphere) g.boundingSphere.radius += 12; // 움직임으로 나가는 만큼
  const p = new THREE.Points(g, mat);
  p.renderOrder = 3;
  return p;
}

export function createWorldHolos(
  ctx: Ctx,
  shared: NeonUniforms,
  groundAt: (x: number, z: number) => number,
): WorldHolos {
  const group = new THREE.Group();
  group.name = 'world.holos';
  const items: {
    place: HoloPlace;
    mesh: THREE.Points;
    base: THREE.Points | null;
    mat: THREE.ShaderMaterial;
  }[] = [];
  let disposed = false;
  void later(build()).then((list) => {
    if (disposed) return;
    for (const { place, data, base } of list) {
      const mat = holoMaterial(shared, place.point);
      const mesh = points(data, mat);
      mesh.name = `world.holo.${place.id}`;
      mesh.scale.setScalar(place.size);
      const ring = base ? points(base, mat) : null;
      group.add(mesh);
      if (ring) group.add(ring);
      items.push({ place, mesh, base: ring, mat });
    }
    ctx.scene.add(group);
  });
  return {
    update(elapsed) {
      const cam = ctx.camera.position;
      for (const { place, mesh, base, mat } of items) {
        const p = poseAt(place, elapsed);
        const y = groundAt(place.at.x, place.at.z);
        mesh.position.set(p.x, y + place.lift, p.z);
        mesh.rotation.y = place.watch ? Math.atan2(cam.x - p.x, cam.z - p.z) : p.turn;
        mesh.visible = mesh.position.distanceTo(cam) < REACH;
        (mat.uniforms.uFade as THREE.IUniform<number>).value = p.fade;
        base?.position.set(p.x, y + 0.3, p.z);
      }
    },
    dispose() {
      disposed = true;
      ctx.scene.remove(group);
      for (const { mesh, base, mat } of items) {
        mesh.geometry.dispose();
        base?.geometry.dispose();
        mat.dispose();
      }
    },
  };
}
