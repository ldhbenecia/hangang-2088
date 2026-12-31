import { toWorld } from './siting';
import { hueHex, type Hue } from './skin';
import type { FutureModel } from './build';
import type { PlanBlock } from './plan';
import { deckHue } from './waistEmit';

// 덱, 튜브, 역, 타워 밑면에서 땅으로 내려오는 빛을 위에서 내려다본 지도. three 없이 워커에서 만든다
export interface GlowMap {
  data: Uint8Array; // RGBA. RGB는 빛의 제곱근, A는 빛이 나오는 높이(해발 m, 255까지)
  size: number; // 한 변의 칸 수
  x: number; // m, 지도의 북서쪽 모서리
  z: number;
  span: number; // m, 한 변
}

export const GLOW_SIZE = 1024;
const TILE = 512; // m

// core/color의 linearRgb는 three를 워커에 끌어온다
const linear = (hex: number): [number, number, number] =>
  [16, 8, 0].map((n) => {
    const c = ((hex >> n) & 255) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];

export function buildGlow(model: FutureModel, size = GLOW_SIZE): GlowMap {
  const { plan } = model;
  const keys = Object.keys(plan.tiles).map((k) => k.split('_').map(Number) as [number, number]);
  const x = Math.min(...keys.map((k) => k[0])) * TILE;
  const z = Math.min(...keys.map((k) => k[1])) * TILE;
  const span = Math.max(
    (Math.max(...keys.map((k) => k[0])) + 1) * TILE - x,
    (Math.max(...keys.map((k) => k[1])) + 1) * TILE - z,
  );
  const cell = span / size;
  const sum = new Float32Array(size * size * 4); // RGB와 높이 × 무게
  const weight = new Float32Array(size * size);
  const splat = (
    px: number,
    pz: number,
    h: number,
    hue: Hue,
    power: number,
    reach: number,
  ): void => {
    const [r, g, b] = linear(hueHex(hue));
    const n = Math.ceil((reach * 2.2) / cell);
    const [cx, cz] = [(px - x) / cell, (pz - z) / cell];
    for (let j = Math.max(0, Math.floor(cz) - n); j <= Math.min(size - 1, cz + n); j++) {
      for (let i = Math.max(0, Math.floor(cx) - n); i <= Math.min(size - 1, cx + n); i++) {
        const d2 = ((i + 0.5 - cx) ** 2 + (j + 0.5 - cz) ** 2) * cell * cell;
        const w = Math.exp(-d2 / (reach * reach)) * power;
        if (w < 0.002) continue;
        const k = j * size + i;
        sum[k * 4] = (sum[k * 4] as number) + r * w;
        sum[k * 4 + 1] = (sum[k * 4 + 1] as number) + g * w;
        sum[k * 4 + 2] = (sum[k * 4 + 2] as number) + b * w;
        sum[k * 4 + 3] = (sum[k * 4 + 3] as number) + h * w;
        weight[k] = (weight[k] as number) + w;
      }
    }
  };
  for (const d of plan.decks) {
    const b = plan.blocks[d.block] as PlanBlock;
    splat(d.x, d.z, d.y - 4, deckHue(b), b.seed % 3 === 0 ? 0.1 : 0.24, 13);
  }
  for (const t of plan.tubes)
    for (let i = 0; i < t.pts.length; i += 3)
      splat(
        t.pts[i] as number,
        t.pts[i + 2] as number,
        (t.pts[i + 1] as number) - 6,
        t.hue,
        0.12,
        17,
      );
  for (const s of plan.stations)
    for (const k of [-36, -12, 12, 36])
      splat(s.x + Math.cos(s.rot) * k, s.z - Math.sin(s.rot) * k, s.y - 6, s.hue, 0.4, 20);
  plan.arcs.forEach((a, i) => {
    if (a.form !== 'spine') return;
    const hue = model.arcs[i]?.volumes[0]?.skin.hue ?? 4;
    for (let u = -a.w / 2 + 10; u < a.w / 2; u += 20) {
      const p = toWorld(a, u, 0);
      splat(p.x, p.z, a.ground + 22, hue, 0.22, 20);
      splat(p.x, p.z, a.ground + 22, 4, 0.12, 14);
    }
  });
  plan.towers.forEach((t, i) => {
    const hue = model.towers[i]?.volumes[0]?.skin.hue ?? 4;
    splat(t.x, t.z, t.ground + 25, hue, 0.45, 0.45 * (t.w + t.d) * 0.7);
  });
  const data = new Uint8Array(size * size * 4);
  const lit = weight.reduce((n, w) => n + w, 0) || 1;
  const usual = Math.round(sum.reduce((n, v, k) => (k % 4 === 3 ? n + v : n), 0) / lit);
  for (let k = 0; k < size * size; k++) {
    const w = weight[k] as number;
    if (w === 0) {
      data[k * 4 + 3] = usual; // 0으로 두면 빛의 가장자리에서 보간된 높이가 땅 밑으로 꺼진다
      continue;
    }
    for (let c = 0; c < 3; c++)
      data[k * 4 + c] = Math.round(Math.sqrt(Math.min(1, sum[k * 4 + c] as number)) * 255);
    data[k * 4 + 3] = Math.min(255, Math.round((sum[k * 4 + 3] as number) / w));
  }
  return { data, size, x, z, span };
}
