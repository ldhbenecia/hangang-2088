import { createRng } from '../core/random';

const OCTAVES = 5;

export function tileableFbm(size: number, seed: number): Uint8Array {
  const rng = createRng(seed);
  const out = new Float32Array(size * size);
  let amp = 0.5;
  let total = 0;
  for (let o = 0; o < OCTAVES; o++) {
    const cells = 4 << o;
    const lattice = new Float32Array(cells * cells);
    for (let i = 0; i < lattice.length; i++) lattice[i] = rng.next();
    const at = (x: number, y: number): number =>
      lattice[(((y % cells) + cells) % cells) * cells + (((x % cells) + cells) % cells)] ?? 0;
    for (let y = 0; y < size; y++) {
      const fy = (y / size) * cells;
      const y0 = Math.floor(fy);
      const ty = fy - y0;
      const sy = ty * ty * (3 - 2 * ty);
      for (let x = 0; x < size; x++) {
        const fx = (x / size) * cells;
        const x0 = Math.floor(fx);
        const tx = fx - x0;
        const sx = tx * tx * (3 - 2 * tx);
        const a = at(x0, y0);
        const b = at(x0 + 1, y0);
        const c = at(x0, y0 + 1);
        const d = at(x0 + 1, y0 + 1);
        const v = a + (b - a) * sx + (c - a + (a - b + d - c) * sx) * sy;
        const idx = y * size + x;
        out[idx] = (out[idx] ?? 0) + v * amp;
      }
    }
    total += amp;
    amp *= 0.5;
  }
  const bytes = new Uint8Array(size * size);
  for (let i = 0; i < bytes.length; i++) bytes[i] = Math.round(((out[i] ?? 0) / total) * 255);
  return bytes;
}
