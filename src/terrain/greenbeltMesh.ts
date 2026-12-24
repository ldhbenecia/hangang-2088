import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { fillColorOrNight } from '../core/color';
import { GREENBELT_COLORS } from '../core/palette';
import type { Env } from '../core/types';
import type { GreenbeltData } from './greenbelt';
import { CANOPY_NIGHT, PYLON_STRIDE, type Plants, type TreeFill } from './greenbeltFormat';
import { RIM_WORLD, type Rim } from './rim';
import type { FarmMesh } from './farmMesh';
import type { GreenbeltTrees } from './treesNear';

const PYLON_H = 46; // m
const ARMS = [
  { y: 0.78, half: 7 },
  { y: 0.9, half: 5 },
] as const;
const SAG = 5; // m, 전선 가운데 처짐

// aLeaf가 없는 지오메트리(송전탑, 전선)는 0으로 읽혀 그대로 지나간다. 음수는 밤에 켜지는 불빛 세기다
const LEAF_VERTEX = /* glsl */ `
attribute float aLeaf;
varying float vLeaf;
varying vec3 vLeafAt;
`;

const LEAF_PARS = /* glsl */ `
uniform vec3 uGreenFill;
uniform vec3 uGreenNight;
uniform float uFarmNight;
${CANOPY_NIGHT}varying float vLeaf;
varying vec3 vLeafAt;
float leafHash( vec3 p ) {
  p = fract( p * vec3( 0.1031, 0.1030, 0.0973 ) );
  p += dot( p, p.yxz + 33.33 );
  return fract( ( p.x + p.y ) * p.z );
}
float leafNoise( vec3 p ) {
  vec3 i = floor( p );
  vec3 f = smoothstep( 0.0, 1.0, fract( p ) );
  vec4 a = vec4( leafHash( i ), leafHash( i + vec3( 1, 0, 0 ) ), leafHash( i + vec3( 0, 1, 0 ) ), leafHash( i + vec3( 1, 1, 0 ) ) );
  i.z += 1.0;
  vec4 b = vec4( leafHash( i ), leafHash( i + vec3( 1, 0, 0 ) ), leafHash( i + vec3( 0, 1, 0 ) ), leafHash( i + vec3( 1, 1, 0 ) ) );
  vec4 m = mix( a, b, f.z );
  return mix( mix( m.x, m.y, f.x ), mix( m.z, m.w, f.x ), f.y );
}
`;

// 매끈한 덩어리를 잎 뭉치로: 밝기 얼룩, 흩어진 법선, 해진 가장자리
const LEAF_NORMAL = /* glsl */ `
#include <normal_fragment_begin>
float tuft = 0.5;
if ( vLeaf > 0.5 ) {
  tuft = leafNoise( vLeafAt * 1.7 );
  float leaf = leafNoise( vLeafAt * 5.5 );
  float rim = dot( normal, normalize( vViewPosition ) );
  if ( rim + ( tuft * 0.55 + leaf * 0.45 - 0.5 ) * 1.1 < 0.2 ) discard;
  diffuseColor.rgb *= ( 0.45 + 0.75 * tuft ) * ( 0.6 + 0.75 * leaf );
  normal = normalize( normal + ( vec3( leaf, tuft, leafNoise( vLeafAt * 5.5 + 40.0 ) ) - 0.5 ) * 1.1 );
}
`;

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

// 같은 재질을 나눠 쓰므로 모든 지오메트리에 색 속성이 있어야 한다. 높이 0..1에 따라 low..high
function shadeByHeight(g: THREE.BufferGeometry, low: number, high: number): THREE.BufferGeometry {
  const p = g.getAttribute('position');
  const col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const v = low + (high - low) * Math.min(1, Math.max(0, p.getY(i)));
    col.fill(v, i * 3, i * 3 + 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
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
  update(camera: THREE.Vector3, env: Env): void;
  dispose(): void;
}

// 가까운 나무와 송전탑, 전선은 같은 재질이다. 먼 나무는 카드 재질을 따로 쓴다
export function createGreenbeltMesh(
  data: Pick<GreenbeltData, 'pylons'>,
  plantData: () => Promise<Plants | null>,
  rim?: Pick<Rim, 'patchShader'>, // 지면과 함께 먼 안개색으로 묻히게 한다
): GreenbeltMesh {
  const group = new THREE.Group();
  group.name = 'greenbelt';
  const material = new THREE.MeshStandardMaterial({
    name: 'Greenbelt',
    roughness: 0.92,
    metalness: 0,
    vertexColors: true,
  });
  const geos: THREE.BufferGeometry[] = [];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  const color = new THREE.Color();
  const up = new THREE.Vector3(0, 1, 0);

  const fill: TreeFill = { sky: new THREE.Color(0, 0, 0), night: new THREE.Color(0, 0, 0) }; // 지면처럼 그늘과 밤에도 하늘빛이 든다
  const night = { value: 0 }; // 농가 창과 생육등
  material.onBeforeCompile = (shader) => {
    rim?.patchShader(shader);
    shader.uniforms.uGreenFill = { value: fill.sky };
    shader.uniforms.uGreenNight = { value: fill.night };
    shader.uniforms.uFarmNight = night;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${LEAF_VERTEX}`)
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
vLeaf = aLeaf;
vLeafAt = transformed;
#ifdef USE_INSTANCING
vLeafAt = ( instanceMatrix * vec4( transformed, 1.0 ) ).xyz;
#endif`,
      )
      .replace(RIM_WORLD, 'vRimWorld = vLeafAt;'); // rim은 인스턴스 행렬을 모른다
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${LEAF_PARS}`)
      .replace('#include <normal_fragment_begin>', LEAF_NORMAL)
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * uGreenFill + uGreenNight * ( vLeaf > 0.5 ? canopyNight( normal, tuft ) : 1.0 );\ntotalEmissiveRadiance += vec3( 1.0, 0.82, 0.58 ) * max( -vLeaf, 0.0 ) * uFarmNight * ( 0.25 + diffuseColor.rgb );',
      );
  };
  material.customProgramCacheKey = () => 'hangang-greenbelt-v5';
  let trees: GreenbeltTrees | null = null;
  let farm: FarmMesh | null = null;
  let disposed = false;
  let updates = 0;
  // 한쪽 청크가 실패해도 다른 쪽은 뜨게 따로 부른다
  const loadFarm = async (data: Promise<Plants | null>): Promise<void> => {
    const [spots, f] = await Promise.all([data, import('./farmMesh')]);
    if (disposed || !spots) return;
    farm = f.createFarmMesh(spots.farm, material);
    group.add(farm.group);
  };
  const loadTrees = async (data: Promise<Plants | null>): Promise<void> => {
    const spots = await data;
    const m = await import('./treesNear');
    const atlas = await m.loadTreeAtlas();
    if (disposed || !spots) return;
    trees = m.createGreenbeltTrees(spots.trees, atlas, material, fill, rim);
    group.add(trees.group);
  };

  const lines = towersOf(data.pylons);
  const towers = lines.flat();
  if (towers.length > 0) {
    const pylon = shadeByHeight(pylonGeometry(), 1, 1);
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
      shadeByHeight(wires, 1, 1);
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
    update(camera, env) {
      if (env.surfaceFill) fill.sky.copy(env.surfaceFill);
      fillColorOrNight(env, fill.night);
      updates++;
      if (updates === 2) {
        const data = plantData(); // 첫 프레임을 늦추지 않게 그 뒤에 부른다. 없어도 숲 바닥은 그대로
        loadTrees(data).catch(() => undefined);
        loadFarm(data).catch(() => undefined);
      }
      night.value = env.nightFactor;
      trees?.update(camera);
      farm?.update(camera);
    },
    dispose() {
      disposed = true;
      trees?.dispose();
      farm?.dispose();
      for (const o of group.children) if (o instanceof THREE.InstancedMesh) o.dispose();
      for (const g of geos) g.dispose();
      material.dispose();
    },
  };
}
