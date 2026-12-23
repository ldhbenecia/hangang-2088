import {
  EMBANK_SLOPE,
  LAYOUT,
  RIVER,
  parkWidthAt,
  riverFrame,
  riverWidthAt,
  type Layout,
  type Vec2,
} from '../city/layout';
import * as THREE from 'three';
import { createRng } from '../core/random';
import { bridgeFrame, pierStations, riverSites } from '../infra';
import { BANK_COLS, BANK_UNIT, DROPS, RIVER_MAP, WAVE_RANGE } from './riverMapSpec';
import { SIDE_STRIPS, channelDistance, channelHalfWidth, islandMoats } from './shape';

const { x0: X0, z0: Z0, cell: CELL } = RIVER_MAP;
export const WAVE_TILE = 256; // 텍셀, 물결 기울기 무늬 한 변
const WAKE = 48; // m, 교각 뒤 물살 길이
const BANK_DEPTH = 350; // m

// 가로세로 세 칸 평균. 가장자리는 끝 칸을 늘인다
export function boxBlur3(src: Uint8Array, w: number, h: number): Uint8Array<ArrayBuffer> {
  const tmp = new Uint16Array(w * h);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const r = y * w;
    for (let x = 0; x < w; x++) {
      const c = src[r + x] as number;
      tmp[r + x] =
        c + (x > 0 ? (src[r + x - 1] as number) : c) + (x < w - 1 ? (src[r + x + 1] as number) : c);
    }
  }
  for (let y = 0; y < h; y++) {
    const r = y * w;
    const up = y > 0 ? r - w : r;
    const dn = y < h - 1 ? r + w : r;
    for (let x = 0; x < w; x++)
      out[r + x] = Math.round(
        ((tmp[r + x] as number) + (tmp[up + x] as number) + (tmp[dn + x] as number)) / 9,
      );
  }
  return out;
}

function path(g: CanvasRenderingContext2D, pts: readonly Vec2[]): void {
  g.beginPath();
  pts.forEach((p, i) => (i === 0 ? g.moveTo(p.x, p.z) : g.lineTo(p.x, p.z)));
}

// R = 물가까지 거리(물가 0.5), G = 교각 뒤 물살, B·A = 동쪽·서쪽으로 가장 가까운 다리 번호 + 1. 물·섬·교각·수상 시설을 한 장에 그려 겹친 수면 조각끼리도 이어진다
export function paintRiverMap(L: Layout = LAYOUT): Uint8Array<ArrayBuffer> | null {
  const { w, h } = RIVER_MAP;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  if (!g) return null;
  g.fillStyle = '#000';
  g.fillRect(0, 0, w, h);
  g.setTransform(1 / CELL, 0, 0, 1 / CELL, -X0 / CELL, -Z0 / CELL);
  g.fillStyle = '#f00';
  g.strokeStyle = '#f00';
  const north: Vec2[] = [];
  const south: Vec2[] = [];
  for (let x = X0 - 40; x <= -X0 + 40; x += 10) {
    const { p, south: s } = riverFrame(x);
    const k = riverWidthAt(x) / 2 - parkWidthAt(x) - EMBANK_SLOPE;
    north.push({ x: p.x - s.x * k, z: p.z - s.z * k });
    south.push({ x: p.x + s.x * k, z: p.z + s.z * k });
  }
  path(g, [...north, ...south.reverse()]);
  g.fill();
  for (const s of SIDE_STRIPS) {
    path(g, s.line);
    g.lineWidth = s.half * 2;
    g.stroke();
  }
  for (const m of islandMoats()) {
    path(g, m);
    g.fill();
  }
  g.fillStyle = '#000';
  for (const isl of L.islands) {
    if (isl.kind === 'land') continue;
    path(g, isl.polygon);
    g.fill();
  }
  for (const s of riverSites(L)) {
    if (s.kind === 'deck') continue; // 물 위에 뜬 높은 데크라 수면에 닿지 않는다
    const [a, d] = s.kind === 'pier' ? [14, 11] : s.kind === 'pool' ? [20, 34] : [16, 40];
    const r = s.kind === 'pier' ? 5 : s.kind === 'pool' ? 10 : 16;
    const at = (u: number, v: number): Vec2 => ({
      x: s.edge[0] + s.along[0] * u + s.out[0] * v,
      z: s.edge[2] + s.along[2] * u + s.out[2] * v,
    });
    path(g, [at(-a, d - r), at(a, d - r), at(a, d + r), at(-a, d + r)]);
    g.fill();
  }
  const wakes: { x: number; z: number; ax: number; az: number; w: number }[] = [];
  for (const b of L.bridges) {
    const f = bridgeFrame(b);
    for (const s of pierStations(b, f)) {
      const x = f.mid[0] + f.u[0] * s;
      const z = f.mid[2] + f.u[2] * s;
      if (channelDistance(x, z) > -parkWidthAt(x) - EMBANK_SLOPE) continue;
      const hw = Math.max(4, b.width - 4) / 2;
      const at = (u: number, v: number): Vec2 => ({
        x: x + f.u[0] * u + f.v[0] * v,
        z: z + f.u[2] * u + f.v[2] * v,
      });
      path(g, [at(-2.5, -hw), at(2.5, -hw), at(2.5, hw), at(-2.5, hw)]);
      g.fill();
      const { along } = riverFrame(x);
      wakes.push({ x, z, ax: -along.x, az: -along.z, w: hw }); // 한강은 서쪽으로 흐른다
    }
  }
  g.globalCompositeOperation = 'lighter';
  for (const k of wakes) {
    const x0 = k.x + k.ax * (k.w - 2);
    const z0 = k.z + k.az * (k.w - 2);
    const x1 = x0 + k.ax * WAKE;
    const z1 = z0 + k.az * WAKE;
    const grad = g.createLinearGradient(x0, z0, x1, z1);
    grad.addColorStop(0, 'rgb(0,230,0)');
    grad.addColorStop(1, 'rgb(0,0,0)');
    g.fillStyle = grad;
    path(g, [
      { x: x0 - k.az * 3, z: z0 + k.ax * 3 },
      { x: x0 + k.az * 3, z: z0 - k.ax * 3 },
      { x: x1 + k.az * 9, z: z1 - k.ax * 9 },
      { x: x1 - k.az * 9, z: z1 + k.ax * 9 },
    ]);
    g.fill();
  }
  const px = g.getImageData(0, 0, w, h).data;
  let mask = new Uint8Array(w * h);
  for (let i = 0; i < mask.length; i++) mask[i] = px[i * 4] as number;
  mask = boxBlur3(boxBlur3(mask, w, h), w, h);
  const out = new Uint8Array(w * h * 4);
  const lines = L.bridges.map((b, i) => ({ b, id: i + 1, x: 0 }));
  for (let y = 0; y < h; y++) {
    const z = Z0 + (y + 0.5) * CELL;
    for (const l of lines)
      l.x = l.b.a.x + ((l.b.b.x - l.b.a.x) * (z - l.b.a.z)) / (l.b.b.z - l.b.a.z);
    lines.sort((p, q) => p.x - q.x);
    let k = 0;
    for (let x = 0; x < w; x++) {
      while (k < lines.length && (lines[k]?.x ?? 0) < X0 + (x + 0.5) * CELL) k++;
      const i = y * w + x;
      out[i * 4] = mask[i] as number;
      out[i * 4 + 1] = px[i * 4 + 1] as number;
      out[i * 4 + 2] = lines[k]?.id ?? 0;
      out[i * 4 + 3] = lines[k - 1]?.id ?? 0;
    }
  }
  return out;
}

// 사방으로 이어지는 물결 무늬. RG = 기울기(제곱평균 1로 맞춤), B = 높이
export function waveTile(): Uint8Array<ArrayBuffer> {
  const n = WAVE_TILE;
  const rng = createRng(0x3a7e);
  const sx = new Float32Array(n * n);
  const sy = new Float32Array(n * n);
  const hs = new Float32Array(n * n);
  for (let w = 0; w < 26; w++) {
    const k = 2 * 1.095 ** w;
    const a = 0.35 + rng.range(-1.35, 1.35);
    const kx = Math.round(Math.cos(a) * k);
    const ky = Math.round(Math.sin(a) * k);
    const len = Math.hypot(kx, ky) || 1;
    const ph = rng.range(0, Math.PI * 2);
    const crest = Float32Array.from({ length: n }, (_, i) =>
      Math.exp(Math.sin((i / n) * Math.PI * 2) - 1),
    );
    const slope = crest.map((c, i) => c * Math.cos((i / n) * Math.PI * 2));
    const off = Math.round((ph / (Math.PI * 2)) * n);
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const i = y * n + x;
        const t = (kx * x + ky * y + off + n * 64) % n;
        const v = slope[t] as number;
        sx[i] = (sx[i] as number) + (v * kx) / len;
        sy[i] = (sy[i] as number) + (v * ky) / len;
        hs[i] = (hs[i] as number) + ((crest[t] as number) - 0.47) / len;
      }
  }
  const rms = (v: Float32Array): number => Math.sqrt(v.reduce((q, x) => q + x * x, 0) / v.length);
  const slopeRms = Math.hypot(rms(sx), rms(sy));
  const hRms = rms(hs);
  const enc = (v: number): number =>
    Math.max(0, Math.min(255, Math.round(127.5 + (v * 127.5) / WAVE_RANGE)));
  const out = new Uint8Array(n * n * 4).fill(255);
  for (let i = 0; i < n * n; i++) {
    out[i * 4] = enc((sx[i] as number) / slopeRms);
    out[i * 4 + 1] = enc((sy[i] as number) / slopeRms);
    out[i * 4 + 2] = enc((hs[i] as number) / hRms);
  }
  return out;
}

// 강변을 따라 물에서 가장 높아 보이는 건물의 [높이, 물가에서 물러난 거리]. 첫 줄 북쪽, 둘째 줄 남쪽
export function bankProfile(L: Pick<Layout, 'buildings'> = LAYOUT): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(BANK_COLS * 2 * 2);
  const best = new Float32Array(BANK_COLS * 2);
  const colW = (-X0 * 2) / BANK_COLS;
  for (const b of L.buildings) {
    const f = riverFrame(b.x);
    const dz = b.z - f.p.z;
    const foot = b.x + f.along.x * f.along.z * dz;
    const back = Math.abs(dz * f.along.x) - channelHalfWidth(foot);
    if (back < 0 || back > BANK_DEPTH) continue;
    const top = b.baseY + b.h - RIVER.waterY;
    const score = top / (back + 80);
    const half = Math.max(b.w, b.d) / 2;
    const c0 = Math.max(0, Math.round((foot - half - X0) / colW));
    const c1 = Math.min(BANK_COLS - 1, Math.round((foot + half - X0) / colW) - 1);
    for (let c = c0; c <= c1; c++) {
      const i = (dz > 0 ? BANK_COLS : 0) + c;
      if (score <= (best[i] as number)) continue;
      best[i] = score;
      out[i * 2] = Math.min(255, Math.round(top / BANK_UNIT));
      out[i * 2 + 1] = Math.min(255, Math.round(back / BANK_UNIT));
    }
  }
  return out;
}

function texture(
  data: Uint8Array<ArrayBuffer>,
  w: number,
  h: number,
  filter: THREE.MagnificationTextureFilter = THREE.LinearFilter,
): THREE.DataTexture {
  const t = new THREE.DataTexture(
    data,
    w,
    h,
    w * h * 4 === data.length ? THREE.RGBAFormat : THREE.RGFormat,
  );
  t.minFilter = t.magFilter = filter;
  t.needsUpdate = true;
  return t;
}

export interface RiverTextures {
  map: THREE.DataTexture | null;
  bank: THREE.DataTexture;
  waves: THREE.DataTexture;
  drops: THREE.DataTexture;
}

const nextTask = (): Promise<void> => new Promise((done) => setTimeout(done, 30));

// 한 번에 그리면 화면이 멈칫해 함수 사이에서 프레임을 넘긴다
export async function riverTextures(): Promise<RiverTextures> {
  const map = paintRiverMap();
  await nextTask();
  const tile = waveTile();
  await nextTask();
  const profile = bankProfile();
  const waves = texture(tile, WAVE_TILE, WAVE_TILE);
  waves.generateMipmaps = true;
  waves.minFilter = THREE.LinearMipmapLinearFilter;
  waves.anisotropy = 4;
  const rng = createRng(0x9d1);
  const seeds = Uint8Array.from({ length: DROPS * DROPS * 4 }, () => Math.floor(rng.range(0, 256)));
  const drops = texture(seeds, DROPS, DROPS, THREE.NearestFilter);
  for (const t of [waves, drops]) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return {
    map: map && texture(map, RIVER_MAP.w, RIVER_MAP.h),
    bank: texture(profile, BANK_COLS, 2),
    waves,
    drops,
  };
}
