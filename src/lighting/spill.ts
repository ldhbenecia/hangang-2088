import * as THREE from 'three';
import type { Env } from '../core/types';
import {
  SPILL_CELLS,
  SPILL_SNAP,
  SPILL_SPAN,
  spillOrigin,
  splat,
  type SpillSource,
} from './spillField';

export interface Spill {
  set(key: string, sources: readonly SpillSource[]): void; // 타일이나 묶음마다 통째로 바꾼다
  remove(key: string): void;
  // 첫 컴파일 전에 부른다. where는 받을 자리를 고르는 GLSL 조건으로, 그 재질의 main 안 변수를 쓴다
  light(material: THREE.Material, kind: 'wall' | 'ground', where?: string): void;
  update(camera: THREE.Vector3, env: Env): void;
  dispose(): void;
}

const PER_FRAME = 400; // 한 프레임에 격자에 찍는 광원 수

const VERTEX_PARS = /* glsl */ `
varying vec3 vSpillP;
`;
const VERTEX_MAIN = /* glsl */ `
#include <project_vertex>
vSpillP = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
`;

const PARS = /* glsl */ `
varying vec3 vSpillP;
uniform highp sampler2D uSpill;
uniform vec4 uSpillAt; // xy 격자 원점, z 1/폭, w 세기
uniform float uSpillWet;
// p.y에서 받는 빛. soft는 높이 차이를 얼마나 봐주는지(m)
vec3 spillAt( vec3 p, float soft ) {
  vec2 uv = ( p.xz - uSpillAt.xy ) * uSpillAt.z;
  vec2 e = smoothstep( vec2( 0.0 ), vec2( 0.06 ), 0.5 - abs( uv - 0.5 ) );
  vec4 t = textureLod( uSpill, uv, 0.0 );
  float lum = dot( t.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
  if ( lum < 1e-4 ) return vec3( 0.0 );
  float dy = ( p.y - t.a / lum ) / soft;
  return t.rgb * ( e.x * e.y / ( 1.0 + dy * dy ) );
}
`;

const WALL = /* glsl */ `
if ( uSpillAt.w > 0.0 ) {
  vec3 spillN = inverseTransformDirection( normal, viewMatrix );
  totalEmissiveRadiance += diffuseColor.rgb * spillAt( vSpillP + vec3( spillN.x, 0.0, spillN.z ) * 2.5, 7.0 ) * uSpillAt.w;
}
`;

// 젖은 바닥은 시선이 튕겨 나가는 쪽을 몇 번 짚어, 간판 색이 보는 사람 쪽으로 길게 번지게 한다
const GROUND = /* glsl */ `
if ( uSpillAt.w > 0.0 ) {
  totalEmissiveRadiance += diffuseColor.rgb * spillAt( vSpillP, 12.0 ) * uSpillAt.w;
  vec3 spillV = vSpillP - cameraPosition;
  float spillL = length( spillV.xz );
  if ( uSpillWet > 0.0 && spillL > 0.1 && spillL < 220.0 ) {
    vec3 spillD = vec3( spillV.x, abs( spillV.y ), spillV.z ) / spillL;
    vec3 spillN = inverseTransformDirection( normal, viewMatrix );
    spillD.xz += spillN.xz * 0.6;
    vec3 streak = vec3( 0.0 );
    streak += spillAt( vSpillP + spillD * 5.0, 5.0 );
    streak += spillAt( vSpillP + spillD * 13.0, 7.0 );
    streak += spillAt( vSpillP + spillD * 28.0, 10.0 );
    float graze = pow( clamp( 1.0 - abs( spillV.y ) / length( spillV ), 0.0, 1.0 ), 3.0 );
    float gloss = 1.0 - smoothstep( 0.0, 1.0, roughnessFactor ); // 넓게 잡아 거칠기 얼룩이 그대로 드러나지 않게 한다
    totalEmissiveRadiance += streak * ( 0.02 + 0.16 * graze ) * gloss * uSpillWet * uSpillAt.w * ( 1.0 - smoothstep( 140.0, 220.0, spillL ) );
  }
}
`;

export function createSpill(): Spill {
  const groups = new Map<string, readonly SpillSource[]>();
  let work = new Float32Array(SPILL_CELLS * SPILL_CELLS * 4);
  const half = new Uint16Array(work.length);
  const texture = new THREE.DataTexture(
    half,
    SPILL_CELLS,
    SPILL_CELLS,
    THREE.RGBAFormat,
    THREE.HalfFloatType,
  );
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  const uniforms = {
    uSpill: { value: texture },
    uSpillAt: { value: new THREE.Vector4(0, 0, 1 / SPILL_SPAN, 0) },
    uSpillWet: { value: 0 },
  };
  let queue: SpillSource[] | null = null;
  let next = 0;
  let dirty = false;
  let shown = false;
  const origin = { x: NaN, z: NaN };
  const target = { x: 0, z: 0 };

  const start = (x: number, z: number): void => {
    target.x = x;
    target.z = z;
    dirty = false;
    next = 0;
    work.fill(0);
    queue = [];
    for (const list of groups.values())
      for (const s of list) {
        const pad = s.reach * 1.35;
        if (s.x < x - pad || s.x > x + SPILL_SPAN + pad) continue;
        if (s.z < z - pad || s.z > z + SPILL_SPAN + pad) continue;
        queue.push(s);
      }
  };
  const finish = (): void => {
    for (let i = 0; i < work.length; i++)
      half[i] = THREE.DataUtils.toHalfFloat(Math.min(60000, Math.max(-60000, work[i] as number)));
    texture.needsUpdate = true;
    origin.x = target.x;
    origin.z = target.z;
    uniforms.uSpillAt.value.x = origin.x;
    uniforms.uSpillAt.value.y = origin.z;
    shown = (queue?.length ?? 0) > 0;
    queue = null;
  };

  return {
    set(key, sources) {
      groups.set(key, sources);
      dirty = true;
    },
    remove(key) {
      if (groups.delete(key)) dirty = true;
    },
    light(material, kind, where = 'true') {
      const base = material.onBeforeCompile.bind(material);
      const key = material.customProgramCacheKey();
      material.onBeforeCompile = (shader, renderer) => {
        base(shader, renderer);
        Object.assign(shader.uniforms, uniforms);
        const main = '#include <lights_physical_fragment>';
        if (!shader.fragmentShader.includes(main))
          throw new Error('spill: not a standard material');
        shader.vertexShader = shader.vertexShader
          .replace('void main() {', `${VERTEX_PARS}\nvoid main() {`)
          .replace('#include <project_vertex>', VERTEX_MAIN);
        shader.fragmentShader = shader.fragmentShader
          .replace('void main() {', `${PARS}\nvoid main() {`)
          .replace(main, `if ( ${where} ) {${kind === 'wall' ? WALL : GROUND}}\n${main}`);
      };
      material.customProgramCacheKey = () => `${key}-spill-${kind}-${where}`;
    },
    update(camera, env) {
      const x = spillOrigin(camera.x);
      const z = spillOrigin(camera.z);
      const moved = Math.max(Math.abs(x - target.x), Math.abs(z - target.z)) >= SPILL_SNAP;
      if (!queue && (dirty || moved || Number.isNaN(origin.x))) start(x, z);
      if (queue) {
        const end = Math.min(queue.length, next + PER_FRAME);
        for (; next < end; next++) splat(work, target.x, target.z, queue[next] as SpillSource);
        if (next >= queue.length) finish();
      }
      uniforms.uSpillAt.value.w = shown ? env.lampsOn * env.powerOn * env.neonGain : 0;
      uniforms.uSpillWet.value = env.wetness;
    },
    dispose() {
      groups.clear();
      queue = null;
      work = new Float32Array(0);
      texture.dispose();
    },
  };
}
