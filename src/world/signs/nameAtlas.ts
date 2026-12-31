import * as THREE from 'three';
import { createRng } from '../../core/random';
import { drawRow } from '../../neon/signWallArt';
import type { FlatCells } from '../../neon/signPack';
import type { WallCell } from '../../neon/signWallCatalog';
import { signAspect } from './names';
import type { PlacedName } from './plan';

const W = 1024;
const ROW = 60; // 픽셀
const PAD = 2;

// 상호 한 덩어리를 한 장에 굽는다. 글꼴을 받은 뒤에 부른다
export function bakeNames(
  names: readonly PlacedName[],
  renderer: THREE.WebGLRenderer,
): { texture: THREE.CanvasTexture; cells: FlatCells } | null {
  let x = 0;
  let row = 0;
  const seats = names.map((n) => {
    const w = Math.round(signAspect(n.text) * ROW);
    if (x + w + PAD * 2 > W) {
      x = 0;
      row++;
    }
    const seat = { x: x + PAD, y: row * (ROW + PAD * 2) + PAD, w };
    x += w + PAD * 2;
    return seat;
  });
  const H = (row + 1) * (ROW + PAD * 2);
  const draw = (): HTMLCanvasElement | null => {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const g = canvas.getContext('2d');
    if (!g) return null;
    names.forEach((n, i) => {
      const s = seats[i];
      if (!s) return;
      const cell: WallCell = {
        kind: 'tag',
        text: n.text,
        sub: '',
        icon: 'star',
        color: n.color,
        accent: 'neonWhite',
        style: n.style,
        font: 'place',
        subFont: 'place',
        pw: s.w,
        ph: ROW,
        px: s.x,
        py: s.y,
        uv: [0, 0, 0, 0],
        aspect: s.w / ROW,
        chars: n.text.length,
        picture: true,
      };
      g.save();
      g.beginPath();
      g.rect(s.x, s.y, s.w, ROW);
      g.clip();
      g.translate(s.x, s.y);
      drawRow(g, cell, createRng(n.seed >>> 0));
      g.restore();
    });
    return canvas;
  };
  const first = draw();
  if (!first) return null;
  const texture = new THREE.CanvasTexture(first);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.onUpdate = () => {
    const c = texture.image;
    c.width = c.height = 0;
  };
  const again = (): void => {
    const c = draw();
    if (!c) return;
    texture.image = c;
    texture.needsUpdate = true;
  };
  const el = renderer.domElement;
  el.addEventListener('webglcontextrestored', again);
  texture.addEventListener('dispose', () => el.removeEventListener('webglcontextrestored', again));
  const cells = names.map((n, i) => {
    const s = seats[i] ?? { x: 0, y: 0, w: 1 };
    return {
      text: n.text,
      chars: n.text.length,
      aspect: s.w / ROW,
      light: false,
      picture: true,
      uv: [(s.x + 0.5) / W, 1 - (s.y + ROW - 0.5) / H, (s.w - 1) / W, (ROW - 1) / H] as const,
    };
  });
  return { texture, cells };
}
