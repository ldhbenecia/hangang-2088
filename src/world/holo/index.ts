import * as THREE from 'three';
import type { Ctx } from '../../core/types';
import type { NeonUniforms } from '../../neon/glsl';
import { later } from '../../neon/lanes';
import { Cloud, type CloudData } from './cloud';
import { holoMaterial } from './material';
import { HOLO_PLACES, poseAt, type HoloPlace } from './places';

const SHRINK = 0.95;
const REACH = 6000; // m

export interface WorldHolos {
  update(elapsed: number): void;
  dispose(): void;
}

// 바닥의 투사기 고리와 그 위로 오르는 빛
export function projector(r: number, top: number): CloudData {
  const c = new Cloud(3, 0.3);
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

// 깊이만 적는 몸통. 제 뒤쪽과 뒤에 선 홀로그램의 점을 가려 입체로 읽히게 한다
function occluder(
  d: CloudData,
  ball: THREE.BufferGeometry,
  mat: THREE.Material,
): THREE.InstancedMesh {
  const n = d.solids.length / 6;
  const mesh = new THREE.InstancedMesh(ball, mat, Math.max(1, n));
  const m = new THREE.Matrix4();
  for (let i = 0; i < n; i++) {
    const [x = 0, y = 0, z = 0, a = 0, b = 0, c = 0] = d.solids.subarray(i * 6, i * 6 + 6);
    m.makeScale(a * SHRINK, b * SHRINK, c * SHRINK).setPosition(x, y, z);
    mesh.setMatrixAt(i, m);
  }
  mesh.count = n;
  mesh.renderOrder = 2.5;
  return mesh;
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
  const ball = new THREE.IcosahedronGeometry(1, 3);
  const depth = new THREE.MeshBasicMaterial({ colorWrite: false, transparent: true });
  const bodies: THREE.InstancedMesh[] = [];
  let disposed = false;
  let begun = false;
  const begin = async (): Promise<void> => {
    const list = await later(build());
    if (disposed) return;
    for (const { place, data, base } of list) {
      const mat = holoMaterial(shared, place.point);
      const mesh = points(data, mat);
      mesh.name = `world.holo.${place.id}`;
      mesh.scale.setScalar(place.size);
      const ring = base ? points(base, mat) : null;
      group.add(mesh);
      if (data.solids.length > 0) {
        const body = occluder(data, ball, depth);
        bodies.push(body);
        mesh.add(body);
      }
      if (ring) group.add(ring);
      items.push({ place, mesh, base: ring, mat });
    }
    ctx.scene.add(group);
  };
  return {
    update(elapsed) {
      // 화면이 켜진 뒤에 만들기 시작한다. 부팅과 다투지 않게 한다
      if (!begun && ctx.env.powerOn >= 1) {
        begun = true;
        void begin();
      }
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
      for (const b of bodies) b.dispose();
      ball.dispose();
      depth.dispose();
      for (const { mesh, base, mat } of items) {
        mesh.geometry.dispose();
        base?.geometry.dispose();
        mat.dispose();
      }
    },
  };
}
