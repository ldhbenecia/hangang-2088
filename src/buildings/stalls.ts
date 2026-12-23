import { NEON } from '../core/palette';
import type { GeoBuilder, V3 } from './builder';
import { PLAZA, PROP } from './colors';
import { face, frame } from './seoul';
import { glow, plain } from './shapes';

// 주차 칸의 쓰임: 자가용은 거의 사라지고 공유 포드, 충전 자리, 배송 로봇 보관함이 남는다
export type StallUse = 'pod' | 'charger' | 'locker' | 'empty';

export const stallUse = (roll: number): StallUse =>
  roll < 0.16 ? 'pod' : roll < 0.32 ? 'charger' : roll < 0.38 ? 'locker' : 'empty';

const POD_HEX = [0x8a8e8c, 0x3a4448, 0x2c5450, 0x6a5a3c, 0x5c6064];
const HALF = 0.9; // m, 포드 반폭
// 옆모습(앞뒤 z, 높이): 앞뒤가 같은 캡슐
const SIDE: readonly (readonly [number, number])[] = [
  [-2.05, 0.28],
  [-2.1, 0.8],
  [-1.35, 1.55],
  [1.35, 1.55],
  [2.1, 0.8],
  [2.05, 0.28],
];

// 로컬 z가 길이 방향
function pod(g: GeoBuilder, x: number, y: number, z: number, yaw: number, roll: number): void {
  const P = frame(x, z, yaw);
  const inside: V3 = [x, y + 0.7, z];
  const hex = POD_HEX[Math.floor(roll * 997) % POD_HEX.length] ?? 0x8a8e8c;
  const body = plain(hex, 0.35);
  const glass = plain(PLAZA.glass, 0.12);
  const at = (sx: number, k: number, dx = 0): V3 => {
    const [a, h] = SIDE[k] as readonly [number, number];
    const tuck = h > 1 ? 0.16 : 0; // 지붕 쪽이 좁다
    return P(sx * (HALF - tuck + dx), y + h, a);
  };
  for (let k = 0; k + 1 < SIDE.length; k++)
    face(
      g,
      [at(-1, k), at(1, k), at(1, k + 1), at(-1, k + 1)],
      k === 1 || k === 3 ? glass : body,
      inside,
    );
  for (const s of [-1, 1]) {
    face(g, [at(s, 0), at(s, 5), at(s, 4), at(s, 1)], body, inside);
    face(g, [at(s, 1), at(s, 4), at(s, 3), at(s, 2)], glass, inside);
    const lamp = glow(s > 0 ? NEON.neonWhite.hex : NEON.neonRed.hex, 0.9);
    const e = s * 2.12;
    face(
      g,
      [P(-0.7, y + 0.66, e), P(0.7, y + 0.66, e), P(0.7, y + 0.74, e), P(-0.7, y + 0.74, e)],
      lamp,
      inside,
    );
  }
  g.box(x, y, z, 1.64, 0.3, 3.4, yaw, plain(PROP.serverFan, 0.8)); // 바퀴와 하부
}

// head: 칸 안쪽 끝이 로컬 z의 어느 쪽인가
export function emitStall(
  g: GeoBuilder,
  use: StallUse,
  p: { x: number; y: number; z: number },
  yaw: number,
  head: number,
  roll: number,
): void {
  if (use === 'empty') return;
  if (use === 'pod') return pod(g, p.x, p.y, p.z, yaw, roll);
  const P = frame(p.x, p.z, yaw);
  const c = P(0, 0, head * 2.1);
  if (use === 'locker') {
    g.box(c[0], p.y, c[2], 2, 1.5, 0.7, yaw, plain(0x4a5254, 0.5));
    g.box(c[0], p.y + 1.25, c[2], 2.02, 0.08, 0.72, yaw, glow(NEON.neonCyan.hex, 0.9));
    return;
  }
  const pad = [P(-0.85, 0, 1.3), P(0.85, 0, 1.3), P(0.85, 0, -1.3), P(-0.85, 0, -1.3)];
  g.cap(
    pad.map((q) => ({ x: q[0], z: q[2] })),
    p.y + 0.03,
    plain(0x162622, 0.7),
  ); // 무선 충전 패드
  g.box(c[0], p.y, c[2], 0.34, 1.35, 0.24, yaw, plain(0x8a8e8c, 0.4));
  g.box(c[0], p.y + 0.95, c[2], 0.26, 0.24, 0.27, yaw, glow(NEON.neonCyan.hex, 1.1));
}
