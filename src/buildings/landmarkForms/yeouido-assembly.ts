import { NEON, TERRAIN_COLORS } from '../../core/palette';
import { UNIT_CYL12, UNIT_CYL8, UNIT_DOME, UNIT_DOME_FINE, type Style } from '../builder';
import { wash } from '../shapes';
import { frame } from '../seoul';
import { band, glow, plain, rectOutline } from '../shapes';
import type { LandmarkCtx } from './kit';

const GRANITE = 0x77736b;
const PATINA = 0x36695f; // 청동 돔의 녹청

// 국회의사당: 낮고 넓은 화강암 몸체를 네모 기둥 열주가 두르고, 납작한 청록 돔이 지붕 위로 솟는다.
// 부지 뒤쪽(로컬 +z)에 몸체를 두고 정면(-z)에는 계단과 잔디 앞마당을 둔다
export function yeouidoAssembly(c: LandmarkCtx): void {
  const { spec, g, lv } = c;
  const W = spec.w;
  const D = spec.d;
  const H = spec.h;
  const y0 = spec.baseY;
  const stone = plain(GRANITE, 0.8);
  const bW = Math.min(W * 0.86, 76);
  const bD = Math.min(bW * 0.6, D * 0.6, D - 12); // 남는 앞쪽이 앞마당
  const cz = D / 2 - bD / 2 - 3;
  const F = frame(spec.x, spec.z, spec.rotY);
  const P = (lx: number, lz: number): [number, number] => {
    const p = F(lx, 0, lz + cz);
    return [p[0], p[2]];
  };
  const [ox, oz] = P(0, 0);
  const box = (lx: number, lz: number, w: number, h: number, d: number, y: number, s = stone) => {
    const [x, z] = P(lx, lz);
    g.box(x, y, z, w, h, d, spec.rotY, s);
  };
  g.box(spec.x, y0, spec.z, W, 0.3, D, spec.rotY, plain(0x4a4842, 0.9));
  const baseH = H * 0.08;
  const slabH = H * 0.06;
  const r = bD * 0.42;
  const drumH = H * 0.07;
  const rise = r * 0.62;
  const colTop = Math.max(y0 + H * 0.45, y0 + H - 1.2 - rise - drumH - slabH); // 돔 꼭대기 장식이 스펙 높이에 닿게
  const roofY = colTop + slabH;
  g.box(ox, y0, oz, bW, baseH, bD, spec.rotY, wash(0x5e5a54, y0, 2.4, baseH), true);
  const steps = lv === 2 ? 2 : 5;
  const stairD = Math.min(10, D - bD - 3.5);
  for (let k = 0; k < steps; k++) {
    const d = stairD * (1 - k / steps);
    box(0, -bD / 2 - d / 2, bW * 0.5, (baseH * (k + 1)) / steps, d, y0);
  }
  forecourt(c, P, bW, bD, D / 2 + cz, stairD);
  const iW = bW * 0.84;
  const iD = bD * 0.74;
  const wall = c.wall(iW, 1);
  const bodyStyle = wall.winW > 0 ? { ...wall, color: stone.color } : stone;
  g.box(ox, y0 + baseH, oz, iW, colTop - y0 - baseH, iD, spec.rotY, bodyStyle);
  const sx = (bW - 3) / 2;
  const sz = (bD - 3) / 2;
  const colW = lv === 2 ? 2.2 : 1.8;
  const colStyle = wash(0x9c988c, y0 + baseH, 3, (colTop - y0) * 0.5);
  const nx = lv === 2 ? 5 : 8;
  const nz = lv === 2 ? 3 : 6;
  const column = (lx: number, lz: number): void =>
    box(lx, lz, colW, colTop - y0 - baseH, colW, y0 + baseH, colStyle);
  for (let i = 0; i < nx; i++) {
    const lx = -sx + (2 * sx * i) / (nx - 1);
    column(lx, -sz);
    column(lx, sz);
  }
  for (let i = 1; i < nz - 1; i++) {
    const lz = -sz + (2 * sz * i) / (nz - 1);
    column(-sx, lz);
    column(sx, lz);
  }
  g.box(ox, colTop, oz, bW, slabH, bD, spec.rotY, stone, true);
  const slab = rectOutline(ox, oz, bW, bD, spec.rotY);
  band(g, slab, roofY - slabH * 0.35, slabH * 0.2, 0.15, plain(0x4e4c46, 0.85));
  const segs = lv === 2 ? UNIT_CYL8 : UNIT_CYL12;
  g.place(segs, ox, roofY, oz, r * 1.08, drumH * 0.4, r * 1.08, 0, stone);
  g.place(segs, ox, roofY + drumH * 0.4, oz, r, drumH * 0.6, r, 0, stone);
  const domeY = roofY + drumH;
  const dome = lv === 0 ? UNIT_DOME_FINE : UNIT_DOME;
  g.place(dome, ox, domeY, oz, r, rise, r, 0, wash(PATINA, domeY, 1.6, rise * 0.5));
  g.place(
    UNIT_CYL8,
    ox,
    domeY + rise - 0.3,
    oz,
    r * 0.1,
    y0 + H - domeY - rise + 0.3,
    r * 0.1,
    0,
    stone,
  );
  if (lv === 2) return;
  const ring = glow(NEON.neonCyan.hex, 0.8); // 돔 테두리 야간 띠, 블룸 문턱 아래
  g.place(segs, ox, domeY - 0.4, oz, r * 1.01, 0.4, r * 1.01, 0, ring);
  if (lv === 0) {
    const body = rectOutline(ox, oz, iW, iD, spec.rotY);
    band(g, body, y0 + baseH + 0.2, 0.25, 0.1, glow(NEON.windowWarm.hex, 0.7));
  }
}

// 앞마당: 가운데 진입로 양옆에 잔디와 분수 못, 앞 끝에 깃대 둘. 몸체 옆 남는 땅도 잔디로 덮는다
function forecourt(
  c: LandmarkCtx,
  P: (lx: number, lz: number) => [number, number],
  bW: number,
  bD: number,
  depth: number, // 몸체 중심에서 부지 앞 끝까지
  stairD: number,
): void {
  const { spec, g, lv } = c;
  const y0 = spec.baseY;
  const W = spec.w;
  const put = (lx: number, lz: number, w: number, h: number, d: number, y: number, s: Style) => {
    const [x, z] = P(lx, lz);
    g.box(x, y, z, w, h, d, spec.rotY, s);
  };
  const lawn = plain(TERRAIN_COLORS.park, 0.95);
  const near = -bD / 2 - stairD - 1;
  const far = -depth + 2;
  const courtD = near - far;
  const road = 12;
  put(0, (near + far) / 2, road, 0.4, courtD + 2, y0, plain(0x8a867e, 0.85));
  const sideW = (W - bW) / 2 - 2;
  if (sideW > 2)
    for (const sgn of [-1, 1]) put(sgn * (W / 2 - 1 - sideW / 2), 0, sideW, 0.45, bD, y0, lawn);
  if (courtD < 4) return;
  const lw = (W - road - 6) / 2;
  const basin = plain(0x6a675f, 0.8);
  const water = lv === 2 ? plain(0x23485c, 0.2) : glow(0x2f7fa6, 0.35); // 밤에 조명 받은 분수 물
  for (const sgn of [-1, 1]) {
    const lx = sgn * (road / 2 + 1 + lw / 2);
    const lz = (near + far) / 2;
    put(lx, lz, lw, 0.45, courtD, y0, lawn);
    const r = Math.min(courtD * 0.32, lw * 0.25, 6);
    if (r < 1.5) continue;
    const [fx, fz] = P(lx, lz);
    const seg = lv === 0 ? UNIT_CYL12 : UNIT_CYL8;
    g.place(seg, fx, y0, fz, r, 0.9, r, 0, basin);
    g.place(seg, fx, y0 + 0.9, fz, r * 0.86, 0.05, r * 0.86, 0, water);
    if (lv !== 2) g.place(UNIT_CYL8, fx, y0 + 0.9, fz, 0.35, 3.2, 0.35, 0, glow(0xcfe8f4, 0.6)); // 물기둥
  }
  if (lv === 2) return;
  const poleH = Math.min(spec.h * 0.45, 18);
  for (const sgn of [-1, 1]) {
    const [x, z] = P(sgn * (road / 2 + 1.5), far + 1.5);
    g.place(UNIT_CYL8, x, y0, z, 0.15, poleH, 0.15, 0, plain(0xc8c8c4, 0.5));
    g.box(x, y0 + poleH - 2.2, z, 0.1, 1.9, 2.8, spec.rotY, plain(0xe8e6e0, 0.9)); // 깃발
  }
}
