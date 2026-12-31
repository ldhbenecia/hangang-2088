import * as THREE from 'three';
import { NEON } from '../core/palette';
import type { SpillSource } from '../lighting/spillField';
import type { SignWall } from './buildings/types';

const SHOP = new THREE.Color(NEON.windowWarm.hex);
const SHOP_Y = 2; // m, 벽 아래에서 잰 가게 불빛의 높이

// 가게가 있는 벽마다 하나. 폭이 넓을수록 밝고 멀리 닿는다
export function shopSpill(walls: readonly SignWall[], ox: number, oz: number): SpillSource[] {
  const out: SpillSource[] = [];
  for (const w of walls) {
    let width = 0;
    let mid = 0;
    for (const s of w.shops) {
      width += s.u1 - s.u0;
      mid += ((s.u0 + s.u1) / 2) * (s.u1 - s.u0);
    }
    if (width < 1) continue;
    const u = mid / width;
    const k = 0.5 * Math.min(1.6, 0.5 + width / 12);
    out.push({
      x: ox + w.x + w.nz * u,
      y: w.y + SHOP_Y,
      z: oz + w.z - w.nx * u,
      nx: w.nx,
      nz: w.nz,
      r: SHOP.r * k,
      g: SHOP.g * k,
      b: SHOP.b * k,
      reach: Math.min(18, 9 + width * 0.4),
    });
  }
  return out;
}
