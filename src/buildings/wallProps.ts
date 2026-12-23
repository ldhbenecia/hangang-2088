import { NEON } from '../core/palette';
import type { Side, Tier } from '../city/types';
import type { Bld } from './bld';
import type { GeoBuilder, Style, V3 } from './builder';
import { PROP } from './colors';
import { frontFrame } from './lowRise';
import { seeded01 } from './params';
import { glow, plain } from './shapes';

// 골목 쪽 벽에 붙는 것들: 실외기 열, 가스관과 계량기, 주방 배기 덕트, 빗물 홈통, 비상계단.
// 벽 로컬 좌표는 a가 벽을 따라, o가 벽에서 바깥으로(m)
type Frame = ReturnType<typeof frontFrame>;

const GAS = 0x8a6a1c;
const STEEL = 0x7c8284;
const AC_REACH = 0.45; // m
const TREADS = 7;

const at = (f: Frame, a: number, o: number): { x: number; z: number } => ({
  x: f.mid.x + f.along.x * a + f.out.x * o,
  z: f.mid.z + f.along.z * a + f.out.z * o,
});

// 벽에 붙은 상자: 벽 쪽 면은 만들지 않는다. caps는 위아래 면(골목에서는 밑면이 보인다)
function shell(
  g: GeoBuilder,
  f: Frame,
  a: number,
  w: number,
  d: number,
  y0: number,
  y1: number,
  s: Style,
  caps: 'none' | 'bottom' | 'both' = 'none',
): void {
  const p = [at(f, a - w / 2, 0), at(f, a - w / 2, d), at(f, a + w / 2, d), at(f, a + w / 2, 0)];
  for (let i = 0; i < 3; i++) {
    const q = p[i] as { x: number; z: number };
    const r = p[i + 1] as { x: number; z: number };
    g.wall(q.x, q.z, r.x, r.z, y0, y1, 0, s);
  }
  if (caps !== 'none') g.cap(p, y0, s, true);
  if (caps === 'both') g.cap(p, y1, s);
}

// 앞뒤가 보이는 얇은 판. a0에서 a1로 가며 y가 기운다
function plate(
  g: GeoBuilder,
  f: Frame,
  [a0, y0]: readonly [number, number],
  [a1, y1]: readonly [number, number],
  o: number,
  h: number,
  s: Style,
): void {
  const p = at(f, a0, o);
  const q = at(f, a1, o);
  const n: V3 = [f.out.x, 0, f.out.z];
  const A: V3 = [p.x, y0, p.z];
  const B: V3 = [q.x, y1, q.z];
  const C: V3 = [q.x, y1 + h, q.z];
  const D: V3 = [p.x, y0 + h, p.z];
  const flip = a1 < a0;
  const u: [number, number, number, number] = [a0, a1, a1, a0];
  const back: V3 = [-n[0], 0, -n[2]];
  g.quad(A, B, C, D, flip ? back : n, u, s);
  g.quad(B, A, D, C, flip ? n : back, u, s);
}

// 창 열을 따라 층마다 한 대씩, 배관 하나가 열 전체를 잇는다
function acColumn(g: GeoBuilder, f: Frame, b: Bld, a: number, top: number, salt: number): void {
  const { spec } = b;
  const unit = plain(PROP.acUnit, 0.5);
  const fan = plain(PROP.serverFan, 0.6);
  let high = 0;
  for (let k = 0; k < Math.min(spec.floors - 1, 5); k++) {
    const y = b.windowY + k * spec.floorH + 0.15;
    if (y + 0.8 > top) break;
    if (seeded01(spec.seed + salt * 31 + k * 7) < 0.3) continue;
    shell(g, f, a, 0.85, AC_REACH - 0.02, y, y + 0.62, unit, 'bottom');
    const p = at(f, a - 0.36, AC_REACH);
    const q = at(f, a + 0.16, AC_REACH);
    g.wall(p.x, p.z, q.x, q.z, y + 0.06, y + 0.56, 0, fan);
    high = y;
  }
  if (high > 0)
    shell(g, f, a + 0.55, 0.09, 0.08, b.windowY - 1, high + 0.3, plain(PROP.greyMetal, 0.6));
}

function gasLine(g: GeoBuilder, f: Frame, b: Bld, t: Tier, a: number): void {
  const s = plain(GAS, 0.6);
  const n = 2 + (b.spec.seed % 3);
  shell(g, f, a, 0.07, 0.1, t.y0 + 1.5, Math.min(t.y1 - 1, t.y0 + 24), s);
  for (let i = 0; i < n; i++)
    shell(g, f, a + 0.45 + i * 0.42, 0.3, 0.2, t.y0 + 1.2, t.y0 + 1.6, plain(PROP.acUnit, 0.6)); // 계량기
  shell(g, f, a + 0.2 + n * 0.21, 0.5 + n * 0.42, 0.09, t.y0 + 1.72, t.y0 + 1.8, s);
}

function exhaust(g: GeoBuilder, f: Frame, t: Tier, a: number): void {
  const s = plain(STEEL, 0.4);
  const y = t.y0 + 2.9;
  shell(g, f, a, 0.8, 0.95, y, y + 0.7, s, 'both'); // 주방 환기구에서 꺾이는 곳
  shell(g, f, a, 0.6, 0.5, y + 0.7, t.y1 + 0.6, s);
  shell(g, f, a, 0.9, 0.75, t.y1 + 0.6, t.y1 + 1.1, s, 'both'); // 옥상 갓
  for (const k of [0.33, 0.66]) {
    const h = y + (t.y1 - y) * k;
    shell(g, f, a, 0.72, 0.56, h, h + 0.1, plain(PROP.greyMetal, 0.6)); // 이음 고리
  }
}

// 벽 환풍구: 네모 갓, 둥근 대신 깊은 갓, 납작한 살창 세 가지
function vents(g: GeoBuilder, f: Frame, b: Bld, t: Tier, a: number, salt: number): void {
  const { spec } = b;
  const s = plain(STEEL, 0.5);
  const dark = plain(PROP.serverFan, 0.7);
  for (let k = 0; k < Math.min(spec.floors, 5); k++) {
    const p = seeded01(spec.seed + salt * 47 + k * 11);
    const y = t.y0 + 2.4 + k * spec.floorH;
    if (p < 0.35 || y + 0.6 > t.y1) continue;
    const kind = Math.floor(p * 97) % 3;
    if (kind === 0) shell(g, f, a, 0.5, 0.3, y, y + 0.45, s, 'bottom');
    else if (kind === 1) shell(g, f, a, 0.36, 0.5, y, y + 0.36, s, 'both');
    else
      for (let i = 0; i < 3; i++) shell(g, f, a, 0.7, 0.08, y + i * 0.2, y + 0.12 + i * 0.2, dark);
  }
}

// 골목 쪽 철문: 문짝, 문틀 위 처마, 문등
function backDoor(g: GeoBuilder, f: Frame, t: Tier, a: number, lit: boolean): void {
  shell(g, f, a, 1.25, 0.06, t.y0, t.y0 + 2.25, plain(PROP.greyMetal, 0.6));
  shell(g, f, a, 1.05, 0.1, t.y0 + 0.05, t.y0 + 2.12, plain(PROP.fireEscape, 0.5));
  shell(g, f, a, 1.6, 0.8, t.y0 + 2.45, t.y0 + 2.53, plain(STEEL, 0.5), 'both');
  if (lit)
    shell(g, f, a, 0.3, 0.14, t.y0 + 2.28, t.y0 + 2.4, glow(NEON.windowWarm.hex, 1.6), 'bottom');
}

// 바닥에 나란히 놓인 큰 실외기
function groundUnits(g: GeoBuilder, f: Frame, t: Tier, a: number, n: number): void {
  for (let i = 0; i < n; i++) {
    const u = a + i * 1.15;
    const h = i % 2 ? 0.8 : 1.3;
    shell(g, f, u, 0.95, 0.5, t.y0 + 0.12, t.y0 + 0.12 + h, plain(PROP.acUnit, 0.5), 'both');
    const p = at(f, u - 0.36, 0.52);
    const q = at(f, u + 0.2, 0.52);
    for (let k = 0; k < (i % 2 ? 1 : 2); k++)
      g.wall(
        p.x,
        p.z,
        q.x,
        q.z,
        t.y0 + 0.2 + k * 0.6,
        t.y0 + 0.72 + k * 0.6,
        0,
        plain(PROP.serverFan, 0.6),
      );
  }
}

// 층마다 참, 난간 두 줄과 난간살, 어긋나게 걸친 계단과 디딤판
function fireEscape(g: GeoBuilder, b: Bld, t: Tier, f: Frame, a: number): void {
  const { spec } = b;
  const steel = plain(PROP.fireEscape, 0.5);
  const w = 3.4;
  const d = 1.4;
  for (let k = 1; k < spec.floors; k++) {
    const y = b.windowY + (k - 1) * spec.floorH;
    if (y > t.y1 - 1) break;
    shell(g, f, a, w, d, y - 0.12, y, steel, 'both');
    for (const h of [0.5, 0.95])
      plate(g, f, [a - w / 2, y + h], [a + w / 2, y + h], d, 0.07, steel);
    for (let i = 0; i <= 6; i++) {
      const u = a + (i / 6 - 0.5) * (w - 0.06);
      plate(g, f, [u - 0.03, y], [u + 0.03, y], d, 1, steel);
    }
    const dir = k % 2 ? 1 : -1;
    if (y + spec.floorH < t.y1 - 1) {
      for (let i = 1; i < TREADS; i++) {
        const v = i / TREADS;
        const p = at(f, a + dir * w * 0.42 * (2 * v - 1), d * 0.45);
        g.box(
          p.x,
          y + spec.floorH * v,
          p.z,
          0.3,
          0.06,
          0.7,
          Math.atan2(-f.along.z, f.along.x),
          steel,
        );
      }
      plate(
        g,
        f,
        [a - dir * w * 0.42, y],
        [a + dir * w * 0.42, y + spec.floorH],
        d * 0.75,
        0.3,
        steel,
      );
    }
  }
}

// side 벽 하나를 채운다. 조합은 시드로 갈라 이웃한 벽이 같아 보이지 않게 한다
export function wallKit(
  g: GeoBuilder,
  b: Bld,
  t: Tier,
  side: Side,
  salt: number,
  full: boolean, // 아니면 큰 설비 없이 홈통, 환풍구, 실외기만
): void {
  const { spec } = b;
  const f = frontFrame(spec, t, side);
  if (f.width < 5) return;
  const roll = (n: number): number => seeded01(spec.seed + salt * 101 + n * 13);
  const half = f.width / 2;
  const kind = Math.floor(roll(1) * 4);
  shell(
    g,
    f,
    (roll(2) < 0.5 ? -1 : 1) * (half - 0.25),
    0.14,
    0.14,
    t.y0,
    t.y1,
    plain(PROP.greyMetal, 0.5),
  ); // 홈통
  vents(g, f, b, t, half * 0.75, salt);
  if (roll(5) < 0.6) backDoor(g, f, t, -half * 0.05, roll(6) < 0.7);
  if (roll(7) < 0.55) groundUnits(g, f, t, -half * 0.8, half > 5 ? 2 + (spec.seed % 2) : 1);
  if (!full) {
    if (roll(4) < 0.6) acColumn(g, f, b, -half * (0.2 + roll(3) * 0.4), t.y1, salt);
    return;
  }
  if (kind === 0 && spec.h < 35 && f.width > 7) fireEscape(g, b, t, f, half * 0.2);
  else if (kind === 1) exhaust(g, f, t, half * 0.45);
  else gasLine(g, f, b, t, half * 0.3);
  acColumn(g, f, b, -half * (0.45 + roll(3) * 0.25), t.y1, salt);
}
