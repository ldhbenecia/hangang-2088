import type { Box } from '../buildings/outline';

export interface Seat {
  x: number;
  z: number;
  rotY: number; // 로컬 +z가 정면이 되는 방향
  w: number; // m, 정면의 폭
  d: number;
}

const SQUARE = 0.9; // 이보다 정사각형에 가까우면 네 방향을 모두 정면 후보로 본다

// 윤곽 상자의 네 방향 가운데 정면에 가장 가까운 것. wide면 긴 변이 정면이다
export function seatOf(box: Box, face: readonly [number, number], wide = true): Seat {
  const both = box.d / box.w > SQUARE;
  let best: Seat | null = null;
  let score = -Infinity;
  for (let k = 0; k < 4; k++) {
    const turned = k % 2 === 1;
    if (!both && turned === wide) continue;
    const rotY = box.rotY + (k * Math.PI) / 2;
    const s = Math.sin(rotY) * face[0] + Math.cos(rotY) * face[1];
    if (s <= score) continue;
    score = s;
    best = {
      x: box.x,
      z: box.z,
      rotY,
      w: turned ? box.d : box.w,
      d: turned ? box.w : box.d,
    };
  }
  return best as Seat;
}
