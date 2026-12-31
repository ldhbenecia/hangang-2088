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
const RECENTER = 4000; // m, 상자 묶음의 원점에서 이보다 멀어지면 옮긴다(float32의 정밀도)
const SLACK = 6; // m, 카메라가 이만큼 움직일 때마다 가까운 것을 다시 고른다

// 모델이 오기 전에도 쓰는 먼 상자. 크기(m), 원점에서 바닥까지, 모델 앞면의 평균색(sRGB)
interface Proxy {
  size: readonly [number, number, number];
  base: number;
  hex: number;
  layer: number;
}
const PROXIES: Record<keyof typeof PROPS, Proxy> = {
  aircon: { size: [0.76, 0.48, 0.32], base: -0.1, hex: 0x656361, layer: WALL.metalPanel },
  airconRusted: { size: [0.76, 0.48, 0.32], base: -0.1, hex: 0x635d59, layer: WALL.paintedRust },
  meterBox: { size: [0.9, 1.1, 0.4], base: -0.55, hex: 0x70735e, layer: WALL.paintedRust },
  ductBend: { size: [0.6, 0.5, 0.6], base: -0.18, hex: 0x95918b, layer: WALL.metalPanel },
  ductCap: { size: [0.56, 0.06, 0.42], base: -0.03, hex: 0xa69e99, layer: WALL.metalPanel },
  camera: { size: [0.11, 0.09, 0.36], base: -0.01, hex: 0x91908b, layer: 255 },
};

const VERT_PARS = /* glsl */ `
attribute float aLayer;
attribute vec4 iAt; // 묶음 원점 기준 자리, 밝기(선형)
attribute vec4 iTurn; // 벽 바깥 x, z, 크기, 층(음수면 aLayer)
attribute vec4 iBox; // 상자의 크기와 바닥. 모델은 1, 1, 1, 0
attribute vec4 iTint; // 색, 무늬의 자리
uniform float uReach; // m, 이 안은 모델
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
bool propIn = distance( ( modelMatrix * vec4( iAt.xyz, 1.0 ) ).xyz, cameraPosition ) < uReach;
float propOn = propIn == propModel ? 1.0 : 0.0;
vec3 transformed = iAt.xyz + propTurn( propP ) * iTurn.z * propOn;
vLayer = propModel ? aLayer : iTurn.w;
vWallP = uv * ( propModel ? vec2( 1.0 ) : iBox.xy ) * iTurn.z + iTint.w * vec2( 1.0, 0.618 );
vColor.rgb *= iTint.rgb * iAt.w;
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

const ATTRS = ['iAt', 'iTurn', 'iBox', 'iTint'] as const;
type Attr = (typeof ATTRS)[number];

interface Chunk {
  x: number; // 타일 원점
  z: number;
  props: Float32Array;
  boxes: Record<Attr, Float32Array> | null; // 상자의 속성. 상자 묶음의 원점이 옮겨지면 다시 만든다
}

// 무늬의 자리(m). 버퍼의 원점은 카메라를 따라 옮겨지므로 세계 좌표에서만 뽑는다
export const propSeat = (x: number, z: number): number => {
  const v = (x + z * 1.7) % 64;
  return v < 0 ? v + 64 : v;
};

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
    uReach: { value: 0 },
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
    for (const k of ATTRS)
      g.setAttribute(k, new THREE.InstancedBufferAttribute(new Float32Array(b.room * 4), 4));
  };
  const color = new THREE.Color();
  const tints = Object.values(PROXIES).map((p) => color.setHex(p.hex).toArray());
  const proxies = Object.values(PROXIES);

  const boxes = batch(boxGeometry(), 'world.props.far');
  let models: Batch[] = [];
  const chunks = new Map<string, Chunk>();
  const chosen = new THREE.Vector3(); // 모델을 마지막으로 고른 자리
  let reach = 45;
  let stale = true; // 상자를 다시 쓴다
  let choose = true; // 모델을 다시 고른다

  const write = (
    into: Record<Attr, Float32Array>,
    o: THREE.Vector3,
    i: number,
    c: Chunk,
    k: number,
    far: boolean,
  ): void => {
    const at = (n: number): number => c.props[k + n] as number;
    const kind = at(0);
    const p = proxies[kind] as Proxy;
    const [x, z] = [c.x + at(1), c.z + at(3)];
    const put = (name: Attr, a: number, b2: number, c2: number, d: number): void => {
      const to = into[name];
      to[i * 4] = a;
      to[i * 4 + 1] = b2;
      to[i * 4 + 2] = c2;
      to[i * 4 + 3] = d;
    };
    const t = tints[kind] as number[];
    const seat = propSeat(x, z);
    put('iAt', x - o.x, at(2) - o.y, z - o.z, at(7) ** 2.2);
    put('iTurn', at(4), at(5), at(6), far ? p.layer : -1);
    if (far) {
      put('iBox', p.size[0], p.size[1], p.size[2], p.base);
      put('iTint', t[0] as number, t[1] as number, t[2] as number, seat);
    } else {
      put('iBox', 1, 1, 1, 0);
      put('iTint', 1, 1, 1, seat);
    }
  };
  const show = (b: Batch, n: number): void => {
    b.mesh.visible = n > 0;
    b.mesh.geometry.instanceCount = n;
    if (n === 0) return;
    for (const k of ATTRS) {
      const a = b.mesh.geometry.getAttribute(k) as THREE.InstancedBufferAttribute;
      a.clearUpdateRanges();
      a.addUpdateRange(0, n * 4);
      a.needsUpdate = true;
    }
  };
  const place = (b: Batch, camera: THREE.Vector3): void => {
    b.mesh.position.copy(camera).round();
    b.mesh.updateMatrixWorld(true);
  };
  const arrays = (b: Batch): Record<Attr, Float32Array> => {
    const of = (k: Attr): Float32Array => b.mesh.geometry.getAttribute(k).array as Float32Array;
    return { iAt: of('iAt'), iTurn: of('iTurn'), iBox: of('iBox'), iTint: of('iTint') };
  };
  const boxesOf = (c: Chunk): Record<Attr, Float32Array> => {
    if (c.boxes) return c.boxes;
    const n = c.props.length / PROP_STRIDE;
    const make = (): Float32Array => new Float32Array(n * 4);
    c.boxes = { iAt: make(), iTurn: make(), iBox: make(), iTint: make() };
    for (let i = 0; i < n; i++) write(c.boxes, boxes.mesh.position, i, c, i * PROP_STRIDE, true);
    return c.boxes;
  };
  let placed = false;
  const fillBoxes = (camera: THREE.Vector3): void => {
    if (!placed || boxes.mesh.position.distanceTo(camera) > RECENTER) {
      placed = true;
      place(boxes, camera);
      for (const c of chunks.values()) c.boxes = null;
    }
    let total = 0;
    for (const c of chunks.values()) total += c.props.length / PROP_STRIDE;
    if (total > 0) {
      reserve(boxes, total);
      const to = arrays(boxes);
      let i = 0;
      for (const c of chunks.values()) {
        const from = boxesOf(c);
        for (const k of ATTRS) to[k].set(from[k], i * 4);
        i += c.props.length / PROP_STRIDE;
      }
    }
    show(boxes, total);
  };
  const chooseModels = (camera: THREE.Vector3): void => {
    chosen.copy(camera);
    const near = Array.from({ length: KINDS }, (): { c: Chunk; k: number }[] => []);
    const limit = (reach + SLACK) ** 2;
    for (const c of chunks.values())
      for (let k = 0; k < c.props.length; k += PROP_STRIDE) {
        const dx = c.x + (c.props[k + 1] as number) - camera.x;
        const dy = (c.props[k + 2] as number) - camera.y;
        const dz = c.z + (c.props[k + 3] as number) - camera.z;
        if (dx * dx + dy * dy + dz * dz < limit) near[c.props[k] as number]?.push({ c, k });
      }
    models.forEach((b, kind) => {
      const list = near[kind] ?? [];
      place(b, camera);
      if (list.length > 0) {
        reserve(b, list.length);
        const to = arrays(b);
        list.forEach(({ c, k }, n) => write(to, b.mesh.position, n, c, k, false));
      }
      show(b, list.length);
    });
  };

  return {
    group,
    material,
    set(id, x, z, props) {
      if (props?.length) chunks.set(id, { x, z, props, boxes: null });
      else if (!chunks.delete(id)) return;
      stale = true;
    },
    load(file) {
      const list = unpackProps(file);
      if (!list || list.length !== KINDS) return false;
      models = list.map((m, i) => batch(modelGeometry(m), `world.props.${i}`));
      choose = true;
      return true;
    },
    setReach(m) {
      reach = m;
      choose = true;
    },
    update(camera, env) {
      if (stale) fillBoxes(camera);
      if (models.length > 0 && (stale || choose || chosen.distanceTo(camera) > SLACK - 1)) {
        chooseModels(camera);
        choose = false;
      }
      stale = false;
      shared.uReach.value = models.length > 0 ? reach : 0;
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
