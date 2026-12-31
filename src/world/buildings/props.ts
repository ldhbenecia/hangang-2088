import * as THREE from 'three';
import { fillColorOrNight } from '../../core/color';
import type { Env } from '../../core/types';
import { materialGlsl } from '../../materials/glsl';
import { WALL } from '../../materials/layers';
import { PROPS, unpackProps, type PropMesh } from '../../materials/props';
import { bindMaterial, type MaterialUniforms } from '../../materials/uniforms';
import { PROP_STRIDE } from './types';

// 벽 설비: 멀면 상자, 가까우면 모델. 바뀌는 거리는 인스턴스의 원점으로 재서 둘이 같은 순간에 바뀐다
export interface PropLayer {
  readonly group: THREE.Group;
  readonly material: THREE.MeshStandardMaterial;
  set(id: string, x: number, z: number, props: Float32Array | null): void; // 조각의 id와 타일 원점
  load(file: Uint8Array): boolean;
  setReach(m: number): void; // 모델로 그리는 거리
  update(camera: THREE.Vector3, env: Env): void;
  dispose(): void;
}

const KINDS = Object.keys(PROPS).length;
const SLACK = 6; // m, 카메라가 이만큼 움직일 때마다 가까운 것을 다시 고른다

// 모델이 오기 전에도 쓰는 먼 상자. 크기(m), 원점에서 바닥까지, 색(sRGB)
interface Proxy {
  size: readonly [number, number, number];
  base: number;
  hex: number;
  layer: number;
}
const PROXIES: Record<keyof typeof PROPS, Proxy> = {
  aircon: { size: [0.76, 0.48, 0.32], base: -0.1, hex: 0x8c8a84, layer: WALL.metalPanel },
  airconRusted: { size: [0.76, 0.48, 0.32], base: -0.1, hex: 0x7c6458, layer: WALL.paintedRust },
  meterBox: { size: [0.9, 1.1, 0.4], base: -0.55, hex: 0x6c7058, layer: WALL.paintedRust },
  ductBend: { size: [0.6, 0.5, 0.6], base: -0.18, hex: 0x8e8880, layer: WALL.metalPanel },
  ductCap: { size: [0.56, 0.06, 0.42], base: -0.03, hex: 0x8a8078, layer: WALL.metalPanel },
  camera: { size: [0.11, 0.09, 0.36], base: -0.01, hex: 0x9a9c98, layer: 255 },
};

const VERT_PARS = /* glsl */ `
attribute float aLayer;
attribute vec4 iAt; // 묶음 원점 기준 자리, 밝기(선형)
attribute vec4 iTurn; // 벽 바깥 x, z, 크기, 층(음수면 aLayer)
attribute vec4 iBox; // 상자의 크기와 바닥. 모델은 1, 1, 1, 0
attribute vec3 iTint;
uniform vec4 uSwap; // 카메라(묶음 원점 기준), 바뀌는 거리
flat varying float vLayer;
varying vec2 vWallP;
vec3 propTurn( vec3 p ) { return vec3( p.x * iTurn.y + p.z * iTurn.x, p.y, p.z * iTurn.y - p.x * iTurn.x ); }
`;
const VERT_NORMAL = /* glsl */ `
#include <beginnormal_vertex>
objectNormal = propTurn( objectNormal );
`;
const VERT_MAIN = /* glsl */ `
vec3 propP = position * iBox.xyz + vec3( 0.0, iBox.w, 0.0 );
bool propModel = iTurn.w < 0.0;
bool propIn = distance( iAt.xyz, uSwap.xyz ) < uSwap.w;
float propOn = propIn == propModel ? 1.0 : 0.0;
vec3 transformed = iAt.xyz + propTurn( propP ) * iTurn.z * propOn;
vLayer = propModel ? aLayer : iTurn.w;
vWallP = uv * ( propModel ? vec2( 1.0 ) : iBox.xy ) * iTurn.z + iAt.xz;
vColor.rgb *= iTint * iAt.w;
`;
const FRAG_PARS = /* glsl */ `
flat varying float vLayer;
varying vec2 vWallP;
uniform vec3 uFillColor;
uniform vec3 uSkyFill;
uniform float uPower;
`;
const FRAG_ROUGH = /* glsl */ `
#include <roughnessmap_fragment>
vec2 propDx = dFdx( vWallP );
vec2 propDy = dFdy( vWallP );
if ( vLayer < 200.0 ) {
  WallSurface propS = wallSurface( int( vLayer + 0.5 ), vWallP, propDx, propDy );
  diffuseColor.rgb *= propS.tint;
  roughnessFactor = clamp( roughnessFactor + propS.rough, 0.05, 1.0 );
}
`;
const FRAG_EMIT = /* glsl */ `
#include <emissivemap_fragment>
totalEmissiveRadiance += ( uFillColor * 0.8 + diffuseColor.rgb * uSkyFill ) * uPower;
`;

type Attr = 'iAt' | 'iTurn' | 'iBox' | 'iTint';
const SIZES: Record<Attr, number> = { iAt: 4, iTurn: 4, iBox: 4, iTint: 3 };

interface Batch {
  mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.MeshStandardMaterial>;
  room: number;
}

function modelGeometry(m: PropMesh): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry();
  const mm = (a: Int16Array): Float32Array<ArrayBuffer> => Float32Array.from(a, (v) => v / 1000);
  const color = new THREE.Color();
  const rgb = new Float32Array(m.color.length);
  for (let i = 0; i < rgb.length; i += 3)
    color
      .setRGB(
        (m.color[i] ?? 0) / 255,
        (m.color[i + 1] ?? 0) / 255,
        (m.color[i + 2] ?? 0) / 255,
        THREE.SRGBColorSpace,
      )
      .toArray(rgb, i);
  g.setAttribute('position', new THREE.BufferAttribute(mm(m.position), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(mm(m.uv), 2));
  g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(m.normal), 3, true));
  g.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
  g.setAttribute('aLayer', new THREE.Float32BufferAttribute(m.layer, 1));
  g.setIndex(new THREE.BufferAttribute(new Uint16Array(m.index), 1));
  return g;
}

// 바닥이 원점이고 뒷면(-z)이 벽에 닿는 1 m 상자
function boxGeometry(): THREE.InstancedBufferGeometry {
  const b = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0.5);
  const g = new THREE.InstancedBufferGeometry();
  g.setIndex(b.getIndex());
  for (const k of ['position', 'normal', 'uv'] as const) g.setAttribute(k, b.getAttribute(k));
  const n = b.getAttribute('position').count;
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
  g.setAttribute('aLayer', new THREE.BufferAttribute(new Float32Array(n).fill(255), 1));
  b.dispose();
  return g;
}

export function createPropLayer(walls: MaterialUniforms): PropLayer {
  const group = new THREE.Group();
  group.name = 'world.props';
  const shared = {
    uFillColor: { value: new THREE.Color() },
    uSkyFill: { value: new THREE.Color() },
    uPower: { value: 1 },
    uSwap: { value: new THREE.Vector4() },
  };
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 });
  material.onBeforeCompile = (shader) => {
    bindMaterial('wall', walls, shader.uniforms);
    Object.assign(shader.uniforms, shared);
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', `${VERT_PARS}\nvoid main() {`)
      .replace('#include <beginnormal_vertex>', VERT_NORMAL)
      .replace('#include <begin_vertex>', VERT_MAIN);
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', `${FRAG_PARS}${materialGlsl('wall')}\nvoid main() {`)
      .replace('#include <roughnessmap_fragment>', FRAG_ROUGH)
      .replace('#include <emissivemap_fragment>', FRAG_EMIT);
  };
  material.customProgramCacheKey = () => 'world-props';

  const batch = (g: THREE.InstancedBufferGeometry, name: string): Batch => {
    g.instanceCount = 0;
    const mesh = new THREE.Mesh(g, material);
    mesh.name = name;
    mesh.frustumCulled = false; // 인스턴스가 카메라 둘레에 퍼져 있다
    mesh.receiveShadow = true;
    mesh.visible = false;
    group.add(mesh);
    return { mesh, room: 0 };
  };
  const reserve = (b: Batch, n: number): void => {
    if (n <= b.room) return;
    b.room = Math.ceil(n * 1.4) + 32;
    const g = b.mesh.geometry;
    g.dispose(); // 옛 인스턴스 버퍼를 놓는다. 나머지는 다음에 그릴 때 다시 올라간다
    for (const k of Object.keys(SIZES) as Attr[])
      g.setAttribute(
        k,
        new THREE.InstancedBufferAttribute(new Float32Array(b.room * SIZES[k]), SIZES[k]),
      );
  };
  const color = new THREE.Color();
  const tints = Object.values(PROXIES).map((p) => color.setHex(p.hex).toArray());
  const proxies = Object.values(PROXIES);

  const boxes = batch(boxGeometry(), 'world.props.far');
  let models: Batch[] = [];
  const chunks = new Map<string, { x: number; z: number; props: Float32Array }>();
  const origin = new THREE.Vector3(NaN, 0, NaN);
  let reach = 45;
  let dirty = true;

  const write = (
    b: Batch,
    i: number,
    c: { x: number; z: number; props: Float32Array },
    k: number,
    far: boolean,
  ): void => {
    const at = (n: number): number => c.props[k + n] as number;
    const kind = at(0);
    const p = proxies[kind] as Proxy;
    const put = (name: Attr, v: readonly number[]): void => {
      (b.mesh.geometry.getAttribute(name).array as Float32Array).set(v, i * SIZES[name]);
    };
    put('iAt', [c.x + at(1) - origin.x, at(2) - origin.y, c.z + at(3) - origin.z, at(7) ** 2.2]);
    put('iTurn', [at(4), at(5), at(6), far ? p.layer : -1]);
    put('iBox', far ? [...p.size, p.base] : [1, 1, 1, 0]);
    put('iTint', far ? (tints[kind] as number[]) : [1, 1, 1]);
  };
  const show = (b: Batch, n: number): void => {
    b.mesh.visible = n > 0;
    b.mesh.geometry.instanceCount = n;
    for (const k of Object.keys(SIZES) as Attr[]) {
      const a = b.mesh.geometry.getAttribute(k) as THREE.InstancedBufferAttribute | undefined;
      if (!a) continue;
      a.clearUpdateRanges();
      a.addUpdateRange(0, n * SIZES[k]);
      a.needsUpdate = true;
    }
  };
  const fill = (camera: THREE.Vector3): void => {
    origin.copy(camera).round();
    group.position.copy(origin);
    group.updateMatrixWorld(true);
    const far = [...chunks.values()].reduce((n, c) => n + c.props.length / PROP_STRIDE, 0);
    reserve(boxes, far);
    const near: { c: { x: number; z: number; props: Float32Array }; k: number }[][] = Array.from(
      { length: KINDS },
      () => [],
    );
    const limit = (reach + SLACK) ** 2;
    let i = 0;
    for (const c of chunks.values())
      for (let k = 0; k < c.props.length; k += PROP_STRIDE) {
        write(boxes, i++, c, k, true);
        if (models.length === 0) continue;
        const dx = c.x + (c.props[k + 1] as number) - camera.x;
        const dy = (c.props[k + 2] as number) - camera.y;
        const dz = c.z + (c.props[k + 3] as number) - camera.z;
        if (dx * dx + dy * dy + dz * dz < limit) near[c.props[k] as number]?.push({ c, k });
      }
    show(boxes, i);
    models.forEach((b, kind) => {
      const list = near[kind] ?? [];
      reserve(b, list.length);
      list.forEach(({ c, k }, n) => write(b, n, c, k, false));
      show(b, list.length);
    });
  };

  return {
    group,
    material,
    set(id, x, z, props) {
      if (props?.length) chunks.set(id, { x, z, props });
      else if (!chunks.delete(id)) return;
      dirty = true;
    },
    load(file) {
      const list = unpackProps(file);
      if (!list || list.length !== KINDS) return false;
      models = list.map((m, i) => batch(modelGeometry(m), `world.props.${i}`));
      dirty = true;
      return true;
    },
    setReach(m) {
      reach = m;
      dirty = true;
    },
    update(camera, env) {
      if (dirty || !(origin.distanceTo(camera) < SLACK - 1)) {
        dirty = false;
        fill(camera);
      }
      const s = shared.uSwap.value;
      s.set(
        camera.x - origin.x,
        camera.y - origin.y,
        camera.z - origin.z,
        models.length > 0 ? reach : 0,
      );
      fillColorOrNight(env, shared.uFillColor.value);
      if (env.surfaceFill) shared.uSkyFill.value.copy(env.surfaceFill);
      else shared.uSkyFill.value.setRGB(0, 0, 0);
      shared.uPower.value = env.powerOn;
    },
    dispose() {
      for (const b of [boxes, ...models]) b.mesh.geometry.dispose();
      material.dispose();
      group.removeFromParent();
    },
  };
}
