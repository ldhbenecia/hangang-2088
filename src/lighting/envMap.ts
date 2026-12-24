// init 때만 굽는다(시각 4키와 맑은 낮). scene.environment는 lighting 소유.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CLEAR_DAY, NEON, type NeonName, type PaletteKey } from '../core/palette';
import { weighted } from '../city/archetypes';
import { createRng } from '../core/random';
import { ENV_KEY_PALETTE, type EnvKey } from './sun';

const PANEL_MIX: readonly (readonly [NeonName, number])[] = [
  ['neonRed', 0.2],
  ['neonOrange', 0.18],
  ['neonCyan', 0.17],
  ['neonTeal', 0.1],
  ['neonAmber', 0.08],
  ['windowWarm', 0.22],
  ['neonMagenta', 0.05],
];

const TOWER_PANELS = 26;
const SCATTER_PANELS = 10; // 아무 방위의 키 큰 패널: 동·서향 유리와 젖은 도로도 네온을 비춘다
const BRIDGE_PANELS = 10;

const BRIDGE_MIX: readonly (readonly [NeonName, number])[] = [
  ['neonOrange', 0.4],
  ['windowWarm', 0.35],
  ['neonAmber', 0.25],
];
const ENV_KEY_LIST = Object.keys(ENV_KEY_PALETTE) as EnvKey[];
const DOME_RADIUS = 100;
const PANEL_RADIUS = 60;

const DOME_FRAGMENT = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGlow;
uniform vec3 uGround;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float up = max(d.y, 0.0);
  vec3 col = mix(uHorizon, uZenith, 1.0 - exp(-up * 3.2)) + uGlow * exp(-up / 0.075);
  col = mix(col, uGround, smoothstep(0.0, -0.08, d.y));
  gl_FragColor = vec4(col, 1.0);
}
`;

const DOME_VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

function srgb(hex: number, scale = 1): THREE.Color {
  return new THREE.Color().setHex(hex).multiplyScalar(scale);
}

// 휘도를 지키고 채도만 뺀다
function greyed(c: THREE.Color, k: number): THREE.Color {
  const l = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  return c.lerp(new THREE.Color().setScalar(l), k);
}

interface PanelSpec {
  az: number;
  el: number;
  r: number; // 다리는 탑 패널을 가르지 않게 더 가깝게
  w: number;
  h: number;
  name: NeonName;
}

function panelSpecs(): PanelSpec[] {
  const rng = createRng(6061);
  const specs: PanelSpec[] = [];
  for (let i = 0; i < TOWER_PANELS + SCATTER_PANELS; i++) {
    const bank = rng.chance(0.5) ? -Math.PI / 2 : Math.PI / 2;
    specs.push({
      az: i < TOWER_PANELS ? bank + rng.range(-1.0, 1.0) : rng.range(0, Math.PI * 2),
      el: rng.range(0.02, 0.5),
      r: PANEL_RADIUS,
      w: rng.range(1.2, 3.5),
      h: rng.range(5, 16),
      name: weighted(rng, PANEL_MIX),
    });
  }
  for (let i = 0; i < BRIDGE_PANELS; i++) {
    const axis = rng.chance(0.5) ? 0 : Math.PI;
    specs.push({
      az: axis + rng.range(-0.6, 0.6),
      el: rng.range(0.015, 0.06),
      r: PANEL_RADIUS * 0.85,
      w: rng.range(10, 22),
      h: rng.range(1.2, 2.0), // 256px 굽기에서 약 2텍셀: PMREM 블러에 남는 높이
      name: weighted(rng, BRIDGE_MIX),
    });
  }
  return specs;
}

function buildPanels(key: PaletteKey): THREE.BufferGeometry {
  const rng = createRng(6062);
  const parts: THREE.BufferGeometry[] = [];
  const pos = new THREE.Vector3();
  const origin = new THREE.Vector3();
  const look = new THREE.Object3D();
  for (const p of panelSpecs()) {
    const neon = NEON[p.name];
    const hdr = rng.range(neon.hdr[0], neon.hdr[1]);
    const c = srgb(neon.hex, hdr * key.neonGain * 0.35);
    const g = new THREE.PlaneGeometry(p.w, p.h);
    const n = g.attributes.position?.count ?? 0;
    const colors = new Float32Array(n * 3);
    for (let v = 0; v < n; v++) colors.set([c.r, c.g, c.b], v * 3);
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    pos.set(Math.cos(p.az) * Math.cos(p.el), Math.sin(p.el), Math.sin(p.az) * Math.cos(p.el));
    pos.multiplyScalar(p.r);
    look.position.copy(pos);
    look.lookAt(origin);
    look.updateMatrix();
    g.applyMatrix4(look.matrix);
    parts.push(g);
  }
  const merged = mergeGeometries(parts);
  for (const g of parts) g.dispose();
  return merged;
}

export interface EnvMaps {
  get(key: EnvKey): THREE.Texture;
  bakeAll(): void; // lighting init에서, 부팅 컴파일 단계 전에 호출
  forget(): void; // 컨텍스트가 복구되면 GPU 쪽은 이미 없어 dispose하지 않고 버린다. 다음 get()이 다시 굽는다
  dispose(): void;
}

export function createEnvMaps(renderer: THREE.WebGLRenderer, size = 256): EnvMaps {
  // 모두 구우면 버린다: 블러/컨볼루션 프로그램이 컴파일된 채 남지 않게
  let pmrem: THREE.PMREMGenerator | null = null;
  const cache = new Map<EnvKey, THREE.WebGLRenderTarget>();

  function bake(keyName: EnvKey): THREE.WebGLRenderTarget {
    const key = ENV_KEY_PALETTE[keyName];
    const scene = new THREE.Scene();
    const domeGeo = new THREE.SphereGeometry(DOME_RADIUS, 32, 16);
    const domeMat = new THREE.ShaderMaterial({
      uniforms: {
        uZenith: {
          value: key === CLEAR_DAY ? greyed(srgb(key.skyColor), 0.6) : srgb(key.skyColor),
        }, // 위를 보는 그늘 면의 확산광이 새파래지지 않게
        uHorizon: { value: srgb(key.horizonAntiSun).lerp(srgb(key.horizonColor), 0.5) },
        uGlow: { value: srgb(key.cityGlow, key.cityGlowIntensity) },
        uGround: { value: srgb(key.hemiGround, 0.6) },
      },
      vertexShader: DOME_VERTEX,
      fragmentShader: DOME_FRAGMENT,
      side: THREE.BackSide,
      depthWrite: false,
    });
    const panelGeo = buildPanels(key);
    const panelMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
    scene.add(new THREE.Mesh(domeGeo, domeMat), new THREE.Mesh(panelGeo, panelMat));
    pmrem ??= new THREE.PMREMGenerator(renderer);
    const target = pmrem.fromScene(scene, 0.02, 0.1, DOME_RADIUS * 2, { size });
    domeGeo.dispose();
    domeMat.dispose();
    panelGeo.dispose();
    panelMat.dispose();
    return target;
  }

  function releaseGenerator(): void {
    pmrem?.dispose();
    pmrem = null;
  }

  return {
    get(key) {
      let t = cache.get(key);
      if (!t) {
        t = bake(key);
        cache.set(key, t);
        if (cache.size === ENV_KEY_LIST.length) releaseGenerator();
      }
      return t.texture;
    },
    bakeAll() {
      for (const k of ENV_KEY_LIST) this.get(k);
    },
    forget() {
      cache.clear();
      pmrem = null;
    },
    dispose() {
      for (const t of cache.values()) t.dispose();
      cache.clear();
      releaseGenerator();
    },
  };
}
