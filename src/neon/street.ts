import * as THREE from 'three';
import { MATERIAL, NEON } from '../core/palette';
import { linearRgb } from '../core/color';
import { mergeParts as merge } from './geom';
import { buildEmissiveSolids, type SolidInstance } from './signs';
import { LAMP, type Pool, type StreetPlan } from './streetPlan';

// 위아래 마개 없는 육각 기둥(12)과 기둥에서 등기구 끝까지 넓어지는 사각 테이퍼 팔(마개 포함 10), 22 삼각형
export function lampBodyGeometry(): THREE.BufferGeometry {
  const pole = new THREE.CylinderGeometry(0.07, 0.1, LAMP.height, 6, 1, true)
    .translate(0, LAMP.height / 2, 0)
    .toNonIndexed();
  pole.deleteAttribute('uv');
  const h = LAMP.height;
  const x1 = LAMP.arm + 0.55;
  const ring = (x: number, w: number, top: number, bottom: number): THREE.Vector3[] => [
    new THREE.Vector3(x, bottom, w),
    new THREE.Vector3(x, top, w),
    new THREE.Vector3(x, top, -w),
    new THREE.Vector3(x, bottom, -w),
  ];
  const a = ring(0, 0.05, h - 0.05, h - 0.15); // 기둥 안에 묻히는 시작 단면
  const b = ring(x1, 0.25, h - 0.08, h - 0.36); // 등기구 끝: 렌즈(폭 0.38 m, 팔 끝 0.55 m 안)를 덮는 크기
  const pos: number[] = [];
  const quad = (p: THREE.Vector3, q: THREE.Vector3, r: THREE.Vector3, t: THREE.Vector3): void => {
    for (const v of [p, q, r, p, r, t]) pos.push(v.x, v.y, v.z);
  };
  for (let k = 0; k < 4; k++) {
    const k1 = (k + 1) % 4;
    quad(
      a[k] as THREE.Vector3,
      b[k] as THREE.Vector3,
      b[k1] as THREE.Vector3,
      a[k1] as THREE.Vector3,
    );
  }
  quad(b[0] as THREE.Vector3, b[3] as THREE.Vector3, b[2] as THREE.Vector3, b[1] as THREE.Vector3);
  const arm = new THREE.BufferGeometry();
  arm.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  arm.computeVertexNormals();
  return merge([pole, arm]);
}

// 뒷벽은 비운다. 창살, 벤치 널, 안내 화면은 buildings/streetFurniture.ts의 busStopNear가 가까이서만 붙인다
function shelterGeometry(): THREE.BufferGeometry {
  return merge([
    new THREE.BoxGeometry(4.2, 0.1, 1.7).translate(0, 2.56, 0.1),
    new THREE.BoxGeometry(0.08, 2.5, 0.08).translate(-1.9, 1.25, 0.85),
    new THREE.BoxGeometry(0.08, 2.5, 0.08).translate(1.9, 1.25, 0.85),
    new THREE.BoxGeometry(3.8, 0.62, 0.04).translate(0, 0.67, 0.87),
    new THREE.BoxGeometry(2.6, 0.06, 0.45).translate(0, 0.5, 0.55),
    new THREE.BoxGeometry(0.15, 2.2, 1.3).translate(2.1, 1.25, 0.2),
  ]);
}

function stallBodyGeometry(): THREE.BufferGeometry {
  return merge([
    new THREE.BoxGeometry(2.6, 0.9, 0.8).translate(0, 0.45, 0.4),
    new THREE.BoxGeometry(1.6, 0.06, 0.7).translate(0, 0.72, -1.6),
    new THREE.CylinderGeometry(0.18, 0.18, 0.45, 6).translate(-0.6, 0.22, -2.2),
    new THREE.CylinderGeometry(0.18, 0.18, 0.45, 6).translate(0.6, 0.22, -2.2),
  ]);
}

function tentGeometry(): THREE.BufferGeometry {
  // 차도 쪽(-z)은 열어 안이 보이게 한다. 가까운 속 모습은 buildings/streetStalls.ts
  const back = new THREE.BoxGeometry(3, 1.9, 0.04).translate(0, 0.95, 1.18);
  const sides = [-1.48, 1.48].map((x) =>
    new THREE.BoxGeometry(0.04, 1.9, 2.4).translate(x, 0.95, 0),
  );
  const valance = new THREE.BoxGeometry(3, 0.32, 0.04).translate(0, 1.74, -1.18);
  const roof = new THREE.CylinderGeometry(1, 1, 3.1, 3, 1)
    .rotateZ(Math.PI / 2)
    .rotateX(-Math.PI / 2)
    .scale(1, 0.28, 1.5)
    .translate(0, 2.04, 0); // 용마루 2.32 m, 처마 1.9 m
  return merge([back, ...sides, valance, roof]);
}

export interface StreetMeshes {
  group: THREE.Group;
  extraPoles(capacity: number): (mats: readonly THREE.Matrix4[]) => void; // 나중에 오는 기둥(신호등)을 같은 인스턴스 메시 뒤쪽 칸에 쓴다: 드로콜 +0
  dispose(): void;
}

function instancedBody(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  mats: THREE.Matrix4[],
  name: string,
  capacity = mats.length,
): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, capacity));
  mats.forEach((m, i) => mesh.setMatrixAt(i, m));
  mesh.count = mats.length;
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
  mesh.name = name;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  return mesh;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
function trs(
  x: number,
  y: number,
  z: number,
  yaw: number,
  sx: number,
  sy = sx,
  sz = sx,
): THREE.Matrix4 {
  return _m.clone().compose(_p.set(x, y, z), _q.setFromAxisAngle(UP, yaw), _s.set(sx, sy, sz));
}

export function poolColor(p: Pool): [number, number, number] {
  if (p.color === 'core') return linearRgb(MATERIAL.streetLightCore, p.strength);
  if (p.color === 'sodium') return linearRgb(MATERIAL.streetLightSodium, p.strength);
  return linearRgb(NEON[p.color].hex, p.strength);
}

const POLE_GREY = 0x454b50;

export function buildStreet(plan: StreetPlan, solidMat: THREE.ShaderMaterial): StreetMeshes {
  const group = new THREE.Group();
  group.name = 'neon-street';
  const disposables: { dispose(): void }[] = [];
  const metal = new THREE.MeshStandardMaterial({
    color: POLE_GREY, // 낮에 새까만 막대로 보이지 않게 구조재 색보다 밝다
    metalness: 0.45,
    roughness: 0.5,
  });
  disposables.push(metal);

  const lampGeo = lampBodyGeometry();
  const lampBodies = instancedBody(
    lampGeo,
    metal,
    plan.lamps.map((l) => trs(l.x, l.y, l.z, l.yaw, l.scale)),
    'street-light-poles',
  );
  group.add(lampBodies);
  disposables.push(lampGeo);

  const poleGeo = new THREE.CylinderGeometry(0.09, 0.12, 1, 6).translate(0, 0.5, 0);
  const poleMats = plan.poles.map((p) => trs(p.x, p.y, p.z, 0, 1, p.h, 1));
  let poles = instancedBody(poleGeo, metal, poleMats, 'sign-poles');
  group.add(poles);
  disposables.push(poleGeo);

  const shelterGeo = shelterGeometry();
  group.add(
    instancedBody(
      shelterGeo,
      metal,
      plan.busStops.map((b) => trs(b.x, b.y, b.z, b.yaw, 1)),
      'bus-shelters',
    ),
  );
  const stallGeo = stallBodyGeometry();
  group.add(
    instancedBody(
      stallGeo,
      metal,
      plan.stalls.map((s) => trs(s.x, s.y, s.z, s.yaw, 1)),
      'stall-furniture',
    ),
  );
  disposables.push(shelterGeo, stallGeo);

  const heads: SolidInstance[] = [];
  for (const l of plan.lamps) {
    const hex = l.kind === 'core' ? MATERIAL.streetLightCore : MATERIAL.streetLightSodium;
    heads.push({
      x: l.hx,
      y: l.hy - 0.06 * l.scale,
      z: l.hz,
      sx: 1.0 * l.scale,
      sy: 0.08 * l.scale,
      sz: 0.38 * l.scale,
      rotY: l.yaw,
      color: linearRgb(hex, 3),
      anim: 0,
      seed: Math.floor(l.x * 13 + l.z * 7),
      zone: 0.1,
    });
  }
  for (const b of plan.busStops) {
    heads.push({
      x: b.x,
      y: b.y + 2.47,
      z: b.z,
      sx: 3.6,
      sy: 0.04,
      sz: 0.12,
      rotY: b.yaw,
      color: linearRgb(NEON.neonWhite.hex, 2.5),
      anim: 0,
      seed: 1,
      zone: 0.3,
    });
  }
  for (const s of plan.stalls) {
    for (const side of [-0.8, 0.8]) {
      const c = Math.cos(s.yaw);
      const sn = Math.sin(s.yaw);
      const lx = side;
      const lz = -1.0;
      heads.push({
        x: s.x + c * lx + sn * lz,
        y: s.y + 1.75,
        z: s.z - sn * lx + c * lz,
        sx: 0.14,
        sy: 0.16,
        sz: 0.14,
        rotY: s.yaw,
        color: linearRgb(MATERIAL.streetLightSodium, 6),
        anim: 0,
        seed: s.seed,
        zone: s.river ? 0.05 : 0.5,
      });
    }
  }
  const headGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  // 가로등 머리만 멀리서 흐리게(블룸 덩어리 방지). clone은 프로그램 공유
  const headMat = solidMat.clone();
  headMat.uniforms = { ...solidMat.uniforms, uFarDim: { value: 1 } };
  disposables.push(headMat);
  const headMesh = buildEmissiveSolids(headGeo, headMat, heads, 'street-lamp-heads');
  group.add(headMesh);
  disposables.push(headMesh.geometry);

  const tents: SolidInstance[] = plan.stalls.map((s) => ({
    x: s.x,
    y: s.y,
    z: s.z,
    sx: 1,
    sy: 1,
    sz: 1,
    rotY: s.yaw,
    color: linearRgb(NEON.neonOrange.hex, 0.9), // 이보다 밝으면 밤에 노란 덩어리로 날아간다
    anim: 0,
    seed: s.seed,
    zone: s.river ? 0.04 : 0.5,
  }));
  const tentMesh = buildEmissiveSolids(tentGeometry(), solidMat, tents, 'pojangmacha-tents');
  group.add(tentMesh);
  disposables.push(tentMesh.geometry);

  return {
    group,
    extraPoles(capacity) {
      const base = poleMats.length;
      const next = instancedBody(poleGeo, metal, poleMats, 'sign-poles', base + capacity);
      group.remove(poles);
      poles.dispose();
      poles = next;
      group.add(poles);
      return (mats) => {
        const n = Math.min(mats.length, capacity);
        for (let i = 0; i < n; i++) next.setMatrixAt(base + i, mats[i] as THREE.Matrix4);
        next.count = base + n;
        next.instanceMatrix.clearUpdateRanges();
        next.instanceMatrix.addUpdateRange(base * 16, n * 16);
        next.instanceMatrix.needsUpdate = true;
        next.computeBoundingSphere();
      };
    },
    dispose() {
      for (const d of disposables) d.dispose();
      for (const c of group.children) if (c instanceof THREE.InstancedMesh) c.dispose();
    },
  };
}
