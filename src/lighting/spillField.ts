// 간판과 발광면이 둘레에 뿌리는 빛을 세계 xz 격자에 모은다. 칸마다 RGB와, 휘도로 가중한 높이의 합을 둔다.
// 높이를 휘도로 나눠 되찾으므로 선형 보간해도 빈 칸이 가짜 높이를 만들지 않는다
export interface SpillSource {
  x: number; // 발광면 가운데, 세계 m
  y: number;
  z: number;
  nx: number; // 빛이 나가는 쪽(xz 단위 벡터). 사방으로 퍼지면 0, 0
  nz: number;
  r: number; // 선형 색 × 세기
  g: number;
  b: number;
  reach: number; // m, 빛이 닿는 거리
}

export const SPILL_CELLS = 256;
export const SPILL_CELL = 2; // m
export const SPILL_SNAP = 32; // m, 격자 원점은 이 간격으로만 옮긴다
export const SPILL_SPAN = SPILL_CELLS * SPILL_CELL;

export const luminance = (r: number, g: number, b: number): number =>
  0.2126 * r + 0.7152 * g + 0.0722 * b;

export function spillOrigin(cam: number): number {
  return Math.round(cam / SPILL_SNAP) * SPILL_SNAP - SPILL_SPAN / 2;
}

export function splat(out: Float32Array, x0: number, z0: number, s: SpillSource): void {
  const lum = luminance(s.r, s.g, s.b);
  if (lum <= 0 || s.reach <= 0) return;
  const cx = s.x + s.nx * s.reach * 0.35; // 벽 뒤로 새지 않게 앞으로 민다
  const cz = s.z + s.nz * s.reach * 0.35;
  const i0 = Math.max(0, Math.ceil((cx - s.reach - x0) / SPILL_CELL - 0.5));
  const i1 = Math.min(SPILL_CELLS - 1, Math.floor((cx + s.reach - x0) / SPILL_CELL - 0.5));
  const j0 = Math.max(0, Math.ceil((cz - s.reach - z0) / SPILL_CELL - 0.5));
  const j1 = Math.min(SPILL_CELLS - 1, Math.floor((cz + s.reach - z0) / SPILL_CELL - 0.5));
  for (let j = j0; j <= j1; j++) {
    const dz = z0 + (j + 0.5) * SPILL_CELL - cz;
    for (let i = i0; i <= i1; i++) {
      const dx = x0 + (i + 0.5) * SPILL_CELL - cx;
      const d = (dx * dx + dz * dz) / (s.reach * s.reach);
      if (d >= 1) continue;
      const w = (1 - d) * (1 - d);
      const k = (j * SPILL_CELLS + i) * 4;
      out[k] = (out[k] as number) + s.r * w;
      out[k + 1] = (out[k + 1] as number) + s.g * w;
      out[k + 2] = (out[k + 2] as number) + s.b * w;
      out[k + 3] = (out[k + 3] as number) + s.y * lum * w;
    }
  }
}
