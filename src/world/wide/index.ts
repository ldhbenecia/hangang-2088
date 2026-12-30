import * as THREE from 'three';
import { NEON } from '../../core/palette';
import type { Ctx, Env } from '../../core/types';
import { TILE_SIZE } from '../format';
import type { WideReply } from './wide.worker';

export interface WideLand {
  setDrawn(tiles: Iterable<readonly [tx: number, tz: number]>): void; // 땅이 그려진 타일. 그 자리는 비운다
  update(env: Env): void;
  dispose(): void;
}

const SINK = 2; // m, 자세한 타일과 만나는 자리에서 위로 솟지 않게

const PARS = /* glsl */ `
varying vec2 vPlace;
uniform sampler2D uWide; // 물, 큰길, 건폐율, 숲
uniform sampler2D uDrawn;
uniform vec4 uBox;
uniform float uLamps;
uniform vec3 uFill;
uniform vec3 uLow;
uniform vec3 uHigh;
uniform vec3 uCyan;
float wGrain( vec2 p ) {
  vec3 q = fract( vec3( floor( p ).xyx ) * 0.1031 );
  q += dot( q, q.yzx + 33.33 );
  return fract( ( q.x + q.y ) * q.z );
}
`;

const PAINT = /* glsl */ `
#include <color_fragment>
vec2 wAt = ( vPlace - uBox.xy ) / uBox.zw;
if ( texture2D( uDrawn, wAt ).r > 0.5 ) discard;
vec4 wKind = texture2D( uWide, wAt );
float wWater = smoothstep( 0.35, 0.65, wKind.r );
float wPx = max( length( dFdx( vPlace ) ), length( dFdy( vPlace ) ) );
float wNear = 1.0 - smoothstep( 6.0, 24.0, wPx );
float wBlock = mix( 0.5, wGrain( vPlace / 22.0 ), wNear ); // 집 하나 크기의 얼룩. 멀어지면 평균이 된다
vec3 wLand = mix( vec3( 0.011, 0.013, 0.014 ), vec3( 0.012, 0.034, 0.015 ), wKind.a );
wLand = mix( wLand, vec3( 0.03, 0.032, 0.034 ) * ( 0.5 + wBlock ), min( 1.0, wKind.b * 1.6 ) );
wLand = mix( wLand, vec3( 0.008 ), wKind.g );
diffuseColor.rgb = mix( wLand, vec3( 0.0 ), wWater );
`;

const GLOW = /* glsl */ `
#include <emissivemap_fragment>
totalEmissiveRadiance += diffuseColor.rgb * uFill * 0.8;
float wLit = mix( 0.22, step( 0.78, wBlock ), wNear );
totalEmissiveRadiance += ( 1.0 - wWater ) * uLamps * (
  vec3( 1.0, 0.55, 0.22 ) * wLit * wKind.b * 0.22 + uCyan * wKind.g * 0.2 );
`;

// 환경 맵의 네온 판이 물에 얼룩으로 맺히지 않게 하늘색만 비춘다
const WATER = /* glsl */ `
#include <lights_fragment_end>
float wUp = clamp( transformDirectionByInverseViewMatrix( geometryViewDir, viewMatrix ).y, 0.0, 1.0 );
float wFr = 0.02 + 0.6 * pow( 1.0 - wUp, 4.0 );
reflectedLight.indirectSpecular *= 1.0 - wWater;
reflectedLight.directSpecular *= 1.0 - wWater;
reflectedLight.indirectDiffuse += wWater * ( mix( uLow, uHigh, 0.25 + 0.6 * wUp ) * wFr + mix( uLow, uHigh, 0.5 ) * vec3( 0.05, 0.094, 0.086 ) );
`;

export function createWideLand(ctx: Ctx, url: string): WideLand {
  const blank = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  const uniforms = {
    uWide: { value: blank },
    uDrawn: { value: blank },
    uBox: { value: new THREE.Vector4(0, 0, 1, 1) }, // 북서 모서리와 크기, m
    uLamps: { value: 0 },
    uFill: { value: new THREE.Color() },
    uLow: { value: new THREE.Color() },
    uHigh: { value: new THREE.Color() },
    uCyan: { value: new THREE.Color(NEON.neonCyan.hex) },
  };
  const material = new THREE.MeshStandardMaterial({ roughness: 1 });
  material.name = 'world.wide';
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPlace;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPlace = position.xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${PARS}`)
      .replace('#include <color_fragment>', PAINT)
      .replace('#include <emissivemap_fragment>', GLOW)
      .replace('#include <lights_fragment_end>', WATER);
  };

  const worker = new Worker(new URL('./wide.worker.ts', import.meta.url), { type: 'module' });
  let mesh: THREE.Mesh | null = null;
  let mask: {
    texture: THREE.DataTexture;
    x: number;
    z: number;
    cols: number;
    rows: number;
  } | null = null;
  let drawn: (readonly [number, number])[] = [];

  const paintMask = (): void => {
    if (!mask) return;
    const data = mask.texture.image.data as Uint8Array;
    data.fill(0);
    for (const [tx, tz] of drawn) {
      const [x, z] = [tx - mask.x, tz - mask.z];
      if (x >= 0 && z >= 0 && x < mask.cols && z < mask.rows) data[z * mask.cols + x] = 255;
    }
    mask.texture.needsUpdate = true;
  };

  worker.onmessage = (e: MessageEvent<WideReply>) => {
    worker.terminate();
    if ('failed' in e.data) {
      console.warn(`world: wide land skipped: ${e.data.failed}`);
      return;
    }
    const { mesh: m, raster: r, box } = e.data;
    const wide = new THREE.DataTexture(r.data, r.width, r.height);
    wide.minFilter = THREE.LinearMipmapLinearFilter;
    wide.magFilter = THREE.LinearFilter;
    wide.generateMipmaps = true;
    wide.anisotropy = 8;
    wide.needsUpdate = true;
    uniforms.uWide.value = wide;
    uniforms.uBox.value.set(box[0], box[1], box[2] - box[0], box[3] - box[1]);
    const cols = Math.round((box[2] - box[0]) / TILE_SIZE);
    const rows = Math.round((box[3] - box[1]) / TILE_SIZE);
    const texture = new THREE.DataTexture(new Uint8Array(cols * rows), cols, rows, THREE.RedFormat);
    mask = { texture, x: box[0] / TILE_SIZE, z: box[1] / TILE_SIZE, cols, rows };
    uniforms.uDrawn.value = texture;
    paintMask();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(m.position, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(m.normal, 4, true));
    g.setIndex(new THREE.BufferAttribute(m.index, 1));
    mesh = new THREE.Mesh(g, material);
    mesh.name = 'world.wide';
    mesh.position.y = -SINK;
    mesh.frustumCulled = false;
    ctx.scene.add(mesh);
  };
  worker.onerror = (e) => console.warn(`world: wide land skipped: ${e.message}`);
  worker.postMessage(url);

  return {
    setDrawn(tiles) {
      drawn = [...tiles];
      paintMask();
    },
    update(env) {
      uniforms.uLamps.value = env.lampsOn * env.powerOn;
      if (env.surfaceFill) uniforms.uFill.value.copy(env.surfaceFill);
      uniforms.uLow.value.copy(env.horizonColor);
      uniforms.uHigh.value.copy(env.skyColor);
    },
    dispose() {
      worker.terminate();
      if (mesh) {
        ctx.scene.remove(mesh);
        mesh.geometry.dispose();
      }
      for (const t of [blank, uniforms.uWide.value, uniforms.uDrawn.value]) t.dispose();
      material.dispose();
    },
  };
}
