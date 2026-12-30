import * as THREE from 'three';
import { mixHex } from '../core/color';
import { MATERIAL, NEON } from '../core/palette';
import { createRng, type Rng } from '../core/random';
import { glyphSlotY, verticalGlyphs, WORD_SLOT_W, type Catalog, type Cell } from './catalog';
import { cellFonts, FALLBACK_FONT, fontStack, loadSignFonts } from './fonts';

const FONT = FALLBACK_FONT;
const FONT_WAIT_MS = 4000;

const face = { text: FONT, sub: FONT }; // 지금 굽는 셀의 본문과 부제 글꼴

export const css = (hex: number): string => `#${hex.toString(16).padStart(6, '0')}`;
export function mixCss(hex: number, toward: number, t: number): string {
  const m = mixHex(hex, toward, t);
  return `rgb(${(m >> 16) & 255},${(m >> 8) & 255},${m & 255})`;
}
const WHITE = 0xffffff;
const BOARD = MATERIAL.facadeDark;
const BLACK = 0x000000;

type G = CanvasRenderingContext2D;

export function roundRect(g: G, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
}

export function tube(g: G, color: number, lw: number): void {
  g.lineJoin = 'round';
  g.lineCap = 'round';
  g.shadowColor = css(color);
  g.strokeStyle = css(color);
  g.lineWidth = lw;
  g.shadowBlur = lw * 4;
  g.stroke();
  g.shadowBlur = 0;
  g.lineWidth = lw * 0.45;
  g.strokeStyle = mixCss(color, WHITE, 0.7);
  g.stroke();
}

export function glowText(
  g: G,
  text: string,
  x: number,
  y: number,
  size: number,
  color: number,
  maxW: number,
  mode: 'neon' | 'dark' | 'tube',
  weight: number,
  font = face.text,
): void {
  g.font = `${weight} ${size}px ${font}`;
  const tw = g.measureText(text).width;
  if (tw > maxW) {
    size *= maxW / tw; // 가로로 누르지 않고 글자를 줄인다
    g.font = `${weight} ${size}px ${font}`;
  }
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  if (mode === 'dark') {
    g.shadowBlur = 0;
    g.fillStyle = css(BLACK);
    g.fillText(text, x, y);
    return;
  }
  g.shadowColor = css(color);
  if (mode === 'tube') {
    const lw = Math.max(2, size * 0.07);
    g.lineWidth = lw;
    g.strokeStyle = css(color);
    g.shadowBlur = size * 0.35;
    g.strokeText(text, x, y);
    g.shadowBlur = 0;
    g.lineWidth = lw * 0.4;
    g.strokeStyle = mixCss(color, WHITE, 0.75);
    g.strokeText(text, x, y);
    return;
  }
  g.fillStyle = css(color);
  g.shadowBlur = size * 0.22;
  g.fillText(text, x, y);
  g.shadowBlur = 0;
  g.fillStyle = mixCss(color, WHITE, 0.3); // 흰색 대신 색 코어라 획끼리 번지지 않음
  g.fillText(text, x, y);
}

function board(g: G, w: number, h: number, color: number, lightbox: boolean): void {
  g.fillStyle = css(BOARD);
  g.fillRect(0, 0, w, h);
  if (lightbox) {
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, mixCss(color, WHITE, 0.25));
    grad.addColorStop(1, mixCss(color, BLACK, 0.25));
    g.globalAlpha = 0.55;
    g.fillStyle = grad;
    g.fillRect(2, 2, w - 4, h - 4);
    g.globalAlpha = 1;
  }
}

function drawBand(g: G, c: Cell, rng: Rng): void {
  const col = NEON[c.color].hex;
  const drawn = rng.int(0, 2);
  const style = c.style ?? drawn;
  if (style === 3) {
    g.fillStyle = css(BLACK);
    g.fillRect(0, 0, c.pw, c.ph);
  } else board(g, c.pw, c.ph, col, style === 1);
  if (style === 2) {
    roundRect(g, 5, 5, c.pw - 10, c.ph - 10, 8);
    tube(g, NEON[rng.pick(['neonCyan', 'neonOrange', 'neonRed'] as const)].hex, 2.5);
  }
  const mode = style === 1 ? 'dark' : 'neon'; // 3은 판 없이 검은 바탕에 글자만 빛나는 채널 간판
  if (c.sub) {
    glowText(g, c.text, c.pw * 0.42, c.ph * 0.54, c.ph * 0.58, col, c.pw * 0.7, mode, 900);
    glowText(g, c.sub, c.pw * 0.86, c.ph * 0.54, c.ph * 0.32, col, c.pw * 0.2, mode, 700, face.sub);
  } else {
    glowText(g, c.text, c.pw / 2, c.ph * 0.54, c.ph * 0.6, col, c.pw * 0.9, mode, 900);
  }
}

function drawPaint(g: G, c: Cell): void {
  g.fillStyle = css(BLACK);
  g.fillRect(0, 0, c.pw, c.ph);
  const size = c.ph * 0.72;
  g.font = `900 ${size}px ${face.text}`;
  const w = g.measureText(c.text).width;
  if (w > c.pw * 0.94) g.font = `900 ${(size * c.pw * 0.94) / w}px ${face.text}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.shadowBlur = 0;
  g.fillStyle = css(WHITE);
  g.fillText(c.text, c.pw / 2, c.ph * 0.54);
}

function drawVerticalGlyphs(
  g: G,
  c: Cell,
  glyphs: string[],
  cellPx: number,
  rng: Rng,
  framed: boolean,
): void {
  const col = NEON[c.color].hex;
  const lightbox = !!c.light;
  board(g, c.pw, c.ph, col, lightbox);
  if (framed) {
    roundRect(g, 4, 4, c.pw - 8, c.ph - 8, 6);
    tube(g, col, 2.5);
  }
  glyphs.forEach((ch, i) => {
    const y = glyphSlotY(i, cellPx);
    glowText(
      g,
      ch,
      c.pw / 2,
      y,
      Math.min(cellPx * 0.86, c.pw * 1.02),
      col,
      c.pw * 0.9,
      lightbox ? 'dark' : rng.chance(0.3) ? 'tube' : 'neon',
      900,
    );
  });
}

function drawBlade(g: G, c: Cell, rng: Rng): void {
  const word = verticalGlyphs(c.text.split(' ')[0] ?? c.text).slice(0, 5);
  const glyphs = word.length < 3 ? [...word, ...word] : word; // 두 글자는 두 번 써서 판을 채운다
  drawVerticalGlyphs(g, c, glyphs, c.ph / glyphs.length, rng, rng.chance(0.6));
}

function drawVText(g: G, c: Cell, rng: Rng): void {
  drawVerticalGlyphs(g, c, Array.from(c.text), c.pw, rng, true);
}

function drawCrown(g: G, c: Cell, rng: Rng): void {
  g.fillStyle = css(BOARD);
  g.fillRect(0, 0, c.pw, c.ph);
  const col = NEON[c.color].hex;
  const accent = NEON[rng.pick(['neonCyan', 'neonOrange', 'neonRed'] as const)].hex;
  g.beginPath();
  g.arc(c.ph * 0.55, c.ph / 2, c.ph * 0.3, 0, Math.PI * 2);
  tube(g, accent, 4);
  g.beginPath();
  g.moveTo(c.ph * 0.3, c.ph * 0.8);
  g.lineTo(c.ph * 0.8, c.ph * 0.2);
  tube(g, accent, 4);
  const x0 = c.ph * 1.1;
  const w = c.pw - x0 - 10;
  if (c.sub) {
    glowText(g, c.text, x0 + w * 0.42, c.ph * 0.54, c.ph * 0.56, col, w * 0.66, 'neon', 900);
    glowText(
      g,
      c.sub,
      x0 + w * 0.86,
      c.ph * 0.54,
      c.ph * 0.26,
      accent,
      w * 0.28,
      'neon',
      700,
      face.sub,
    );
  } else {
    glowText(g, c.text, x0 + w / 2, c.ph * 0.54, c.ph * 0.56, col, w * 0.95, 'neon', 900);
  }
}

function drawPanel(g: G, c: Cell): void {
  const col = NEON[c.color].hex;
  const lightbox = !!c.light;
  board(g, c.pw, c.ph, col, lightbox);
  roundRect(g, 4, 4, c.pw - 8, c.ph - 8, 6);
  tube(g, col, 2);
  glowText(
    g,
    c.text,
    c.pw / 2,
    c.ph * 0.54,
    c.ph * 0.56,
    col,
    c.pw * 0.84,
    lightbox ? 'dark' : 'neon',
    900,
  );
}

function drawRing(g: G, c: Cell): void {
  g.fillStyle = css(BLACK);
  g.fillRect(0, 0, c.pw, c.ph);
  const col = NEON[c.color].hex;
  g.font = `900 ${c.ph * 0.62}px ${face.text}`;
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  const seg = `${c.text}   `;
  const tw = g.measureText(seg).width;
  for (let x = 8, k = 0; x < c.pw && k < 6; x += tw, k++) {
    g.shadowColor = css(col);
    g.shadowBlur = 8;
    g.fillStyle = css(k % 2 ? col : NEON.neonWhite.hex);
    g.fillText(seg, x, c.ph * 0.54);
  }
  g.shadowBlur = 0;
  g.fillStyle = 'rgba(0,0,0,0.75)';
  for (let y = 0; y < c.ph; y += 4) g.fillRect(0, y, c.pw, 1);
  for (let x = 0; x < c.pw; x += 4) g.fillRect(x, 0, 1, c.ph);
}

// 전광판이 비율 그대로 띄우는 셀이라 maxWidth로 누르지 않고 글자 크기를 줄여 맞춘다
function drawLine(g: G, c: Cell): void {
  g.fillStyle = css(BLACK);
  g.fillRect(0, 0, c.pw, c.ph);
  const maxW = c.pw * 0.94;
  let size = c.ph * 0.6;
  g.font = `900 ${size}px ${face.text}`;
  const w = g.measureText(c.text).width;
  if (w > maxW) size *= maxW / w;
  glowText(g, c.text, c.pw / 2, c.ph * 0.54, size, NEON[c.color].hex, c.pw, 'neon', 900);
}

// 전광판 큰 낱말 셋: 칸마다 흰 글자, 번짐 없이(번짐은 셰이더가 mip으로 만든다)
function drawWords(g: G, c: Cell): void {
  g.fillStyle = css(BLACK);
  g.fillRect(0, 0, c.pw, c.ph);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.shadowBlur = 0;
  g.fillStyle = css(WHITE);
  c.text.split('|').forEach((w, i) => {
    const size = c.ph * 0.86;
    g.font = `400 ${size}px ${face.text}`;
    const tw = g.measureText(w).width;
    const maxW = WORD_SLOT_W * 0.9;
    if (tw > maxW) g.font = `400 ${(size * maxW) / tw}px ${face.text}`;
    g.fillText(w, WORD_SLOT_W * (i + 0.5), c.ph * 0.54);
  });
}

// 층별 안내판: 제목과 밑줄, 아래로 층마다 한 줄. 제목을 색 판에 얹으면 낮밤 모두 번짐에 묻힌다
function drawFloors(g: G, c: Cell): void {
  const col = NEON[c.color].hex;
  g.fillStyle = css(BOARD);
  g.fillRect(0, 0, c.pw, c.ph);
  const head = c.ph * 0.16;
  glowText(g, c.sub, c.pw / 2, head * 0.48, head * 0.5, col, c.pw * 0.85, 'neon', 700);
  g.fillStyle = css(col);
  g.fillRect(8, head * 0.92, c.pw - 16, 3);
  const rows = c.text.split('|');
  const rh = (c.ph - head - 12) / rows.length;
  rows.forEach((r, i) => {
    const y = head + 8 + rh * (i + 0.5);
    g.fillStyle = mixCss(col, BLACK, 0.85);
    g.fillRect(6, y - rh * 0.42, c.pw - 12, rh * 0.84);
    glowText(
      g,
      r,
      c.pw / 2,
      y,
      rh * 0.42,
      i % 2 ? col : NEON.neonWhite.hex,
      c.pw * 0.88,
      'neon',
      700,
    );
  });
}

// 유리창 시트: 어두운 유리에 네온이 아닌 흰·노랑 시트 글자, 위아래 띠
function drawSheet(g: G, c: Cell): void {
  const col = NEON[c.color].hex;
  g.fillStyle = css(BOARD);
  g.fillRect(0, 0, c.pw, c.ph);
  g.fillStyle = mixCss(col, BLACK, 0.35);
  g.fillRect(0, c.ph * 0.06, c.pw, c.ph * 0.05);
  g.fillRect(0, c.ph * 0.89, c.pw, c.ph * 0.05);
  g.font = `800 ${c.ph * 0.5}px ${face.text}`; // 네온이 아닌 시트라 번짐 없이
  const tw = g.measureText(c.text).width;
  if (tw > c.pw * 0.92) g.font = `800 ${(c.ph * 0.5 * c.pw * 0.92) / tw}px ${face.text}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = css(col);
  g.fillText(c.text, c.pw / 2, c.ph * 0.52);
}

// 입간판: 칠판 바탕에 색 머리말, 줄마다 품목과 값
function drawMenu(g: G, c: Cell): void {
  const col = NEON[c.color].hex;
  g.fillStyle = css(BOARD);
  g.fillRect(0, 0, c.pw, c.ph);
  roundRect(g, 5, 5, c.pw - 10, c.ph - 10, 6);
  tube(g, col, 1.5);
  const head = c.ph * 0.2;
  glowText(g, c.sub, c.pw / 2, 8 + head / 2, head * 0.62, col, c.pw * 0.84, 'neon', 800, face.sub);
  const rows = c.text.split('|');
  const rh = Math.min(c.ph * 0.2, (c.ph - head - 24) / rows.length);
  rows.forEach((r, i) => {
    const y = head + 18 + rh * (i + 0.5);
    glowText(g, r, c.pw / 2, y, rh * 0.62, NEON.neonWhite.hex, c.pw * 0.9, 'neon', 700);
  });
}

function drawAd(g: G, c: Cell): void {
  const col = NEON[c.color].hex;
  const grad = g.createLinearGradient(0, 0, 0, c.ph);
  grad.addColorStop(0, mixCss(col, BLACK, 0.2));
  grad.addColorStop(1, mixCss(col, BLACK, 0.75));
  g.fillStyle = grad;
  g.fillRect(0, 0, c.pw, c.ph);
  g.beginPath();
  g.arc(c.pw / 2, c.ph * 0.36, c.pw * 0.26, 0, Math.PI * 2);
  g.fillStyle = mixCss(col, WHITE, 0.6);
  g.fill();
  glowText(g, c.text, c.pw / 2, c.ph * 0.72, c.pw * 0.17, WHITE, c.pw * 0.9, 'neon', 900);
  glowText(g, c.sub, c.pw / 2, c.ph * 0.86, c.pw * 0.11, WHITE, c.pw * 0.9, 'neon', 700, face.sub);
}

function drawTent(g: G, c: Cell): void {
  const col = NEON[c.color].hex;
  g.fillStyle = mixCss(col, BLACK, 0.35);
  g.fillRect(0, 0, c.pw, c.ph);
  glowText(
    g,
    c.text,
    c.pw / 2,
    c.ph * 0.55,
    c.ph * 0.62,
    NEON.neonWhite.hex,
    c.pw * 0.9,
    'neon',
    900,
  );
}

function drawLogo(g: G, c: Cell, idx: number): void {
  g.fillStyle = css(BLACK);
  g.fillRect(0, 0, c.pw, c.ph);
  const col = NEON[c.color].hex;
  const alt = NEON[idx % 2 ? 'neonOrange' : 'neonCyan'].hex;
  const cx = c.pw / 2;
  const cy = c.ph * 0.4;
  const R = c.ph * 0.26;
  g.beginPath();
  switch (idx % 6) {
    case 0:
      g.arc(cx, cy, R, 0, Math.PI * 2);
      tube(g, col, 6);
      g.beginPath();
      g.moveTo(cx - R, cy + R);
      g.lineTo(cx + R, cy - R);
      tube(g, alt, 6);
      break;
    case 1:
      g.arc(cx, cy, R, 0, Math.PI * 2);
      tube(g, alt, 5);
      g.beginPath();
      for (let i = 0; i < 3; i++) {
        const a = -Math.PI / 2 + (i * Math.PI * 2) / 3;
        g.lineTo(cx + Math.cos(a) * R * 0.75, cy + Math.sin(a) * R * 0.75);
      }
      g.closePath();
      tube(g, col, 6);
      break;
    case 2:
      for (let i = 0; i < 3; i++) {
        g.beginPath();
        g.arc(cx, cy + R * 0.4, R * (1 - i * 0.3), Math.PI, Math.PI * 2);
        tube(g, i === 1 ? alt : col, 5);
      }
      break;
    case 3:
      g.moveTo(cx - R, cy + R * 0.6);
      g.lineTo(cx - R * 0.2, cy - R);
      g.moveTo(cx - R * 0.1, cy + R * 0.6);
      g.lineTo(cx + R * 0.7, cy - R);
      tube(g, col, 6);
      g.beginPath();
      g.moveTo(cx - R * 1.1, cy + R * 0.9);
      g.quadraticCurveTo(cx, cy + R * 0.4, cx + R * 1.1, cy + R * 0.9);
      tube(g, alt, 4);
      break;
    case 4:
      g.rect(cx - R * 0.6, cy - R * 0.6, R * 1.2, R * 1.2);
      tube(g, col, 5);
      g.beginPath();
      for (let i = -1; i <= 1; i++) {
        g.moveTo(cx + i * R * 0.35, cy - R * 0.6);
        g.lineTo(cx + i * R * 0.35, cy - R);
        g.moveTo(cx + i * R * 0.35, cy + R * 0.6);
        g.lineTo(cx + i * R * 0.35, cy + R);
      }
      tube(g, alt, 3);
      break;
    default:
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3;
        g.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
      }
      g.closePath();
      tube(g, col, 5);
      g.beginPath();
      g.arc(cx, cy, R * 0.25, 0, Math.PI * 2);
      tube(g, alt, 5);
  }
  glowText(g, c.text, cx, c.ph * 0.8, c.ph * 0.12, col, c.pw * 0.92, 'neon', 900);
  glowText(g, c.sub, cx, c.ph * 0.92, c.ph * 0.07, alt, c.pw * 0.85, 'neon', 700, face.sub);
}

function drawHoloSign(g: G, c: Cell, idx: number): void {
  g.fillStyle = css(BLACK);
  g.fillRect(0, 0, c.pw, c.ph);
  const col = NEON[c.color].hex;
  const alt = NEON[idx % 2 ? 'neonOrange' : 'neonCyan'].hex;
  const s = c.pw;
  g.beginPath();
  if (idx % 3 === 0) g.arc(s / 2, s / 2, s * 0.4, 0, Math.PI * 2);
  else if (idx % 3 === 1) g.rect(s * 0.12, s * 0.12, s * 0.76, s * 0.76);
  else {
    for (let i = 0; i < 6; i++) {
      const a = Math.PI / 6 + (i * Math.PI) / 3;
      g.lineTo(s / 2 + Math.cos(a) * s * 0.42, s / 2 + Math.sin(a) * s * 0.42);
    }
    g.closePath();
  }
  tube(g, alt, 5);
  glowText(g, c.text, s / 2, s / 2, s * 0.26, col, s * 0.7, 'neon', 900);
}

function drawKoi(g: G, c: Cell): void {
  g.fillStyle = css(BLACK);
  g.fillRect(0, 0, c.pw, c.ph);
  const col = NEON[c.color].hex;
  const s = c.pw;
  g.save();
  g.translate(s / 2, s / 2);
  g.rotate(-0.5);
  g.beginPath();
  g.moveTo(-s * 0.36, 0);
  g.bezierCurveTo(-s * 0.2, -s * 0.16, s * 0.18, -s * 0.13, s * 0.3, 0);
  g.bezierCurveTo(s * 0.18, s * 0.13, -s * 0.2, s * 0.16, -s * 0.36, 0);
  tube(g, col, 4);
  g.beginPath();
  g.moveTo(s * 0.28, 0);
  g.quadraticCurveTo(s * 0.38, -s * 0.02, s * 0.45, -s * 0.13);
  g.quadraticCurveTo(s * 0.4, 0, s * 0.45, s * 0.13);
  g.quadraticCurveTo(s * 0.38, s * 0.02, s * 0.28, 0);
  tube(g, NEON.neonOrange.hex, 3);
  g.beginPath();
  g.moveTo(-s * 0.12, s * 0.09);
  g.quadraticCurveTo(-s * 0.05, s * 0.22, s * 0.02, s * 0.1);
  g.moveTo(-s * 0.12, -s * 0.09);
  g.quadraticCurveTo(-s * 0.05, -s * 0.22, s * 0.02, -s * 0.1);
  tube(g, col, 2.5);
  g.beginPath();
  g.arc(-s * 0.27, -s * 0.03, s * 0.015, 0, Math.PI * 2);
  tube(g, NEON.neonWhite.hex, 2);
  for (let i = 0; i < 4; i++) {
    g.beginPath();
    g.arc(-s * 0.12 + i * s * 0.08, 0, s * 0.04, -Math.PI / 2, Math.PI / 2);
    tube(g, col, 1.5);
  }
  g.restore();
}

interface Atlas {
  texture: THREE.CanvasTexture;
  ready: Promise<void>; // 글자를 다 구운 뒤(글꼴을 받았거나 기다림이 끝난 뒤)
  start(): void; // 첫 프레임 뒤 한 번: 글꼴을 받고 굽는다
  sharpen(): void; // low를 벗어나면 원래 크기로 한 번 다시 굽는다. 다시 줄이지는 않는다
}

function bake(g: G, catalog: Catalog, seed: number): void {
  g.fillStyle = css(BLACK);
  g.fillRect(0, 0, catalog.width, catalog.height);
  const rng = createRng(seed);
  let logoIdx = 0;
  let holoIdx = 0;
  for (const c of catalog.cells) {
    const f = cellFonts(c);
    face.text = fontStack(f.text);
    face.sub = fontStack(f.sub);
    g.save();
    g.beginPath();
    g.rect(c.px, c.py, c.pw, c.ph);
    g.clip();
    g.translate(c.px, c.py);
    switch (c.kind) {
      case 'band':
        drawBand(g, c, rng);
        break;
      case 'blade':
        drawBlade(g, c, rng);
        break;
      case 'vtext':
        drawVText(g, c, rng);
        break;
      case 'crown':
        drawCrown(g, c, rng);
        break;
      case 'panel':
        drawPanel(g, c);
        break;
      case 'ring':
        drawRing(g, c);
        break;
      case 'line':
      case 'info':
        drawLine(g, c);
        break;
      case 'floors':
        drawFloors(g, c);
        break;
      case 'words':
        drawWords(g, c);
        break;
      case 'ad':
        drawAd(g, c);
        break;
      case 'tent':
        drawTent(g, c);
        break;
      case 'paint':
        drawPaint(g, c);
        break;
      case 'sheet':
        drawSheet(g, c);
        break;
      case 'menu':
        drawMenu(g, c);
        break;
      case 'logo':
        drawLogo(g, c, logoIdx++);
        break;
      case 'koi':
        drawKoi(g, c);
        break;
      case 'holo':
        drawHoloSign(g, c, holoIdx++);
        break;
    }
    g.restore();
  }
}

// waitFonts가 거짓이면(ci 품질) 기본 글꼴로 바로 굽는다. 참이면 start() 전까지 검은 판이라 점등 전에는 보이지 않는다
export function buildAtlas(
  catalog: Catalog,
  renderer: THREE.WebGLRenderer,
  waitFonts: boolean,
  half = false, // 가로세로 절반으로 올린다(low)
  seed = 5353,
): Atlas {
  const blank = (w: number, h: number): G => {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const g = canvas.getContext('2d');
    if (!g) throw new Error('2D canvas unavailable for the neon atlas');
    g.fillStyle = css(BLACK);
    g.fillRect(0, 0, w, h);
    return g;
  };
  const free = (c: HTMLCanvasElement): void => {
    c.width = c.height = 0;
  };
  const texture = new THREE.CanvasTexture(blank(1, 1).canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  const el = renderer.domElement;
  let baked = false;
  const draw = (): void => {
    const full = blank(catalog.width, catalog.height);
    bake(full, catalog, seed);
    let image = full.canvas;
    if (half) {
      const small = blank(catalog.width / 2, catalog.height / 2);
      small.imageSmoothingQuality = 'high'; // 번짐(shadowBlur)은 배율을 따르지 않아 작게 굽지 않고 줄인다
      small.drawImage(image, 0, 0, catalog.width / 2, catalog.height / 2);
      free(image);
      image = small.canvas;
    }
    texture.dispose(); // 크기가 바뀌면 GPU 텍스처를 새로 만들어야 한다
    texture.image = image;
    texture.needsUpdate = true;
    texture.onUpdate = () => {
      free(image); // 올린 뒤에는 원본(최대 60 MB)이 필요 없다
    };
    baked = true;
    el.addEventListener('webglcontextrestored', draw); // three가 되찾은 컨텍스트에 다시 올릴 원본을 굽는다
  };
  texture.addEventListener('dispose', () => {
    el.removeEventListener('webglcontextrestored', draw);
  });
  let started = !waitFonts;
  let done: () => void = () => {};
  const ready = waitFonts ? new Promise<void>((r) => (done = r)) : Promise.resolve();
  if (!waitFonts) draw();
  return {
    texture,
    ready,
    start() {
      if (started) return;
      started = true;
      void loadSignFonts(FONT_WAIT_MS).then(() => {
        draw();
        done();
      });
    },
    sharpen() {
      if (!half) return;
      half = false;
      if (baked) draw();
    },
  };
}
