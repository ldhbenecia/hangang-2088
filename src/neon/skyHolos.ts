import * as THREE from 'three';
import type { Layout } from '../city/layout';
import { NEON } from '../core/palette';
import { fontStack, SKY_BAND_FONT, SKY_COLUMN_FONT } from './fonts';
import { setInstanceAttributes, toInstancedUnlit } from './geom';
import { COLUMN_TEXT_W, GlowMode, glowMaterial } from './glow';
import type { NeonUniforms } from './glsl';
import { skyHoloSpots, type SkyHolo } from './skyHolo';

const COL_W = 128; // 세로 글자 칸
const BAND_W = 512;
const TEX_H = 512;
const BAND_ROW = 64;

// squash: 칸의 세로 m/px가 가로보다 커서 글자를 눌러 그려야 월드에서 정사각형이 된다
function drawColumn(g: CanvasRenderingContext2D, x0: number, text: string, squash: number): void {
  const chars = Array.from(text); // 한글 음절만 쓴다
  const step = TEX_H / chars.length;
  const size = Math.min(COL_W * 0.9, (step * 0.8) / squash);
  g.font = `700 ${size}px ${fontStack(SKY_COLUMN_FONT)}`;
  chars.forEach((ch, i) => {
    g.save();
    g.translate(x0 + COL_W / 2, step * (i + 0.5));
    g.scale(1, squash);
    g.fillText(ch, 0, 0);
    g.restore();
  });
}

function drawBand(g: CanvasRenderingContext2D, y0: number, text: string): void {
  const x0 = COL_W * 4;
  g.font = `600 ${BAND_ROW * 0.55}px ${fontStack(SKY_BAND_FONT)}`;
  g.fillText(text, x0 + BAND_W / 2, y0 + BAND_ROW / 2, BAND_W * 0.9);
  g.fillRect(x0, y0 + 3, BAND_W, 2);
  g.fillRect(x0, y0 + BAND_ROW - 5, BAND_W, 2);
}

// 기둥은 왼쪽 COL_W 칸 넷, 띠는 오른쪽 BAND_W 폭의 행
function bake(list: readonly SkyHolo[]): { tex: THREE.CanvasTexture; rects: number[][] } | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = COL_W * 4 + BAND_W;
  canvas.height = TEX_H;
  const g = canvas.getContext('2d');
  if (!g) return null;
  g.fillStyle = '#000';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  let col = 0;
  let row = 0;
  const W = canvas.width;
  const rects = list.map((s) => {
    if (s.kind === 'column') {
      const x0 = COL_W * col++;
      drawColumn(g, x0, s.text, (2 * s.r * COLUMN_TEXT_W) / COL_W / (s.h / TEX_H));
      return [x0 / W, 0, COL_W / W, 1];
    }
    const y0 = BAND_ROW * row++;
    drawBand(g, y0, s.text);
    return [(COL_W * 4) / W, 1 - (y0 + BAND_ROW) / TEX_H, BAND_W / W, BAND_ROW / TEX_H];
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = 4;
  return { tex, rects };
}

// 메가타워 구역의 건물 규모 홀로그램: 천천히 도는 한글 글자 기둥과 타워를 감싸고 오르는 띠
export function buildSkyHolos(
  shared: NeonUniforms,
  L: Pick<Layout, 'buildings'>,
): { mesh: THREE.Mesh; texture: THREE.Texture } | null {
  const list = skyHoloSpots(L);
  if (list.length === 0) return null;
  const baked = bake(list);
  if (!baked) return null;
  const n = list.length;
  const iPos = new Float32Array(n * 4);
  const iColor = new Float32Array(n * 4);
  const iRect = new Float32Array(n * 4);
  const iParam = new Float32Array(n * 4);
  list.forEach((s, i) => {
    const c = new THREE.Color(NEON[s.color].hex);
    iPos.set([s.x, s.y, s.z, s.r], i * 4);
    iColor.set([c.r, c.g, c.b, s.spin], i * 4);
    iRect.set(baked.rects[i] ?? [0, 0, 0, 0], i * 4);
    iParam.set([s.h, s.kind === 'band' ? 1 : 0, s.seed, s.rise], i * 4);
  });
  const cyl = new THREE.CylinderGeometry(1, 1, 1, 48, 1, true).translate(0, 0.5, 0);
  const geo = setInstanceAttributes(toInstancedUnlit(cyl), n, {
    iPos: { size: 4, data: iPos },
    iColor: { size: 4, data: iColor },
    iRect: { size: 4, data: iRect },
    iParam: { size: 4, data: iParam },
  });
  const mat = glowMaterial(shared, GlowMode.sky, { atlas: baked.tex });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'neon-sky-holos';
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  return { mesh, texture: baked.tex };
}
