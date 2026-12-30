import * as THREE from 'three';
import { NEON, type NeonName } from '../core/palette';
import { createRng, type Rng } from '../core/random';
import { css, glowText, mixCss, roundRect, tube } from './atlas';
import { fontStack } from './fonts';
import type { WallCatalog, WallCell } from './signWallCatalog';
import type { Icon } from './signWallCopy';

type G = CanvasRenderingContext2D;
const BLACK = 0x000000;
const WHITE = 0xffffff;
const WHITE_NEON = NEON.neonWhite.hex;
const PRINT = 'rgb(214,214,208)'; // 흰 글자가 밤에 번져 뭉개지지 않는 밝기
const PI2 = Math.PI * 2;
const hex = (n: NeonName): number => NEON[n].hex;

// 반지름 1인 자리에 선으로 그린다. f는 움직이는 그림의 장(0, 1)
type Stroke = (kind: 'main' | 'accent', path: () => void) => void;
const ICONS: Readonly<Record<Icon, (g: G, s: Stroke, f: number) => void>> = {
  bowl(g, s, f) {
    s('main', () => {
      g.moveTo(-0.85, 0);
      g.lineTo(0.85, 0);
      g.bezierCurveTo(0.8, 0.95, -0.8, 0.95, -0.85, 0);
    });
    s('accent', () => {
      for (const x of [-0.4, 0, 0.4]) {
        const k = f ? -0.16 : 0.16;
        g.moveTo(x, -0.18);
        g.bezierCurveTo(x + k, -0.4, x - k, -0.6, x, -0.88);
      }
    });
  },
  mic(g, s, f) {
    s('main', () => {
      g.roundRect(-0.32, -0.9, 0.64, 1.05, 0.32);
      g.moveTo(-0.55, -0.1);
      g.bezierCurveTo(-0.55, 0.65, 0.55, 0.65, 0.55, -0.1);
      g.moveTo(0, 0.48);
      g.lineTo(0, 0.88);
      g.moveTo(-0.35, 0.88);
      g.lineTo(0.35, 0.88);
    });
    s('accent', () => {
      const r = f ? 0.98 : 0.8;
      g.arc(0, -0.35, r, -0.5, 0.3);
      g.moveTo(-r * Math.cos(0.3), -0.35 + r * Math.sin(0.3));
      g.arc(0, -0.35, r, Math.PI - 0.3, Math.PI + 0.5);
    });
  },
  hand(g, s, f) {
    s('main', () => {
      g.roundRect(-0.45, -0.05, 0.9, 0.75, 0.16);
      for (let i = 0; i < 4; i++) {
        const top = [-0.7, -0.92, -0.86, -0.62][i] ?? -0.7;
        g.roundRect(-0.45 + i * 0.235, top + (f && i === 1 ? 0.3 : 0), 0.19, -0.05 - top, 0.09);
      }
      g.moveTo(0.45, 0.35);
      g.lineTo(0.85, -0.05);
    });
    s('accent', () => {
      g.arc(0, 0.32, 0.16, 0, PI2);
      g.moveTo(-0.35, 0.9);
      g.lineTo(0.35, 0.9);
    });
  },
  brain(g, s, f) {
    s('main', () => {
      for (const m of [-1, 1]) {
        g.moveTo(m * 0.07, -0.75);
        g.bezierCurveTo(m * 0.6, -1, m * 0.95, -0.5, m * 0.78, -0.15);
        g.bezierCurveTo(m * 1.05, 0.25, m * 0.7, 0.8, m * 0.07, 0.65);
        g.lineTo(m * 0.07, -0.75);
      }
    });
    s('accent', () => {
      for (const m of [-1, 1]) {
        g.moveTo(m * 0.6, f ? -0.4 : -0.3);
        g.lineTo(m * 0.32, -0.3);
        g.lineTo(m * 0.32, 0.1);
        g.moveTo(m * 0.62, 0.3);
        g.lineTo(m * 0.36, 0.3);
      }
    });
  },
  drone(g, s, f) {
    s('main', () => {
      g.roundRect(-0.35, -0.15, 0.7, 0.4, 0.15);
      for (const m of [-1, 1]) {
        g.moveTo(m * 0.35, 0);
        g.lineTo(m * 0.7, -0.3);
      }
    });
    s('accent', () => {
      const r = f ? 0.2 : 0.32;
      for (const m of [-1, 1]) {
        g.moveTo(m * 0.7 - r, -0.38);
        g.lineTo(m * 0.7 + r, -0.38);
      }
      g.rect(-0.16, 0.42, 0.32, 0.32);
    });
  },
  pill(g, s) {
    s('main', () => {
      g.roundRect(-0.85, -0.35, 1.7, 0.7, 0.35);
    });
    s('accent', () => {
      g.moveTo(0, -0.35);
      g.lineTo(0, 0.35);
      g.moveTo(-0.55, -0.12);
      g.lineTo(-0.25, -0.12);
    });
  },
  fish(g, s, f) {
    const t = f ? 0.18 : -0.18;
    s('main', () => {
      g.moveTo(-0.9, 0);
      g.bezierCurveTo(-0.5, -0.6, 0.2, -0.5, 0.5, 0);
      g.bezierCurveTo(0.2, 0.5, -0.5, 0.6, -0.9, 0);
      g.moveTo(0.5, 0);
      g.lineTo(0.92, -0.38 + t);
      g.lineTo(0.92, 0.38 + t);
      g.closePath();
    });
    s('accent', () => {
      g.moveTo(-0.52, -0.08);
      g.arc(-0.58, -0.08, 0.06, 0, PI2);
      for (const x of [-0.25, 0, 0.24]) {
        g.moveTo(x, -0.25);
        g.quadraticCurveTo(x + 0.14, 0, x, 0.25);
      }
    });
  },
  cup(g, s, f) {
    s('main', () => {
      g.moveTo(-0.55, -0.35);
      g.lineTo(-0.4, 0.85);
      g.lineTo(0.4, 0.85);
      g.lineTo(0.55, -0.35);
      g.closePath();
      g.moveTo(0.1, -0.35);
      g.lineTo(0.3, -0.92);
    });
    s('accent', () => {
      for (const [x, y] of [
        [-0.15, 0.4],
        [0.15, 0.1],
        [-0.1, -0.1],
      ] as const) {
        g.moveTo(x + 0.09, y - f * 0.12);
        g.arc(x, y - f * 0.12, 0.09, 0, PI2);
      }
    });
  },
  eye(g, s, f) {
    const k = f ? 0.12 : 0.68;
    s('main', () => {
      g.moveTo(-0.95, 0);
      g.quadraticCurveTo(0, -k * 1.7, 0.95, 0);
      g.quadraticCurveTo(0, k * 1.7, -0.95, 0);
    });
    if (!f)
      s('accent', () => {
        g.arc(0, 0, 0.34, 0, PI2);
        g.moveTo(0.13, 0);
        g.arc(0, 0, 0.13, 0, PI2);
      });
  },
  moon(g, s) {
    s('main', () => {
      g.arc(0, 0, 0.8, 0.9, PI2 - 0.9);
      g.quadraticCurveTo(-0.25, 0, 0.5, 0.627);
    });
    s('accent', () => {
      for (const [x, y, r] of [
        [0.55, -0.15, 0.13],
        [0.75, 0.25, 0.08],
      ] as const) {
        g.moveTo(x - r, y);
        g.lineTo(x + r, y);
        g.moveTo(x, y - r);
        g.lineTo(x, y + r);
      }
    });
  },
  octopus(g, s, f) {
    s('main', () => {
      g.moveTo(-0.5, 0.1);
      g.bezierCurveTo(-0.85, -1.15, 0.85, -1.15, 0.5, 0.1);
      for (let i = 0; i < 6; i++) {
        const x = -0.5 + i * 0.2;
        const k = (i % 2 === f ? 1 : -1) * 0.22;
        g.moveTo(x, 0.1);
        g.bezierCurveTo(x * 1.3 + k, 0.4, x * 1.6 - k, 0.6, x * 1.75 + k * 0.6, 0.9);
      }
    });
    s('accent', () => {
      for (const m of [-1, 1]) {
        g.moveTo(m * 0.2 + 0.08, -0.25);
        g.arc(m * 0.2, -0.25, 0.08, 0, PI2);
      }
    });
  },
  battery(g, s) {
    s('main', () => {
      g.roundRect(-0.45, -0.7, 0.9, 1.5, 0.12);
      g.rect(-0.18, -0.9, 0.36, 0.2);
    });
    s('accent', () => {
      g.moveTo(0.12, -0.45);
      g.lineTo(-0.2, 0.12);
      g.lineTo(0.18, 0.05);
      g.lineTo(-0.12, 0.6);
    });
  },
  robot(g, s, f) {
    s('main', () => {
      g.roundRect(-0.6, -0.5, 1.2, 0.85, 0.2);
      g.moveTo(0, -0.5);
      g.lineTo(0, -0.8);
      g.roundRect(-0.35, 0.48, 0.7, 0.42, 0.1);
      const a = f ? -0.1 : 0.6;
      g.moveTo(0.4, 0.6);
      g.lineTo(0.85, a);
      g.moveTo(-0.4, 0.6);
      g.lineTo(-0.85, 0.5 - a);
    });
    s('accent', () => {
      for (const m of [-1, 1]) {
        g.moveTo(m * 0.26 + 0.12, -0.12);
        g.arc(m * 0.26, -0.12, 0.12, 0, PI2);
      }
      g.moveTo(0.07, -0.87);
      g.arc(0, -0.87, 0.07, 0, PI2);
    });
  },
  bed(g, s) {
    s('main', () => {
      g.roundRect(-0.9, -0.45, 1.8, 0.95, 0.45);
      g.moveTo(-0.6, 0.22);
      g.lineTo(0.62, 0.22);
    });
    s('accent', () => {
      g.moveTo(-0.33, 0);
      g.arc(-0.48, 0, 0.15, 0, PI2);
      g.moveTo(0.3, -0.75);
      g.lineTo(0.62, -0.75);
      g.lineTo(0.3, -0.55);
      g.lineTo(0.62, -0.55);
    });
  },
  chicken(g, s, f) {
    s('main', () => {
      g.moveTo(-0.15, 0.25);
      g.bezierCurveTo(-0.6, -0.2, -0.3, -0.95, 0.25, -0.85);
      g.bezierCurveTo(0.85, -0.75, 0.85, 0, 0.2, 0.12);
      g.lineTo(-0.5, 0.75);
      g.moveTo(-0.15, 0.25);
      g.lineTo(-0.62, 0.62);
      g.moveTo(-0.42, 0.82);
      g.arc(-0.55, 0.78, 0.13, 0, PI2);
    });
    s('accent', () => {
      const k = f ? 0.1 : 0;
      g.moveTo(0.1, -0.6 + k);
      g.quadraticCurveTo(0.5, -0.62 + k, 0.52, -0.25 + k);
    });
  },
  star(g, s) {
    s('main', () => {
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        const r = i % 2 ? 0.38 : 0.85;
        g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      g.closePath();
    });
    s('accent', () => {
      g.ellipse(0, 0, 0.98, 0.3, -0.4, 0.3, Math.PI - 0.3);
    });
  },
};

function drawIcon(
  g: G,
  icon: Icon,
  cx: number,
  cy: number,
  r: number,
  main: number,
  accent: number,
  f = 0,
  ink = false,
): void {
  const lw = Math.max(2, r * 0.11);
  ICONS[icon](
    g,
    (kind, path) => {
      const color = kind === 'main' ? main : accent;
      g.save();
      g.beginPath();
      g.translate(cx, cy);
      g.scale(r, r);
      path();
      g.restore(); // 획 굵기는 배율 밖에서
      if (ink) {
        g.lineJoin = g.lineCap = 'round';
        g.lineWidth = lw;
        g.strokeStyle = css(color);
        g.stroke();
      } else tube(g, color, lw);
    },
    f,
  );
}

function ink(
  g: G,
  text: string,
  x: number,
  y: number,
  size: number,
  maxW: number,
  fill: string,
  font: string,
): void {
  g.font = `900 ${size}px ${font}`;
  const w = g.measureText(text).width;
  if (w > maxW) g.font = `900 ${(size * maxW) / w}px ${font}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.shadowBlur = 0;
  g.fillStyle = fill;
  g.fillText(text, x, y);
}

// 비 자국과 때
function grime(g: G, w: number, h: number, rng: Rng, n: number): void {
  for (let i = 0; i < n; i++) {
    const x = rng.range(0, w);
    const len = rng.range(0.2, 0.9) * h;
    const grad = g.createLinearGradient(0, 0, 0, len);
    grad.addColorStop(0, `rgba(0,0,0,${rng.range(0.12, 0.4).toFixed(2)})`);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(x, 0, rng.range(1, 5), len);
  }
}

function ground(g: G, w: number, h: number, top: string, bottom: string): void {
  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, top);
  grad.addColorStop(1, bottom);
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
}

export function drawRow(g: G, c: WallCell, rng: Rng): void {
  const { pw: w, ph: h } = c;
  const col = hex(c.color);
  const font = fontStack(c.font);
  const subFont = fontStack(c.subFont);
  const band = c.kind === 'band';
  const iconR = band ? h * 0.36 : 0;
  const iconX = h * 0.56;
  const x0 = band ? h * 1.05 : 0;
  const subW = band ? 92 : 0;
  const tx = x0 + (w - x0 - subW) / 2;
  const tw = (w - x0 - subW) * 0.95;
  const ty = h * 0.54;
  const sx = w - subW / 2 - 6;
  switch (c.style) {
    case 'tube': {
      ground(g, w, h, mixCss(col, BLACK, 0.7), mixCss(col, BLACK, 0.88));
      roundRect(g, 5, 5, w - 10, h - 10, 10);
      tube(g, col, 3);
      glowText(g, c.text, tx, ty, h * 0.72, col, tw, 'tube', 900, font);
      if (band) {
        drawIcon(g, c.icon, iconX, h / 2, iconR, col, WHITE);
        glowText(g, c.sub, sx, ty, h * 0.26, hex('neonAmber'), subW - 8, 'neon', 700, subFont);
      }
      break;
    }
    case 'box': {
      ground(
        g,
        w,
        h,
        mixCss(col, BLACK, col === WHITE_NEON ? 0.35 : 0.08),
        mixCss(col, BLACK, 0.45),
      );
      const dark = mixCss(col, BLACK, 0.9);
      ink(g, c.text, tx, ty, h * 0.82, tw, dark, font);
      if (band) {
        drawIcon(g, c.icon, iconX, h / 2, iconR, BLACK, BLACK, 0, true);
        g.fillStyle = dark;
        g.fillRect(w - subW - 6, 0, subW + 6, h);
        ink(g, c.sub, sx, ty, h * 0.28, subW - 8, mixCss(col, WHITE, 0.6), subFont);
      }
      grime(g, w, h, rng, w / 26);
      break;
    }
    case 'led': {
      ground(g, w, h, mixCss(col, BLACK, 0.35), mixCss(col, BLACK, 0.6));
      g.fillStyle = mixCss(col, WHITE, 0.2);
      for (let i = 0; i < 3; i++) g.fillRect(0, 4 + i * (h - 10) * 0.5, w, 2);
      ink(g, c.text, tx, ty, h * 0.82, tw, PRINT, font);
      if (band) {
        drawIcon(g, c.icon, iconX, h / 2, iconR, WHITE, hex('neonAmber'), 0, true);
        ink(g, c.sub, sx, ty, h * 0.28, subW - 8, css(hex('neonAmber')), subFont);
      }
      g.fillStyle = 'rgba(0,0,0,0.28)';
      for (let y = 0; y < h; y += 4) g.fillRect(0, y, w, 1);
      for (let x = 0; x < w; x += 4) g.fillRect(x, 0, 1, h);
      break;
    }
    case 'cloth': {
      const warm = hex('windowWarm');
      ground(g, w, h, mixCss(warm, BLACK, 0.2), mixCss(warm, BLACK, 0.5));
      for (let i = 0; i < w / 30; i++) {
        g.fillStyle = `rgba(0,0,0,${rng.range(0.03, 0.14).toFixed(2)})`;
        g.fillRect(rng.range(0, w), 0, rng.range(4, 18), h);
      }
      const brush = mixCss(col, BLACK, 0.55);
      ink(g, c.text, tx, ty, h * 0.86, tw, brush, font);
      if (band) {
        drawIcon(g, c.icon, iconX, h / 2, iconR, 0x101010, hex('neonRed'), 0, true);
        ink(g, c.sub, sx, ty, h * 0.34, subW - 8, brush, font);
      }
      break;
    }
    default: {
      ground(g, w, h, mixCss(WHITE, BLACK, 0.3), mixCss(WHITE, BLACK, 0.5));
      const block = band ? h * 1.05 : h * 0.16;
      g.fillStyle = mixCss(col, BLACK, 0.15);
      g.fillRect(0, 0, block, h);
      g.fillRect(0, h * 0.9, w, h * 0.1);
      ink(
        g,
        c.text,
        tx + (band ? 0 : block / 2),
        h * 0.48,
        h * 0.76,
        tw - (band ? 0 : block),
        mixCss(col, BLACK, 0.45),
        font,
      );
      if (band) {
        drawIcon(g, c.icon, h * 0.52, h * 0.47, iconR, WHITE, WHITE, 0, true);
        ink(g, c.sub, sx, h * 0.48, h * 0.27, subW - 8, mixCss(BLACK, WHITE, 0.15), subFont);
      }
      grime(g, w, h, rng, w / 14);
    }
  }
}

function drawBlade(g: G, c: WallCell, rng: Rng): void {
  const { pw: w, ph: h } = c;
  const col = hex(c.color);
  const word = Array.from(c.text);
  const glyphs = word.length < 3 ? [...word, ...word] : word;
  const box = c.style === 'box';
  if (box)
    ground(g, w, h, mixCss(col, BLACK, col === WHITE_NEON ? 0.35 : 0.08), mixCss(col, BLACK, 0.45));
  else ground(g, w, h, mixCss(col, BLACK, 0.68), mixCss(col, BLACK, 0.85));
  const step = (h - 12) / glyphs.length;
  glyphs.forEach((ch, i) => {
    const y = 6 + step * (i + 0.54);
    const size = Math.min(step * 0.96, w * 1.0);
    if (box) ink(g, ch, w / 2, y, size, w * 0.92, mixCss(col, BLACK, 0.92), fontStack(c.font));
    else
      glowText(
        g,
        ch,
        w / 2,
        y,
        size * 0.9,
        col,
        w * 0.84,
        i % 2 ? 'neon' : 'tube',
        900,
        fontStack(c.font),
      );
  });
  if (box) grime(g, w, h, rng, 6);
  roundRect(g, 4, 4, w - 8, h - 8, 6);
  tube(g, box ? WHITE : col, 2.5);
}

function drawPoster(g: G, c: WallCell, rng: Rng): void {
  const { pw: w, ph: h } = c;
  const back = hex(c.accent);
  const col = hex(c.color);
  ground(g, w, h, mixCss(back, BLACK, 0.15), mixCss(back, BLACK, 0.72));
  g.fillStyle = mixCss(back, WHITE, 0.25);
  g.globalAlpha = 0.28;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * PI2 + rng.range(0, 0.2);
    g.beginPath();
    g.moveTo(w / 2, h * 0.36);
    g.arc(w / 2, h * 0.36, h, a, a + 0.22);
    g.fill();
  }
  g.globalAlpha = 1;
  g.beginPath();
  g.arc(w / 2, h * 0.36, w * 0.4, 0, PI2);
  g.fillStyle = mixCss(back, BLACK, 0.78);
  g.fill();
  drawIcon(g, c.icon, w / 2, h * 0.36, w * 0.31, col, WHITE);
  const font = fontStack(c.font);
  g.lineJoin = 'round';
  ink(g, c.text, w / 2, h * 0.76, w * 0.36, w * 0.94, PRINT, font);
  g.fillStyle = css(col);
  g.fillRect(0, h * 0.875, w, h * 0.125);
  ink(g, c.sub, w / 2, h * 0.942, w * 0.115, w * 0.9, css(BLACK), fontStack(c.subFont));
}

function drawMover(g: G, c: WallCell): void {
  const w = c.pw / 2;
  const h = c.ph;
  for (const f of [0, 1]) {
    g.save();
    g.beginPath();
    g.rect(f * w, 0, w, h);
    g.clip();
    g.translate(f * w, 0);
    ground(g, w, h, mixCss(hex(c.color), BLACK, 0.72), mixCss(hex(c.accent), BLACK, 0.8));
    roundRect(g, 7, 7, w - 14, h - 14, 14);
    tube(g, hex(f ? c.accent : c.color), 4);
    drawIcon(g, c.icon, w / 2, h / 2, w * 0.36, hex(c.color), hex(c.accent), f);
    g.restore();
  }
}

function drawHolo(g: G, c: WallCell): void {
  const s = c.pw;
  const col = hex(c.color);
  drawIcon(g, c.icon, s / 2, s * 0.37, s * 0.27, col, WHITE);
  glowText(g, c.text, s / 2, s * 0.82, s * 0.26, col, s * 0.8, 'neon', 900, fontStack(c.font));
  g.beginPath();
  g.ellipse(s / 2, s * 0.37, s * 0.45, s * 0.32, 0, 0.5, Math.PI - 0.5);
  tube(g, col, 2);
}

function drawTicker(g: G, c: WallCell): void {
  const { pw: w, ph: h } = c;
  ground(g, w, h, mixCss(hex(c.color), BLACK, 0.88), mixCss(hex(c.color), BLACK, 0.88));
  ink(g, c.text, w / 2, h * 0.54, h * 0.86, w * 0.96, css(hex(c.color)), fontStack(c.font));
}

function drawRoof(g: G, c: WallCell): void {
  const { pw: w, ph: h } = c;
  const col = hex(c.color);
  const acc = hex(c.accent);
  const grad = g.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, mixCss(acc, BLACK, 0.35));
  grad.addColorStop(1, mixCss(col, BLACK, 0.78));
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
  drawIcon(g, c.icon, w * 0.22, h * 0.46, h * 0.36, col, WHITE);
  glowText(g, c.text, w * 0.68, h * 0.4, h * 0.42, col, w * 0.56, 'neon', 900, fontStack(c.font));
  g.fillStyle = css(acc);
  g.fillRect(w * 0.42, h * 0.64, w * 0.52, 4);
  ink(g, c.sub, w * 0.68, h * 0.79, h * 0.16, w * 0.52, PRINT, fontStack(c.subFont));
  roundRect(g, 6, 6, w - 12, h - 12, 8);
  tube(g, acc, 4);
}

function drawBlob(g: G, c: WallCell): void {
  const r = c.pw / 2;
  const grad = g.createRadialGradient(r, r, 0, r, r, r);
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    const v = Math.round(255 * (1 - t * t) ** 2);
    grad.addColorStop(t, `rgb(${v},${v},${v})`);
  }
  g.fillStyle = grad;
  g.fillRect(0, 0, c.pw, c.ph);
}

function bake(cat: WallCatalog): HTMLCanvasElement | null {
  const canvas = document.createElement('canvas');
  canvas.width = cat.width;
  canvas.height = cat.height;
  const g = canvas.getContext('2d');
  if (!g) return null;
  g.fillStyle = css(BLACK);
  g.fillRect(0, 0, cat.width, cat.height);
  const rng = createRng(2088);
  for (const c of cat.cells) {
    g.save();
    g.beginPath();
    g.rect(c.px, c.py, c.pw, c.ph);
    g.clip();
    g.translate(c.px, c.py);
    if (c.kind === 'band' || c.kind === 'tag') drawRow(g, c, rng);
    else if (c.kind === 'blade') drawBlade(g, c, rng);
    else if (c.kind === 'poster') drawPoster(g, c, rng);
    else if (c.kind === 'mover') drawMover(g, c);
    else if (c.kind === 'holo') drawHolo(g, c);
    else if (c.kind === 'ticker') drawTicker(g, c);
    else if (c.kind === 'roof') drawRoof(g, c);
    else drawBlob(g, c);
    g.restore();
  }
  return canvas;
}

// 글꼴을 받은 뒤 부른다. 컨텍스트를 되찾으면 다시 굽는다
export function buildWallAtlas(
  cat: WallCatalog,
  renderer: THREE.WebGLRenderer,
): THREE.CanvasTexture | null {
  const first = bake(cat);
  if (!first) return null;
  const tex = new THREE.CanvasTexture(first);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  const drop = (): void => {
    const c = tex.image;
    c.width = c.height = 0;
  };
  tex.onUpdate = drop; // 올린 뒤 원본(16 MB)은 필요 없다
  const again = (): void => {
    const c = bake(cat);
    if (!c) return;
    tex.image = c;
    tex.needsUpdate = true;
  };
  const el = renderer.domElement;
  el.addEventListener('webglcontextrestored', again);
  tex.addEventListener('dispose', () => el.removeEventListener('webglcontextrestored', again));
  return tex;
}
