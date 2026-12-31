import * as THREE from 'three';
import { NEON } from '../../core/palette';
import type { Ctx, Env } from '../../core/types';
import { TILE_SIZE } from '../format';
import type { WideReply } from './wide.worker';

export interface WideLand {
  ready(): boolean; // 땅이 장면에 올라왔다. 받지 못하면 끝까지 false
  setDrawn(tiles: Iterable<readonly [tx: number, tz: number]>): void; // 땅이 그려진 타일. 그 자리는 비운다
  update(env: Env): void;
  dispose(): void;
}

const SINK = 2; // m, 자세한 타일과 만나는 자리에서 위로 솟지 않게
const TUCK = 24; // m, 타일 자리에 든 정점을 더 내려 경계에서 먼 땅이 타일 밑으로 들어가게 한다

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
uniform vec3 uPink;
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
float wLevel = max( 0.0, log2( wPx / 9.0 ) ); // 칸이 화면에서 두 픽셀보다 작아지지 않게 키운다
float wCell = 22.0 * exp2( floor( wLevel ) );
vec2 wPair = vec2( wGrain( vPlace / wCell ), wGrain( vPlace / ( wCell * 2.0 ) ) );
float wFar = fract( wLevel );
float wBlock = mix( wPair.x, wPair.y, wFar );
float wTown = smoothstep( 0.02, 0.3, wKind.b );
vec3 wLand = mix( vec3( 0.011, 0.013, 0.014 ), vec3( 0.012, 0.034, 0.015 ), wKind.a );
wLand = mix( wLand, vec3( 0.062, 0.066, 0.07 ) * ( 0.35 + 1.3 * wBlock * wBlock ), wTown * 0.92 );
wLand = mix( wLand, vec3( 0.008 ), wKind.g );
diffuseColor.rgb = mix( wLand, vec3( 0.0 ), wWater );
`;

const GLOW = /* glsl */ `
#include <emissivemap_fragment>
totalEmissiveRadiance += diffuseColor.rgb * uFill * 0.8;
vec2 wOn = smoothstep( vec2( 0.8 ), vec2( 0.98 ), wPair );
float wLit = mix( wOn.x, wOn.y, wFar );
float wHue = wGrain( vPlace / 700.0 + 7.0 ); // 동네마다 섞이는 네온의 색
vec3 wNeon = wHue < 0.5 ? uCyan : uPink;
totalEmissiveRadiance += ( 1.0 - wWater ) * uLamps * (
  mix( vec3( 1.0, 0.55, 0.22 ), wNeon, step( 0.8, fract( wBlock * 37.0 ) ) ) * ( wLit * 0.9 + 0.03 ) * wTown + uCyan * wKind.g * 0.22 );
`;

// 환경 맵의 네온 판이 물에 얼룩으로 맺히지 않게 하늘색만 비춘다
const WATER = /* glsl */ `
#include <lights_fragment_end>
float wUp = clamp( transformDirectionByInverseViewMatrix( geometryViewDir, viewMatrix ).y, 0.0, 1.0 );
float wFr = 0.02 + 0.6 * pow( max( 1.0 - wUp, 0.0 ), 4.0 );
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
    uPink: { value: new THREE.Color(NEON.neonMagenta.hex) },
  };
  const material = new THREE.MeshStandardMaterial({ roughness: 1 });
  material.name = 'world.wide';
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec2 vPlace;\nuniform sampler2D uDrawn;\nuniform vec4 uBox;',
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vPlace = position.xz;
        transformed.y -= ${TUCK.toFixed(1)} * step( 0.5, textureLod( uDrawn, ( vPlace - uBox.xy ) / uBox.zw, 0.0 ).r );`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${PARS}`)
      .replace('#include <color_fragment>', PAINT)
      .replace('#include <emissivemap_fragment>', GLOW)
      .replace('#include <lights_fragment_end>', WATER);
  };

  const worker = new Worker(new URL('./wide.worker.ts', import.meta.url), { type: 'module' });
  const group = new THREE.Group();
  group.name = 'world.wide';
  group.position.y = -SINK;
  const pieces: THREE.BufferGeometry[] = [];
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
    const position = new THREE.BufferAttribute(m.position, 3);
    const normal = new THREE.BufferAttribute(m.normal, 4, true);
    for (const { index, sphere } of m.parts) {
      const [x, y, z, r] = sphere;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', position);
      g.setAttribute('normal', normal);
      g.setIndex(new THREE.BufferAttribute(index, 1));
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(x, y, z), r);
      pieces.push(g);
      group.add(new THREE.Mesh(g, material));
    }
    ctx.scene.add(group);
  };
  worker.onerror = (e) => console.warn(`world: wide land skipped: ${e.message}`);
  worker.postMessage(url);

  return {
    ready: () => group.parent !== null,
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
      ctx.scene.remove(group);
      for (const g of pieces) g.dispose();
      for (const t of [blank, uniforms.uWide.value, uniforms.uDrawn.value]) t.dispose();
      material.dispose();
    },
  };
}
