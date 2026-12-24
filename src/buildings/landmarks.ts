// 위치와 높이 비율만 실제 스카이라인을 따르고 형태는 고유하게, 부지 안에서만 (SEOUL.md 4.5)
import { NEON } from '../core/palette';
import { LANDMARK_DEFS } from '../city/landmarks';
import type { BuildingSpec, LandmarkId, LandmarkKind } from '../city/types';
import {
  UNIT_CYL12,
  UNIT_CYL8,
  UNIT_DOME,
  UNIT_DOME_FINE,
  type GeoBuilder,
  type Style,
  type V3,
} from './builder';
import { gateTower } from './gyeongbok';
import { wash } from './shapes';
import { beacon, prism, type LandmarkCtx, type WallStyle } from './landmarkForms/kit';
import { cross, sub, unit } from './landmarkForms/surface';
import { ongseong as ongseongWall } from './landmarkForms/heunginjimun';
import { stationFront } from './landmarkForms/seoul-station';
import { jongnoTower } from './landmarkForms/jongno-tower';
import { jamsilStadium } from './landmarkForms/jamsil-stadium';
import { sangamStadium } from './landmarkForms/sangam-stadium';
import { dongdaemunPlaza } from './landmarkForms/dongdaemun-plaza';
import { yeouidoAssembly } from './landmarkForms/yeouido-assembly';
import { yeongdongHall } from './landmarkForms/yeongdong-hall';
import { yeouidoGold } from './landmarkForms/yeouido-gold';
import { yeouidoParc1 } from './landmarkForms/yeouido-parc1';
import { band, glow, plain, rectOutline, type P2 } from './shapes';
import { SEOUL_COLORS, frame } from './seoul';

export type { WallStyle };

type Ctx = LandmarkCtx;

export function emitLandmark(
  id: LandmarkId,
  g: GeoBuilder,
  spec: BuildingSpec,
  wall: WallStyle,
  roof: Style,
  lv: 0 | 1 | 2,
): boolean {
  const c: Ctx = { g, spec, wall, roof, lv };
  switch (KIND.get(id)) {
    case 'cityGate':
      cityGate(c, id === 'heunginjimun');
      return true;
    case 'stationHall':
      stationHall(c);
      return true;
  }
  switch (id) {
    case 'yongsan-apex':
      yongsanApex(c);
      return true;
    case 'jamsil-blade':
      jamsilBlade(c);
      return true;
    case 'yeouido-gold':
      yeouidoGold(c);
      return true;
    case 'yeouido-parc1':
      yeouidoParc1(c);
      return true;
    case 'yeouido-assembly':
      yeouidoAssembly(c);
      return true;
    case 'yeongdong-hall':
      yeongdongHall(c);
      return true;
    case 'dongdaemun-plaza':
      dongdaemunPlaza(g, spec, lv);
      return true;
    case 'sangam-stadium':
      sangamStadium(g, spec, lv);
      return true;
    case 'jamsil-stadium':
      jamsilStadium(g, spec, lv);
      return true;
    case 'jongno-tower':
      jongnoTower(g, spec, wall, roof, lv);
      return true;
    default:
      return false;
  }
}

const KIND = new Map<LandmarkId, LandmarkKind>(LANDMARK_DEFS.map((d) => [d.id, d.kind]));

function yongsanApex(c: Ctx): void {
  const { spec, g } = c;
  const W = spec.w;
  const D = spec.d;
  const H = spec.h;
  const y0 = spec.baseY;
  const P = frame(spec.x, spec.z, spec.rotY);
  const at = (lx: number, lz: number): P2 => {
    const p = P(lx, 0, lz);
    return { x: p[0], z: p[2] };
  };
  const legW = W * 0.32;
  const gap = W - 2 * legW;
  const legD = D * 0.9;
  const yM = y0 + H * 0.8;
  for (const sgn of [-1, 1]) {
    const m = at(sgn * (W / 2 - legW / 2), 0);
    prism(c, rectOutline(m.x, m.z, legW, legD, spec.rotY, 3), y0, yM, 0);
  }
  const yA = y0 + H * 0.62;
  const steps = c.lv === 2 ? 3 : 8;
  const archD = legD * 0.85;
  for (let k = 0; k < steps; k++) {
    const ya = yA + ((yM - yA) * k) / steps;
    const yb = yA + ((yM - yA) * (k + 1)) / steps;
    const t = (k + 1) / steps;
    const voidHalf = (gap / 2) * Math.sqrt(Math.max(0, 1 - t * t));
    const fill = gap / 2 - voidHalf;
    if (fill < 0.05) continue;
    for (const sgn of [-1, 1]) {
      const m = at(sgn * (voidHalf + fill / 2), 0);
      g.box(m.x, ya, m.z, fill, yb - ya, archD, spec.rotY, c.wall(fill, 1), true);
    }
  }
  const crown = [
    [0.98, 0.86, 0.08],
    [0.8, 0.72, 0.07],
    [0.6, 0.56, 0.05],
  ] as const;
  let y = yM;
  crown.forEach(([kw, kd, kh], i) => {
    const y1 = i === crown.length - 1 ? y0 + H : y + H * kh;
    prism(c, rectOutline(spec.x, spec.z, W * kw, D * kd, spec.rotY, 4), y, y1, 1, i === 0);
    y = y1;
  });
  beacon(c, spec.x, y0 + H, spec.z);
  for (const f of [0.4, 0.48]) {
    const ry = y0 + H * f;
    const o = rectOutline(spec.x, spec.z, W + 4, legD + 4, spec.rotY, 8);
    band(g, o, ry, 5, 0.8, plain(0x0c0f12, 0.4));
    if (c.lv === 2) continue;
    const cyan = glow(NEON.neonCyan.hex, 1.1);
    band(g, o, ry - 0.05, 0.35, 0.9, cyan);
    band(g, o, ry + 4.7, 0.35, 0.9, cyan);
  }
}

// 실루엣만 연상: 실제 타워의 이음매, 패턴, 크라운 디테일은 넣지 않음 (SEOUL.md 4.5)
function jamsilBlade(c: Ctx): void {
  const { spec, g } = c;
  const H = spec.h;
  const y0 = spec.baseY;
  const S0 = Math.min(spec.w, spec.d) * 0.92;
  const bodyH = H * 0.82;
  const width = (t: number): number => S0 * (1 - 0.6 * Math.pow(t, 1.7));
  const arc = c.lv === 2 ? 2 : 4;
  const n = c.lv === 2 ? 8 : 24;
  const podium = 1 / 24; // 로비 띠 높이를 LOD와 무관하게 고정
  const ts = [0, podium];
  for (let k = 1; k <= n; k++) if (k / n > podium + 1e-6) ts.push(k / n);
  const q = roundedSquare(0.5, 0.22, arc);
  const N = q.length;
  const f = [0];
  for (let i = 0; i < N; i++) {
    const a = q[i] as RoundPt;
    const b = q[(i + 1) % N] as RoundPt;
    f.push((f[i] as number) + Math.hypot(b.x - a.x, b.z - a.z));
  }
  const perim = f[N] as number;
  const cs = Math.cos(spec.rotY);
  const sn = Math.sin(spec.rotY);
  const P = frame(spec.x, spec.z, spec.rotY);
  const ringAt = (t: number): { p: V3[]; n: V3[] } => {
    const w = width(t);
    const dw = (-S0 * 0.6 * 1.7 * Math.pow(t, 0.7)) / bodyH;
    const y = y0 + t * bodyH;
    return {
      p: q.map((v) => P(v.x * w, y, v.z * w)),
      n: q.map((v) => {
        const hx = Math.cos(v.a);
        const hz = Math.sin(v.a);
        const ny = -dw * (hx * v.x + hz * v.z);
        const l = Math.hypot(1, ny);
        return [(hx * cs + hz * sn) / l, ny / l, (hz * cs - hx * sn) / l] as V3;
      }),
    };
  };
  let lo = ringAt(0);
  for (let k = 1; k < ts.length; k++) {
    const hi = ringAt(ts[k] as number);
    const pl = width(ts[k - 1] as number) * perim;
    const st = c.wall(pl, k === 1 ? 0 : 1);
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      const u0 = ((f[i] as number) / perim) * pl;
      const u1 = ((f[i + 1] as number) / perim) * pl;
      const a0 = g.vertex(lo.p[i] as V3, lo.n[i] as V3, u0, st);
      const b0 = g.vertex(lo.p[j] as V3, lo.n[j] as V3, u1, st);
      const b1 = g.vertex(hi.p[j] as V3, hi.n[j] as V3, u1, st);
      const a1 = g.vertex(hi.p[i] as V3, hi.n[i] as V3, u0, st);
      g.tri(a0, b0, b1);
      g.tri(a0, b1, a1);
    }
    lo = hi;
  }
  g.cap(
    lo.p.map((p) => ({ x: p[0], z: p[2] })),
    y0 + bodyH,
    c.roof,
  );
  const yT = y0 + bodyH;
  const top = y0 + H;
  const wT = width(1);
  const m = c.lv === 2 ? 3 : 8;
  const ring = glow(NEON.windowWarm.hex, 2.2);
  const steel = plain(SEOUL_COLORS.steel, 0.35);
  const slit = glow(NEON.windowWarm.hex, 1.4);
  // 몸통 단면을 갈라진 틈 양쪽 반쪽으로 잘라 위로 더 좁히며 이어 올린다. 틈 폭도 단면에 비례해 위상이 일정하다
  const half = (sgn: 1 | -1): RoundPt[] => clipHalf(q, 0.15, sgn);
  for (const sgn of [-1, 1] as const) {
    const h0 = half(sgn);
    const rings: { y: number; w: number; band: boolean }[] = [];
    for (let k = 0; k <= m; k++) {
      const s = k / m;
      const y = yT + (top - yT) * s;
      const w = wT * (1 - 0.55 * Math.pow(s, 1.3));
      rings.push({ y, w, band: false });
      if (k > 0 && k < m)
        rings.push({
          y: y + 0.8,
          w: wT * (1 - 0.55 * Math.pow(s + 0.8 / (top - yT), 1.3)),
          band: true,
        });
    }
    const pts = (r: { y: number; w: number }): V3[] => h0.map((v) => P(v.x * r.w, r.y, v.z * r.w));
    for (let k = 1; k < rings.length; k++) {
      const lo2 = pts(rings[k - 1] as (typeof rings)[number]);
      const hi = rings[k] as (typeof rings)[number];
      const hi2 = pts(hi);
      const pl = (rings[k - 1] as (typeof rings)[number]).w * perim;
      let u = 0;
      for (let i = 0; i < h0.length; i++) {
        const j = (i + 1) % h0.length;
        const slitFace = (h0[i] as RoundPt).a < -9 && (h0[j] as RoundPt).a < -9;
        const st = hi.band ? ring : slitFace ? slit : c.wall(pl, 1);
        const A = lo2[i] as V3;
        const B = lo2[j] as V3;
        const C = hi2[j] as V3;
        const D = hi2[i] as V3;
        const n = unit(cross(sub(B, A), sub(D, A)));
        const len = Math.hypot(B[0] - A[0], B[2] - A[2]);
        const a0 = g.vertex(A, n, u, st);
        const b0 = g.vertex(B, n, u + len, st);
        const b1 = g.vertex(C, n, u + len, st);
        const a1 = g.vertex(D, n, u, st);
        g.tri(a0, b0, b1);
        g.tri(a0, b1, a1);
        u += len;
      }
    }
    const last = rings[rings.length - 1] as (typeof rings)[number];
    const capPts = pts(last).map((p) => ({ x: p[0], z: p[2] }));
    g.cap(capPts, last.y, steel);
    const cx = capPts.reduce((t, p) => t + p.x, 0) / capPts.length;
    const cz = capPts.reduce((t, p) => t + p.z, 0) / capPts.length;
    beacon(c, cx, last.y, cz);
  }
}

// 볼록 다각형을 로컬 x = sgn * g0 평면으로 자른 반쪽. 잘린 면의 점은 a = -10으로 표시
function clipHalf(q: readonly RoundPt[], g0: number, sgn: 1 | -1): RoundPt[] {
  const out: RoundPt[] = [];
  const inside = (p: RoundPt): boolean => sgn * p.x >= g0;
  for (let i = 0; i < q.length; i++) {
    const a = q[i] as RoundPt;
    const b = q[(i + 1) % q.length] as RoundPt;
    if (inside(a)) out.push(a);
    if (inside(a) !== inside(b)) {
      const t = (sgn * g0 - a.x) / (b.x - a.x);
      out.push({ x: sgn * g0, z: a.z + (b.z - a.z) * t, a: -10 });
    }
  }
  return out;
}

// 실루엣과 비례만: 실제 타워의 창, 색띠, 로고는 넣지 않음 (SEOUL.md 4.5)
export function namsanMast(
  g: GeoBuilder,
  x: number,
  y0: number,
  z: number,
  h: number,
  lv: 1 | 2,
): void {
  const concrete = plain(0x8a8c88, 0.75);
  const dark = plain(0x14181c, 0.4);
  const segs = lv === 2 ? UNIT_CYL8 : UNIT_CYL12;
  const shaftTop = y0 + h * 0.62;
  g.place(segs, x, y0, z, 9, h * 0.04, 9, 0, dark);
  g.place(segs, x, y0, z, 4.2, h * 0.35, 4.2, 0, concrete);
  g.place(segs, x, y0 + h * 0.35, z, 3.4, shaftTop - (y0 + h * 0.35), 3.4, 0, concrete);
  const podY = y0 + h * 0.52;
  g.place(segs, x, podY, z, 10, h * 0.025, 10, 0, concrete);
  g.place(segs, x, podY + h * 0.025, z, 9.4, h * 0.045, 9.4, 0, dark);
  g.place(segs, x, podY + h * 0.07, z, 10.5, h * 0.03, 10.5, 0, concrete);
  // 오버뷰에서도 산 위 타워가 읽히도록 야간 표식은 모든 LOD에 그림
  g.place(segs, x, podY + h * 0.06, z, 10.6, 0.8, 10.6, 0, glow(NEON.neonCyan.hex, 1.2));
  g.place(segs, x, shaftTop, z, 6, 1.5, 6, 0, concrete);
  {
    const wash = 0x5fb8b0; // 모두 블룸 문턱 아래로 유지
    const steps = lv === 2 ? 3 : 6;
    for (let i = 0; i < steps; i++) {
      const ya = y0 + h * 0.04 + ((podY - y0 - h * 0.04) * i) / steps;
      const yb = y0 + h * 0.04 + ((podY - y0 - h * 0.04) * (i + 1)) / steps;
      const r = (ya + yb) / 2 < y0 + h * 0.35 ? 4.25 : 3.45;
      g.place(segs, x, ya, z, r, yb - ya, r, 0, glow(wash, 0.5 * (1 - i / steps) + 0.06));
    }
    g.place(segs, x, podY - 0.3, z, 9.8, 0.3, 9.8, 0, glow(0xfff0d8, 0.35));
  }
  g.place(segs, x, shaftTop + 1.5, z, 1.6, h * 0.16, 1.6, 0, plain(0xb8bab6, 0.6));
  g.place(
    segs,
    x,
    shaftTop + 1.5 + h * 0.16,
    z,
    0.7,
    h - (shaftTop - y0) - 1.5 - h * 0.16,
    0.7,
    0,
    plain(0xb8bab6, 0.6),
  );
  g.place(segs, x, y0 + h * 0.86, z, 1.9, 0.6, 1.9, 0, glow(NEON.neonRed.hex, 1.0));
  g.box(x, y0 + h, z, 1.4, 1.4, 1.4, 0, glow(NEON.neonRed.hex, 1.4));
}

export function palaceWall(
  g: GeoBuilder,
  a: P2,
  b: P2,
  ground: (x: number, z: number) => number,
  gate: (a: P2, b: P2) => boolean,
  height = 4,
  width = 1.1,
): void {
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  if (len < 0.5) return;
  const n = Math.max(1, Math.ceil(len / 16));
  const rot = Math.atan2(-(b.z - a.z), b.x - a.x);
  const tile = plain(0x1a1d1f, 0.6);
  for (let i = 0; i < n; i++) {
    const at = (k: number): P2 => ({
      x: a.x + ((b.x - a.x) * k) / n,
      z: a.z + ((b.z - a.z) * k) / n,
    });
    const p = at(i + 0.5);
    if (gate(at(i), at(i + 1))) continue;
    const seg = len / n;
    const y0 = ground(p.x, p.z) - 0.6;
    g.box(
      p.x,
      y0,
      p.z,
      seg + 0.6,
      height + 0.6,
      width,
      rot,
      wash(0x5a5650, y0 + 0.6, 3.2, height * 0.35),
    );
    g.box(p.x, y0 + height + 0.6, p.z, seg + 0.6, 0.5, width + 0.8, rot, tile);
  }
}

function cityGate(c: Ctx, ongseong: boolean): void {
  const { spec, g } = c;
  const P = frame(spec.x, spec.z, spec.rotY);
  const gateD = Math.min(spec.d, spec.w * 0.46);
  const r = spec.w * 0.4;
  const wallT = 3;
  const roomy = spec.d >= gateD + r * 0.75 + wallT;
  const oz = ongseong && roomy ? -(spec.d - gateD) / 2 : 0;
  const [gx, , gz] = P(0, 0, oz);
  const gate: BuildingSpec = { ...spec, x: gx, z: gz, d: gateD };
  gateTower(g, gate, c.lv, [[0, spec.w * 0.09]], true);
  if (ongseong && roomy) ongseongWall(g, spec, oz + gateD / 2, r, 0.8, c.lv);
  if (c.lv === 0) {
    const o = rectOutline(gx, gz, spec.w + 0.4, gateD + 0.4, spec.rotY);
    band(g, o, spec.baseY + spec.h * 0.42 - 0.4, 0.25, 0.08, glow(SEOUL_COLORS.uplight, 0.7));
  }
}

function stationHall(c: Ctx): void {
  const { spec, g } = c;
  const H = spec.h;
  const y0 = spec.baseY;
  const W = spec.w;
  const D = spec.d;
  const brick = wash(SEOUL_COLORS.brick[0], spec.baseY, 3.2, spec.h * 0.16);
  const trim = plain(0xb8b0a0, 0.8);
  const bodyH = H * 0.5;
  const bd = D * 0.9; // 모서리 탑과 정면 현관이 앞으로 나와 보이게 본체를 얕게
  g.box(spec.x, y0, spec.z, W, bodyH, bd, spec.rotY, brick, true);
  const P = frame(spec.x, spec.z, spec.rotY);
  for (const sgn of [-1, 1]) {
    const [x, , z] = P(sgn * W * 0.41, 0, 0);
    g.box(x, y0, z, W * 0.16, H * 0.6, D, spec.rotY, brick);
  }
  stationFront(g, spec, brick, trim, c.lv);
  const body = rectOutline(spec.x, spec.z, W * 0.66, bd, spec.rotY);
  band(g, body, y0 + bodyH - 0.8, 0.8, 0.25, trim);
  if (c.lv < 2) band(g, body, y0 + bodyH * 0.45, 0.5, 0.15, trim);
  const r = D * 0.3;
  const drumH = H * 0.14;
  g.place(UNIT_CYL12, spec.x, y0 + bodyH, spec.z, r, drumH, r, spec.rotY, trim);
  const domeY = y0 + bodyH + drumH;
  const domeRise = H * 0.26;
  const dome = c.lv === 0 ? UNIT_DOME_FINE : UNIT_DOME;
  g.place(dome, spec.x, domeY, spec.z, r * 1.05, domeRise, r * 1.05, 0, plain(0x4a5a52, 0.6));
  const lantern = y0 + H - (domeY + domeRise);
  g.place(UNIT_CYL8, spec.x, domeY + domeRise, spec.z, r * 0.18, lantern, r * 0.18, 0, trim);
  if (c.lv === 2) return;
  const dark = plain(0x0e0d0c, 0.6);
  const n = 9;
  for (let i = 0; i < n; i++) {
    const lx = -W * 0.32 + (W * 0.64 * i) / (n - 1);
    for (const sgn of [-1, 1]) {
      const [x, , z] = P(lx, 0, sgn * (bd / 2 + 0.05));
      g.box(x, y0 + H * 0.08, z, 1.6, H * 0.26, 0.2, spec.rotY, dark);
    }
  }
  if (c.lv === 0) band(g, body, y0 + 0.2, 0.25, 0.1, glow(SEOUL_COLORS.uplight, 0.6));
}

interface RoundPt {
  x: number;
  z: number;
  a: number; // 바깥 법선 각도(로컬)
}

// rectOutline처럼 시계 방향(shoelace 음수)이어야 벽 법선이 바깥을 향함
export function roundedSquare(h: number, r: number, arc: number): RoundPt[] {
  const out: RoundPt[] = [];
  const k = h - r;
  for (const [cx, cz, a0] of [
    [k, -k, 2 * Math.PI],
    [-k, -k, (3 * Math.PI) / 2],
    [-k, k, Math.PI],
    [k, k, Math.PI / 2],
  ] as const) {
    for (let i = 0; i <= arc; i++) {
      const a = a0 - ((Math.PI / 2) * i) / arc;
      out.push({ x: cx + r * Math.cos(a), z: cz + r * Math.sin(a), a });
    }
  }
  return out;
}
