import * as THREE from 'three';
import { GREENBELT_COLORS as GB } from '../core/palette';
import {
  ATLAS_PITCH,
  CANOPY_NIGHT,
  CLUMP_BOXES,
  TREE_STRIDE,
  type TreeFill,
} from './greenbeltFormat';
import type { Rim } from './rim';
import type { TreeAtlas } from './treeForms';

const SECTORS = 8; // 방위 부채꼴마다 따로 그려 거리 시점에서 등 뒤 나무를 컬링한다
const BLOB = CLUMP_BOXES.length; // 이 번호는 카드가 아니라 땅에 눕힌 발밑 그림자다

export interface TreeCards {
  group: THREE.Group;
  setNear(center: THREE.Vector3, radius: number): void; // 이 안의 카드는 숨긴다
  addBlobs(capacity: number): { data: Float32Array; commit(count: number): void };
  dispose(): void;
}

const lin = (hex: number): string => {
  const c = new THREE.Color().setHex(hex);
  return `vec3( ${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)} )`;
};

const COLS = CLUMP_BOXES.length;
const ROWS = ATLAS_PITCH.length;

const VERTEX_PARS = /* glsl */ `
#include <common>
attribute vec4 aSpot;
attribute vec4 aLook;
uniform vec4 uNear;
varying vec2 vCardUv;
varying vec3 vCardRight;
varying vec3 vCardUp;
varying vec3 vLeaf;
varying float vBlob;
vec2 clumpBox( float kind ) {
${CLUMP_BOXES.map((b, i) => `  if ( kind < ${i}.5 ) return vec2( ${b.size.toFixed(2)}, ${b.cy.toFixed(2)} );`).join('\n')}
  return vec2( 1.0, 0.0 );
}
vec3 leafOf( float kind ) {
  if ( kind < 1.5 || kind > 4.5 ) return ${lin(GB.tree)};
  if ( kind < 2.5 ) return mix( ${lin(GB.tree)}, ${lin(GB.conifer)}, 0.6 );
  return kind < 3.5 ? ${lin(GB.conifer)} : ${lin(GB.shrub)};
}
`;

// 카드는 늘 카메라를 본다. 인스턴스 행렬 대신 배열을 그대로 속성으로 읽는다
const VERTEX = /* glsl */ `
vec2 box = clumpBox( aSpot.w );
float size = box.x * aLook.x;
vec3 center = aSpot.xyz + vec3( 0.0, box.y * aLook.x, 0.0 );
vec3 toCam = normalize( cameraPosition - center );
vec3 right = normalize( vec3( toCam.z, 0.0, - toCam.x ) + vec3( 1e-5, 0.0, 0.0 ) );
vec3 up = cross( toCam, right );
float flip = fract( aLook.y * 7.0 ) < 0.5 ? -1.0 : 1.0;
vBlob = aSpot.w > ${BLOB}.0 - 0.5 ? 1.0 : 0.0;
vec3 world = center + ( right * position.x + up * position.y ) * size;
if ( vBlob > 0.5 ) {
  vec2 d = vec2( position.x, - position.y ) * aLook.x * 2.0;
  world = aSpot.xyz + vec3( d.x, dot( d, aLook.zw ) + 0.12, d.y );
}
float row = toCam.y > 0.5 ? 1.0 : 0.0;
vCardUv = vBlob > 0.5 ? position.xy * 2.0
  : vec2( ( aSpot.w + 0.5 + position.x * flip ) / ${COLS}.0, ( row + 0.5 + position.y ) / ${ROWS}.0 );
vCardRight = normalize( ( viewMatrix * vec4( right * flip, 0.0 ) ).xyz );
vCardUp = normalize( ( viewMatrix * vec4( up, 0.0 ) ).xyz );
vLeaf = leafOf( aSpot.w ) * ( 0.72 + 0.56 * aLook.y )
  * mix( vec3( 1.0 ), vec3( 1.28, 1.08, 0.72 ), fract( aLook.y * 13.0 ) * 0.7 );
transformed = world;
vec4 mvPosition = viewMatrix * vec4( world, 1.0 );
gl_Position = projectionMatrix * mvPosition;
if ( vBlob < 0.5 ) {
  // 내려다보면 카드 아래쪽이 땅속으로 들어간다. 깊이만 카메라 쪽으로 당긴다
  vec4 pulled = projectionMatrix * ( mvPosition - vec4( normalize( mvPosition.xyz ) * size * 0.4, 0.0 ) );
  if ( pulled.w > 0.1 ) gl_Position.z = pulled.z / pulled.w * gl_Position.w;
  if ( distance( aSpot.xyz, uNear.xyz ) < uNear.w ) gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 );
}
`;

const FRAGMENT_PARS = /* glsl */ `
#include <common>
${CANOPY_NIGHT}uniform sampler2D uTrees;
uniform vec3 uTreeFill;
uniform vec3 uTreeNight;
varying vec2 vCardUv;
varying vec3 vCardRight;
varying vec3 vCardUp;
varying vec3 vLeaf;
varying float vBlob;
float leafHash( vec2 p ) {
  return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 );
}
`;

const FRAGMENT_COLOR = /* glsl */ `
#include <color_fragment>
vec4 card = texture2D( uTrees, vCardUv );
if ( vBlob > 0.5 ) {
  // 잎 사이로 볕이 드는 얼룩으로 옅어진다
  vec2 q = vCardUv * 7.0;
  vec2 i = floor( q );
  vec2 e = smoothstep( 0.0, 1.0, fract( q ) );
  float spot = mix( mix( leafHash( i ), leafHash( i + vec2( 1.0, 0.0 ) ), e.x ),
    mix( leafHash( i + vec2( 0.0, 1.0 ) ), leafHash( i + 1.0 ), e.x ), e.y );
  if ( 1.05 - 1.1 * smoothstep( 0.35, 1.0, length( vCardUv ) ) < spot ) discard;
  diffuseColor.rgb = ${lin(GB.path)} * 0.35;
} else {
  vec2 px = fwidth( vCardUv ) * vec2( textureSize( uTrees, 0 ) );
  float lod = max( 0.0, log2( max( px.x, px.y ) ) );
  if ( card.a * ( 1.0 + 0.3 * lod ) < 0.5 ) discard; // 밉이 올라갈수록 옅어지는 만큼 되살린다
  diffuseColor.rgb = card.b < 0.08 ? ${lin(GB.bark)} : card.b < 0.17 ? ${lin(GB.path)} * 0.5 : vLeaf * ( 0.25 + 1.15 * card.b );
}
`;

const FRAGMENT_NORMAL = /* glsl */ `
#include <normal_fragment_begin>
if ( vBlob < 0.5 ) {
  vec2 n = card.rg * 2.0 - 1.0;
  vec3 toward = cross( vCardRight, vCardUp ) * sign( dot( cross( vCardRight, vCardUp ), vViewPosition ) );
  normal = normalize( vCardRight * n.x + vCardUp * n.y + toward * sqrt( max( 0.05, 1.0 - dot( n, n ) ) ) );
}
`;

const TREE_FILL = /* glsl */ `
#include <emissivemap_fragment>
totalEmissiveRadiance += diffuseColor.rgb * uTreeFill;
totalEmissiveRadiance += uTreeNight * ( vBlob > 0.5 ? 0.7 : canopyNight( normal, card.b ) );
`;

export function createTreeCards(
  trees: Float32Array,
  atlas: TreeAtlas,
  fill: TreeFill,
  rim?: Pick<Rim, 'patchShader'>,
): TreeCards {
  const group = new THREE.Group();
  group.name = 'greenbelt-trees';
  const tex = new THREE.DataTexture(atlas.data, atlas.width, atlas.height, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  const uNear = { value: new THREE.Vector4(0, 0, 0, 0) };
  const material = new THREE.MeshStandardMaterial({
    name: 'TreeCards',
    roughness: 0.95,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  material.onBeforeCompile = (shader) => {
    rim?.patchShader(shader); // 아래 치환보다 먼저 걸어야 카드의 세계 좌표를 읽는다
    shader.uniforms.uTrees = { value: tex };
    shader.uniforms.uNear = uNear;
    shader.uniforms.uTreeFill = { value: fill.sky };
    shader.uniforms.uTreeNight = { value: fill.night };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', VERTEX_PARS)
      .replace('#include <project_vertex>', VERTEX);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', FRAGMENT_PARS)
      .replace('#include <color_fragment>', FRAGMENT_COLOR)
      .replace('#include <normal_fragment_begin>', FRAGMENT_NORMAL)
      .replace('#include <emissivemap_fragment>', TREE_FILL);
  };
  material.customProgramCacheKey = () => 'hangang-tree-cards-v3';

  const quad = new THREE.PlaneGeometry(1, 1);
  const geos: THREE.BufferGeometry[] = [quad];
  const mesh = (
    array: Float32Array,
    name: string,
  ): { m: THREE.Mesh; b: THREE.InstancedInterleavedBuffer; g: THREE.InstancedBufferGeometry } => {
    const g = new THREE.InstancedBufferGeometry();
    g.index = quad.index;
    g.setAttribute('position', quad.getAttribute('position'));
    g.setAttribute('normal', quad.getAttribute('normal'));
    const b = new THREE.InstancedInterleavedBuffer(array, TREE_STRIDE);
    g.setAttribute('aSpot', new THREE.InterleavedBufferAttribute(b, 4, 0));
    g.setAttribute('aLook', new THREE.InterleavedBufferAttribute(b, 4, 4));
    g.instanceCount = array.length / TREE_STRIDE;
    geos.push(g);
    const m = new THREE.Mesh(g, material);
    m.name = name;
    m.matrixAutoUpdate = false;
    group.add(m);
    return { m, b, g };
  };

  const sectors: number[][] = Array.from({ length: SECTORS }, () => []);
  for (let k = 0; k < trees.length; k += TREE_STRIDE) {
    const a = Math.atan2(trees[k + 2] ?? 0, trees[k] ?? 0) + Math.PI;
    sectors[Math.min(SECTORS - 1, Math.floor((a / (Math.PI * 2)) * SECTORS))]?.push(k);
  }
  const p = new THREE.Vector3();
  sectors.forEach((ks, si) => {
    if (ks.length === 0) return;
    const array = new Float32Array(ks.length * TREE_STRIDE);
    const box = new THREE.Box3();
    ks.forEach((k, i) => {
      array.set(trees.subarray(k, k + TREE_STRIDE), i * TREE_STRIDE);
      box.expandByPoint(p.set(trees[k] ?? 0, trees[k + 1] ?? 0, trees[k + 2] ?? 0));
    });
    const { g } = mesh(array, `greenbelt-trees-${si}`);
    g.boundingSphere = box.expandByScalar(20).getBoundingSphere(new THREE.Sphere());
  });

  return {
    group,
    setNear(c, radius) {
      uNear.value.set(c.x, c.y, c.z, radius);
    },
    addBlobs(capacity) {
      const array = new Float32Array(capacity * TREE_STRIDE);
      const { m, b, g } = mesh(array, 'greenbelt-tree-shade');
      m.frustumCulled = false;
      b.setUsage(THREE.DynamicDrawUsage);
      g.instanceCount = 0;
      m.visible = false;
      return {
        data: array,
        commit(count) {
          g.instanceCount = count;
          m.visible = count > 0;
          b.needsUpdate = true;
        },
      };
    },
    dispose() {
      for (const g of geos) g.dispose();
      material.dispose();
      tex.dispose();
    },
  };
}

export const BLOB_KIND = BLOB;
