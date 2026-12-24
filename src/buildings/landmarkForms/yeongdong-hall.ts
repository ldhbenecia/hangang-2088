import { NEON } from '../../core/palette';
import type { Style } from '../builder';
import { frame } from '../seoul';
import { FACADE } from '../params';
import { ROOF } from '../roofPlan';
import { band, glow, plain, rectOutline, style, type P2 } from '../shapes';
import type { LandmarkCtx } from './kit';
import { coexMediaWrap, frontFrame } from './coexWrap';

export { coexMediaWrap } from './coexWrap';

function ribbon(c: LandmarkCtx, path: readonly P2[], y0: number, y1: number, s: Style): void {
  let u = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i] as P2;
    const b = path[i + 1] as P2;
    c.g.wall(a.x, a.z, b.x, b.z, y0, y1, u, s);
    u += Math.hypot(b.x - a.x, b.z - a.z);
  }
}

// 코엑스: 낮고 넓은 전시장. 상점 띠가 도는 기단 위에 창 없는 전시홀 매스와 얇게 튀어나온 지붕판, 정면 가운데 유리 아트리움,
// 정면 왼쪽 모서리를 감싸는 대형 미디어 파사드
export function yeongdongHall(c: LandmarkCtx): void {
  const { spec, g, lv } = c;
  const H = spec.h;
  const y0 = spec.baseY;
  const { rot, W, D } = frontFrame(spec);
  const P = frame(spec.x, spec.z, rot);
  const at = (lx: number, lz: number): P2 => {
    const p = P(lx, 0, lz);
    return { x: p[0], z: p[2] };
  };
  const box = (lx: number, lz: number, w: number, d: number, ya: number, yb: number, s: Style) => {
    const p = at(lx, lz);
    g.box(p.x, ya, p.z, w, yb - ya, d, rot, s);
  };
  const podH = H * 0.42;
  const hallTop = y0 + H * 0.86;
  const panel = plain(0x30363c, 0.45);
  const wall0 = c.wall(W, 0);
  box(0, 0, W, D, y0, y0 + podH, wall0);
  box(0, D * 0.04, W * 0.92, D * 0.8, y0 + podH, hallTop, panel);
  const hall = rectOutline(at(0, D * 0.04).x, at(0, D * 0.04).z, W * 0.92, D * 0.8, rot);
  if (lv < 2)
    for (const f of [0.3, 0.65])
      band(g, hall, y0 + podH + (hallTop - y0 - podH) * f, 0.5, 0.1, plain(0x1c2024, 0.5));
  const roofY = hallTop;
  box(0, D * 0.02, W * 0.97, D * 0.9, roofY, roofY + H * 0.05, plain(0x5a5e62, 0.55));
  const roof = rectOutline(at(0, D * 0.02).x, at(0, D * 0.02).z, W * 0.97, D * 0.9, rot);
  const top = style(FACADE.roof, 0x3c4144, {
    cellW: W * 0.97,
    cellH: D * 0.9,
    winW: ROOF.solar + 8 * ROOF.garden,
    winH: W * 0.12,
    seed: 0.31,
  });
  const mid = at(0, D * 0.02);
  g.roof(roof.pts, roofY + H * 0.05 + 0.05, top, mid.x, mid.z, rot);
  if (lv < 2)
    for (let k = 0; k < 4; k++)
      box(
        (k - 1.5) * W * 0.21,
        D * 0.36,
        W * 0.1,
        D * 0.07,
        roofY + H * 0.05,
        roofY + H * 0.05 + 3.2,
        plain(0x4c5254, 0.6),
      ); // 전시홀 공조기
  const cyan = glow(NEON.neonCyan.hex, 0.9); // 지붕판 테두리, 블룸 문턱 아래
  if (lv < 2) band(g, roof, roofY - 0.05, 0.3, 0.12, cyan);
  const aw = W * 0.2;
  const ad = D * 0.24;
  const glass = { ...c.wall(aw, 1), color: plain(0x4c6a78).color };
  box(W * 0.08, -D / 2 + ad / 2 + 0.5, aw, ad, y0, y0 + H, glass);
  box(W * 0.08, -D / 2 + ad / 2 + 0.5, aw + 1, ad + 1, y0 + H, y0 + H + 0.6, plain(0x5a5e62, 0.55));
  if (lv < 2) {
    const atr = rectOutline(
      at(W * 0.08, -D / 2 + ad / 2 + 0.5).x,
      at(W * 0.08, -D / 2 + ad / 2 + 0.5).z,
      aw,
      ad,
      rot,
    );
    band(g, atr, y0 + H - 0.6, 0.3, 0.1, glow(NEON.windowWarm.hex, 1.0));
  }
  if (lv < 2) {
    const pod = rectOutline(spec.x, spec.z, spec.w, spec.d, spec.rotY);
    band(g, pod, y0 + 0.8, 3.2, 0.06, glow(NEON.windowWarm.hex, 0.55)); // 상점가 유리 띠, 밤에 기단 둘레가 읽히게
  }
  const m = coexMediaWrap(spec, lv === 2 ? 2 : 6);
  const led = style(FACADE.curtain, 0x22303a, {
    cellW: 1.6,
    cellH: 1.6,
    winW: 1.3,
    winH: 1.2,
    lit: 0.85,
    seed: 88,
  }); // 꺼진 LED 판: 낮엔 반사 유리, 밤엔 옅은 픽셀 격자
  ribbon(c, m.path, m.y0, m.y1, led);
  if (lv === 2) return;
  const lift = m.path.map((p, i) => {
    const q = m.path[Math.min(i + 1, m.path.length - 1)] as P2;
    const r = m.path[Math.max(i - 1, 0)] as P2;
    const tx = q.x - r.x;
    const tz = q.z - r.z;
    const l = Math.hypot(tx, tz) || 1;
    return { x: p.x - (tz / l) * 0.15, z: p.z + (tx / l) * 0.15 };
  });
  const bezel = glow(NEON.neonCyan.hex, 1.0);
  ribbon(c, lift, m.y0 - 0.5, m.y0, bezel);
  ribbon(c, lift, m.y1, m.y1 + 0.5, bezel);
}
