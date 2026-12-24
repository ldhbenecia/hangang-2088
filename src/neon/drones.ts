import * as THREE from 'three';
import { NEON } from '../core/palette';
import { createRng } from '../core/random';
import type { Layout } from '../city/layout';
import {
  DRONE_COUNT,
  DRONE_FORMATIONS,
  placeFormation,
  sampleMask,
  scatterCloud,
  swarmAnchor,
} from './droneSwarm';
import { DRONE_FONT, fontStack } from './fonts';
import { setInstanceAttributes, toInstancedUnlit } from './geom';
import { GlowMode, glowMaterial } from './glow';
import type { NeonUniforms } from './glsl';

const MASK_H = 96;

function rasterize(kind: string): { data: Uint8ClampedArray; w: number; h: number } | null {
  if (typeof document === 'undefined') return null;
  const w = kind === 'ring' ? MASK_H : MASK_H * 5;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = MASK_H;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  if (!g) return null;
  g.fillStyle = '#000';
  g.fillRect(0, 0, w, MASK_H);
  g.fillStyle = '#fff';
  g.strokeStyle = '#fff';
  if (kind === 'ring') {
    g.lineWidth = MASK_H * 0.08;
    g.beginPath();
    g.arc(w / 2, MASK_H / 2, MASK_H * 0.44, 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    g.arc(w / 2, MASK_H / 2, MASK_H * 0.2, 0, Math.PI * 2);
    g.stroke();
  } else {
    g.font = `500 ${MASK_H * 0.85}px ${fontStack(DRONE_FONT)}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(kind, w / 2, MASK_H / 2, w * 0.96);
  }
  const rgba = g.getImageData(0, 0, w, MASK_H).data;
  const data = new Uint8ClampedArray(w * MASK_H);
  for (let i = 0; i < data.length; i++) data[i] = rgba[i * 4] ?? 0;
  return { data, w, h: MASK_H };
}

// 한강 위 드론 군집: 대형 3개(DRONE_FORMATIONS)와 흩어진 구름 사이를 셰이더가 오간다
export function buildDrones(
  shared: NeonUniforms,
  L: Pick<Layout, 'river' | 'buildings'>,
): THREE.Mesh | null {
  const n = DRONE_COUNT;
  const rng = createRng(0xd20e);
  const anchor = swarmAnchor(L);
  const forms: Float32Array[] = [];
  for (const kind of DRONE_FORMATIONS) {
    const m = rasterize(kind);
    if (!m) return null;
    forms.push(placeFormation(sampleMask(m.data, m.w, m.h, n, rng), anchor));
  }
  const cloud = scatterCloud(n, anchor, rng);
  const [a, b, c] = forms as [Float32Array, Float32Array, Float32Array];
  const iPos = new Float32Array(n * 4);
  const iColor = new Float32Array(n * 4);
  const iRect = new Float32Array(n * 4);
  const iParam = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const at = (f: Float32Array, k: number): number => f[i * 3 + k] as number;
    iPos.set([at(a, 0), at(a, 1), at(a, 2), rng.next()], i * 4);
    iColor.set([at(b, 0), at(b, 1), at(b, 2), rng.next()], i * 4);
    iRect.set([at(c, 0), at(c, 1), at(c, 2), 0], i * 4);
    iParam.set([at(cloud, 0), at(cloud, 1), at(cloud, 2), rng.next()], i * 4);
  }
  const geo = setInstanceAttributes(toInstancedUnlit(new THREE.PlaneGeometry(2, 2)), n, {
    iPos: { size: 4, data: iPos },
    iColor: { size: 4, data: iColor },
    iRect: { size: 4, data: iRect },
    iParam: { size: 4, data: iParam },
  });
  const mat = glowMaterial(shared, GlowMode.drone, {
    uniforms: {
      uGlowA: { value: new THREE.Color(NEON.neonCyan.hex) },
      uGlowB: { value: new THREE.Color(NEON.neonWhite.hex) },
    },
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'neon-drones';
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  return mesh;
}
