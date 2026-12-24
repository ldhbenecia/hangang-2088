// 능선 고리의 높이 윤곽: layout ridgeHeight에 잡음과 형태 봉우리를 얹는다. shape.ts가 다시 내보낸다
import { smoothstep } from '../city/math';
import { ridgeHeight, type Ridge } from '../city/layout';
import { createRng } from '../core/random';
import { FORM_REACH, peakFormShare } from './peakForms';

export function ridgePeaks(ridge: Ridge, count: number, minSep = 0.35): number[] {
  const N = 4096;
  const h = new Float64Array(N);
  for (let i = 0; i < N; i++) h[i] = ridgeProfile(ridge, (i / N) * Math.PI * 2);
  const win = 12;
  const peaks: { a: number; h: number }[] = [];
  for (let i = 0; i < N; i++) {
    const hi = h[i] ?? 0;
    let isMax = true;
    for (let k = -win; k <= win && isMax; k++) {
      if (k !== 0 && (h[(i + k + N) % N] ?? 0) > hi) isMax = false;
    }
    if (isMax) peaks.push({ a: (i / N) * Math.PI * 2, h: hi });
  }
  peaks.sort((p, q) => q.h - p.h);
  const out: number[] = [];
  for (const p of peaks) {
    const sep = (a: number): number => {
      const d = Math.abs(a - p.a) % (Math.PI * 2);
      return Math.min(d, Math.PI * 2 - d);
    };
    if (out.every((a) => sep(a) >= minSep)) out.push(p.a);
    if (out.length >= count) break;
  }
  return out;
}

const LATTICE = 128;
const lattice = (() => {
  const rng = createRng(4409);
  return Float32Array.from({ length: LATTICE * LATTICE }, () => rng.next());
})();
export function noise2(x: number, z: number): number {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const fx = x - xi;
  const fz = z - zi;
  const at = (i: number, j: number): number =>
    lattice[
      (((j % LATTICE) + LATTICE) % LATTICE) * LATTICE + (((i % LATTICE) + LATTICE) % LATTICE)
    ] ?? 0;
  const sx = fx * fx * (3 - 2 * fx);
  const sz = fz * fz * (3 - 2 * fz);
  const a = at(xi, zi) + (at(xi + 1, zi) - at(xi, zi)) * sx;
  const b = at(xi, zi + 1) + (at(xi + 1, zi + 1) - at(xi, zi + 1)) * sx;
  return a + (b - a) * sz;
}

const plainRidges = new WeakMap<Ridge, Ridge>();
// 형태 봉우리의 둥근 혹을 빼야 바위 사이 안부가 메워지지 않는다
function plainRidge(ridge: Ridge): Ridge {
  let r = plainRidges.get(ridge);
  if (!r) {
    r = { ...ridge, peaks: ridge.peaks.filter((p) => !p.form) };
    plainRidges.set(ridge, r);
  }
  return r;
}

function angleOffset(angle: number, from: number): number {
  return Math.atan2(Math.sin(angle - from), Math.cos(angle - from));
}

// layout의 ridgeHeight에서 ±12%까지 벗어난다. 노이즈를 원 위에서 읽어 이음매가 없다
export function ridgeProfile(ridge: Ridge, angle: number): number {
  const base = ridgeHeight(plainRidge(ridge), angle);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const k1 = ridge.radius / 120;
  const k2 = ridge.radius / 40;
  const n1 = noise2(c * k1 + 17, s * k1 + 31) - 0.5;
  const n2 = noise2(c * k2 + 53, s * k2 + 7) - 0.5;
  let h = base * (1 + 0.16 * n1 + 0.07 * n2);
  for (const p of ridge.peaks) {
    if (!p.form) continue;
    const t = angleOffset(angle, p.angle) / p.width;
    if (Math.abs(t) < FORM_REACH) {
      const crag = (noise2(c * 190 + 91, s * 190 + 23) - 0.5) * smoothstep(1.2, 0.5, Math.abs(t)); // 약 17 m마다 바위 턱
      h = Math.max(h, p.height * peakFormShare(p.form, t) * (1 + 0.04 * n2 + 0.045 * crag));
    }
  }
  return h;
}

// 0..2π 증가. 형태 봉우리 구간만 fine배로 촘촘히 잘라 톱니를 살린다
export function ridgeAngles(ridge: Ridge, fine = 8): number[] {
  const step = (Math.PI * 2) / ridge.segments;
  const inForm = (a: number): boolean =>
    ridge.peaks.some(
      (p) => p.form && Math.abs(angleOffset(a, p.angle)) < p.width * FORM_REACH + step,
    );
  const out: number[] = [];
  for (let i = 0; i < ridge.segments; i++) {
    const a = i * step;
    const n = inForm(a) || inForm(a + step) ? fine : 1;
    for (let k = 0; k < n; k++) out.push(a + (step * k) / n);
  }
  out.push(Math.PI * 2);
  return out;
}
