import type { Rng } from '../core/random';
import type { Layout } from '../city/layout';

export const DRONE_COUNT = 1200;
export const DRONE_FORMATIONS = ['한강', '서울 2088', 'ring'] as const;
export const DRONE_MAX_W = 220; // m, 대형 하나의 최대 폭
export const DRONE_MAX_H = 80; // m
const RIVER_FROM = 0.3; // 강 중심선 중 대형을 띄울 구간(비율). 고층 타워에서 가장 먼 곳
const RIVER_TO = 0.75;
const TALL_H = 100; // m
const LIFT = 175; // m, 수면 위 대형 중심 높이: 타워 불빛보다 위, 어두운 하늘을 배경으로

interface SwarmAnchor {
  x: number;
  y: number;
  z: number;
  tx: number; // 대형 가로축(강 방향), 단위 벡터
  tz: number;
}

export function swarmAnchor(L: Pick<Layout, 'river' | 'buildings'>): SwarmAnchor {
  const cl = L.river.centerline;
  const tall = L.buildings.filter((b) => b.h >= TALL_H);
  let best = { i: Math.round(0.5 * (cl.length - 1)), gap: -1 };
  for (let f = RIVER_FROM; f <= RIVER_TO + 1e-9; f += 0.01) {
    const i = Math.min(cl.length - 2, Math.max(0, Math.round(f * (cl.length - 1))));
    const p = cl[i];
    if (!p) continue;
    let gap = Infinity;
    for (const b of tall) gap = Math.min(gap, Math.hypot(b.x - p.x, b.z - p.z));
    if (gap > best.gap) best = { i, gap };
  }
  const a = cl[best.i] ?? { x: 0, z: 0 };
  const b = cl[best.i + 1] ?? { x: a.x + 1, z: a.z };
  const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  return {
    x: a.x,
    y: L.river.waterY + LIFT,
    z: a.z,
    tx: (b.x - a.x) / len,
    tz: (b.z - a.z) / len,
  };
}

// 마스크(행 우선, 값 > 127이 채움)에서 n개 점을 뽑아 높이 1 단위의 (u, v)로 낸다. 가운데가 0
export function sampleMask(
  mask: ArrayLike<number>,
  w: number,
  h: number,
  n: number,
  rng: Rng,
): Float32Array {
  const filled: number[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) if ((mask[y * w + x] ?? 0) > 127) filled.push(y * w + x);
  }
  const out = new Float32Array(n * 2);
  if (filled.length === 0) return out;
  for (let i = filled.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    const t = filled[i] as number;
    filled[i] = filled[j] as number;
    filled[j] = t;
  }
  let minX = w;
  let maxX = 0;
  let minY = h;
  let maxY = 0;
  for (const p of filled) {
    const x = p % w;
    const y = Math.floor(p / w);
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  const cx = (minX + maxX + 1) / 2;
  const cy = (minY + maxY + 1) / 2;
  for (let k = 0; k < n; k++) {
    const p = filled[k % filled.length] as number;
    const jitter = k >= filled.length ? 0.35 : 0; // 칠한 픽셀보다 많이 뽑으면 겹치지 않게 살짝 흩음
    out[k * 2] = (p % w) + 0.5 + rng.range(-jitter, jitter) - cx;
    out[k * 2 + 1] = cy - (Math.floor(p / w) + 0.5 + rng.range(-jitter, jitter));
  }
  const span = Math.max(1, maxY - minY + 1);
  for (let k = 0; k < out.length; k++) out[k] = (out[k] as number) / span;
  return out;
}

// 높이 1 단위 점들을 최대 폭·높이 안에 맞춰 강 위 세로 평면의 월드 좌표로
export function placeFormation(uv: Float32Array, a: SwarmAnchor): Float32Array {
  let maxU = 0;
  let maxV = 0;
  for (let k = 0; k < uv.length; k += 2) {
    maxU = Math.max(maxU, Math.abs(uv[k] as number));
    maxV = Math.max(maxV, Math.abs(uv[k + 1] as number));
  }
  const s = Math.min(
    DRONE_MAX_W / 2 / Math.max(maxU, 1e-6),
    DRONE_MAX_H / 2 / Math.max(maxV, 1e-6),
  );
  const out = new Float32Array((uv.length / 2) * 3);
  for (let k = 0, i = 0; k < uv.length; k += 2, i += 3) {
    const u = (uv[k] as number) * s;
    out[i] = a.x + a.tx * u;
    out[i + 1] = a.y + (uv[k + 1] as number) * s;
    out[i + 2] = a.z + a.tz * u;
  }
  return out;
}

// 대형 사이에 머무는 느슨한 구름(대형 중심 둘레의 납작한 타원체)
export function scatterCloud(n: number, a: SwarmAnchor, rng: Rng): Float32Array {
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const r = Math.cbrt(rng.next());
    const th = rng.range(0, Math.PI * 2);
    const ph = Math.acos(rng.range(-1, 1));
    const u = Math.sin(ph) * Math.cos(th) * r * DRONE_MAX_W * 0.55;
    const w = Math.sin(ph) * Math.sin(th) * r * 60;
    const v = Math.cos(ph) * r * DRONE_MAX_H * 0.6;
    out[i * 3] = a.x + a.tx * u - a.tz * w;
    out[i * 3 + 1] = a.y + v;
    out[i * 3 + 2] = a.z + a.tz * u + a.tx * w;
  }
  return out;
}
