import { GROUND_SAMPLES, GROUND_STEP, UNIT } from './projection';

// 타일 원점에서 잰 미터(x, z)의 땅 높이(m). 칸마다 북서-남동 대각선으로 나눈 삼각형 위의 값이라 지형 메시와 같다.
export function groundAt(ground: Int16Array, x: number, z: number): number {
  const last = GROUND_SAMPLES - 1;
  const gx = Math.min(Math.max(x / GROUND_STEP, 0), last);
  const gz = Math.min(Math.max(z / GROUND_STEP, 0), last);
  const ix = Math.min(Math.floor(gx), last - 1);
  const iz = Math.min(Math.floor(gz), last - 1);
  const fx = gx - ix;
  const fz = gz - iz;
  const at = (dx: number, dz: number) => ground[(iz + dz) * GROUND_SAMPLES + ix + dx] ?? 0;
  const nw = at(0, 0);
  const se = at(1, 1);
  const y =
    fx >= fz
      ? nw + (at(1, 0) - nw) * fx + (se - at(1, 0)) * fz
      : nw + (at(0, 1) - nw) * fz + (se - at(0, 1)) * fx;
  return y * UNIT;
}
