// 옛 서울역사: 가운데 높은 정면 현관(큰 아치 창과 시계), 녹청 돔과 네 귀의 작은 탑, 슬레이트 지붕을 얹은 두 날개
import { UNIT_CYL12, UNIT_CYL8, UNIT_DOME, UNIT_DOME_FINE, type Style, type V3 } from '../builder';
import { FACADE, fitCells } from '../params';
import { face, frame, hipRoof } from '../seoul';
import { band, plain, rectOutline, style, walls, wash } from '../shapes';
import type { LandmarkCtx } from './kit';

const BRICK = 0x5c2a1e;

export function stationHall(c: LandmarkCtx): void {
  const { spec, g, lv } = c;
  const W = spec.w;
  const D = spec.d;
  const H = spec.h;
  const y0 = spec.baseY;
  const P = frame(spec.x, spec.z, spec.rotY + Math.PI); // 정면을 남쪽(명소 칩 카메라 쪽)으로
  const plinth = H * 0.07;
  const bodyH = H * 0.5;
  const wingH = H * 0.54;
  const bd = D * 0.86;
  const trim = plain(0x8f897c, 0.85);
  const slate = plain(0x2b3136, 0.7);
  const crown = wash(0x8f897c, y0 + bodyH, 1.1, H * 0.2);
  const copper = wash(0x3f5a50, y0 + bodyH, 2.2, H * 0.22);
  const lampGlass = wash(0x3a2c1c, y0, 16, H); // 낮에는 어두운 유리, 밤에는 대합실 불빛
  const brick = (len: number, cell = 0): Style => {
    const { cellW } = fitCells(len, cell || 3);
    return style(FACADE.brick, BRICK, {
      cellW,
      cellH: (bodyH - plinth) / 2,
      winW: cell ? 1.5 : 0,
      winH: 3,
      windowY: y0 + plinth,
      seed: 0.1,
      lit: 1.4,
    });
  };
  const block = (lx: number, lz: number, w: number, d: number, h: number, cell: number): void => {
    const [x, , z] = P(lx, 0, lz);
    const o = rectOutline(x, z, w, d, spec.rotY);
    walls(g, o, y0, y0 + plinth, () => wash(0x6b675e, y0, 3.2, H * 0.12)); // 화강석 기단
    walls(g, o, y0 + plinth, y0 + h, (_i, len) => brick(len, cell));
    band(g, o, y0 + h - 0.9, 0.9, 0.2, trim);
    if (lv === 2) return;
    if (cell > 0) band(g, o, y0 + plinth, 0.3, 0.12, trim); // 현관은 문 앞을 가로지르지 않게 비운다
    band(g, o, y0 + plinth + (bodyH - plinth) / 2, 0.35, 0.12, trim);
  };

  block(0, 0, W * 0.68, bd, bodyH, 3.2);
  const [bx, , bz] = P(0, 0, 0);
  g.cap(rectOutline(bx, bz, W * 0.68, bd, spec.rotY).pts, y0 + bodyH, slate);
  const ww = W * 0.16;
  for (const sgn of [-1, 1]) {
    const lx = sgn * W * 0.41;
    block(lx, 0, ww, D * 0.97, wingH, 3.2);
    const Q = (qx: number, y: number, qz: number): V3 => P(lx + qx, y, qz);
    hipRoof(g, Q, ww / 2 + 0.1, D * 0.485 + 0.1, y0 + wingH, H * 0.13, slate);
  }

  const fz = -D / 2 + 0.35; // 처마가 발자국 안에 들게 살짝 들임
  const pw = W * 0.28;
  const pd = D * 0.3;
  const ph = bodyH * 1.28;
  block(0, fz + pd / 2, pw, pd, ph, 0);
  const ridge = y0 + ph + 3;
  const eave = y0 + ph;
  const mid = P(0, y0 + ph + 0.5, fz + pd / 2);
  for (const z of [fz, fz + pd])
    face(g, [P(-pw / 2, eave, z), P(pw / 2, eave, z), P(0, ridge, z)], crown, mid);
  for (const sgn of [-1, 1])
    face(
      g,
      [
        P((sgn * pw) / 2, eave, fz),
        P(0, ridge, fz),
        P(0, ridge, fz + pd),
        P((sgn * pw) / 2, eave, fz + pd),
      ],
      slate,
      mid,
    );

  const aw = pw * 0.3;
  const top = y0 + ph * 0.76;
  const spring = top - aw;
  const n = lv === 0 ? 12 : 6;
  const arc = (r: number, z: number): V3[] => {
    const out: V3[] = [P(-r, y0 + 0.4, z), P(r, y0 + 0.4, z)];
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI;
      out.push(P(Math.cos(a) * r, spring + Math.sin(a) * r, z));
    }
    return out;
  };
  const inside = P(0, spring, fz + 1);
  face(g, arc(aw + 0.6, fz - 0.03), trim, inside);
  face(g, arc(aw, fz - 0.06), lampGlass, inside);
  if (lv < 2) {
    const bar = (a: V3, b: V3): void => g.beam(a, b, 0.22, 0.12, [0, 1, 0], trim);
    const z = fz - 0.1;
    bar(P(-aw, spring, z), P(aw, spring, z));
    for (const f of [-0.33, 0.33]) bar(P(aw * f, y0 + 0.4, z), P(aw * f, spring, z));
    for (const a of [0.25, 0.5, 0.75])
      bar(P(0, spring, z), P(Math.cos(a * Math.PI) * aw, spring + Math.sin(a * Math.PI) * aw, z));
    const disc = (r: number, dz: number, s: Style): void => {
      const pts: V3[] = [];
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        pts.push(P(Math.cos(a) * r, top + 1.7 + Math.sin(a) * r, fz - dz));
      }
      face(g, pts, s, inside);
    };
    disc(1.15, 0.04, trim);
    disc(0.9, 0.07, wash(0xb0a898, y0, 2.6, H * 2));
  }

  const r = D * 0.29;
  const drumH = H * 0.14;
  const domeY = y0 + bodyH + drumH;
  const domeRise = H * 0.27;
  const dz = D * 0.08; // 현관 지붕 뒤로 물러난 돔
  const [dx, , dzw] = P(0, 0, dz);
  g.place(UNIT_CYL12, dx, y0 + bodyH, dzw, r, drumH, r, 0, crown);
  g.place(
    lv === 0 ? UNIT_DOME_FINE : UNIT_DOME,
    dx,
    domeY,
    dzw,
    r * 1.05,
    domeRise,
    r * 1.05,
    0,
    copper,
  );
  const lantern = y0 + H - (domeY + domeRise);
  g.place(UNIT_CYL8, dx, domeY + domeRise - 0.3, dzw, r * 0.16, lantern + 0.3, r * 0.16, 0, trim);
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const [x, , z] = P(sx * r * 0.98, 0, dz + sz * r * 0.98);
      const t = r * 0.2;
      g.place(UNIT_CYL8, x, y0 + bodyH, z, t, drumH * 1.15, t, 0, crown);
      g.place(UNIT_DOME, x, y0 + bodyH + drumH * 1.15, z, t * 1.1, t * 1.5, t * 1.1, 0, copper);
    }
  if (lv === 2) return;
  for (let k = 0; k < 8; k++) {
    const a = ((k + 0.5) / 8) * Math.PI * 2;
    const [x, , z] = P(Math.cos(a) * r, 0, dz + Math.sin(a) * r);
    g.box(
      x,
      y0 + bodyH + drumH * 0.2,
      z,
      1.1,
      drumH * 0.6,
      0.5,
      spec.rotY - a + Math.PI / 2,
      lampGlass,
    );
  }
}
