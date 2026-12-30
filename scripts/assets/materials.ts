// 재질 질감을 굽는다: npm run assets. 원본(CC0)은 data-raw/에 받아 두고 커밋하지 않는다.
// 결과: 층마다 흑백 webp 한 장(2×2칸: 밝기, 노멀 x, 노멀 y, 거칠기)과 묶음마다 색조 webp 한 장, src/materials/baked{Floor,Wall}.ts
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { chromium, type Page } from '@playwright/test';
import { draw, slopes } from './procedural';
import {
  DETAIL_SIZE,
  HUE_MAX,
  HUE_SIZE,
  LAYERS,
  LUMA_MAX,
  hueUrl,
  detailUrl,
  type MaterialSet,
  type MaterialTier,
} from '../../src/materials/layers';

const run = promisify(execFile);
const RAW = 'data-raw/materials';
const AGENT = { 'User-Agent': 'tile-builder/0.1' };
const FULL = 1024;
const AO_POWER = 0.7; // 줄눈의 그늘을 밝기에 굽는다

type Source = { from: 'polyhaven' | 'ambientcg' | 'drawn'; id: string; rough?: number }; // rough: 원본이 연마면이나 젖은 풀이라 평균 거칠기를 옮길 값
type MapName = 'color' | 'normal' | 'rough' | 'ao';

const SOURCES: Readonly<Record<string, Source>> = {
  'floor/asphalt-new': { from: 'polyhaven', id: 'asphalt_pit_lane' },
  'floor/asphalt-old': { from: 'polyhaven', id: 'asphalt_02' },
  'floor/paver-a': { from: 'polyhaven', id: 'pavement_04' },
  'floor/paver-b': { from: 'polyhaven', id: 'herringbone_pavement_03' },
  'floor/granite': { from: 'polyhaven', id: 'granite_tile_03' },
  'floor/curb': { from: 'ambientcg', id: 'Granite002A', rough: 0.68 },
  'floor/concrete': { from: 'ambientcg', id: 'Concrete042A' },
  'floor/soil': { from: 'ambientcg', id: 'Ground103' },
  'floor/grass': { from: 'ambientcg', id: 'Grass004', rough: 0.88 },
  'floor/grating': { from: 'drawn', id: 'grating' },
  'floor/deck-plate': { from: 'polyhaven', id: 'metal_plate' },
  'floor/deck-ceramic': { from: 'drawn', id: 'deckCeramic' },
  'wall/old-brick': { from: 'ambientcg', id: 'Bricks097' },
  'wall/brown-brick': { from: 'polyhaven', id: 'brick_wall_10' },
  'wall/plaster': { from: 'polyhaven', id: 'damaged_plaster' },
  'wall/tile': { from: 'polyhaven', id: 'long_white_tiles' },
  'wall/concrete': { from: 'polyhaven', id: 'dirty_concrete' },
  'wall/corrugated': { from: 'polyhaven', id: 'corrugated_iron_02' },
  'wall/rust': { from: 'polyhaven', id: 'rust_coarse_01' },
  'wall/painted-rust': { from: 'polyhaven', id: 'rusty_metal_02' },
  'wall/metal-panel': { from: 'ambientcg', id: 'MetalPlates008' },
  'wall/composite': { from: 'polyhaven', id: 'rubber_tiles' },
  'wall/machinery': { from: 'drawn', id: 'machinery' },
  'wall/black-glass': { from: 'drawn', id: 'blackGlass' },
};

const MAX_DOWNLOADS = 4;
const TRIES = 4;
let active = 0;
const queue: (() => void)[] = [];

async function download(url: string, file: string): Promise<void> {
  if (existsSync(file)) return;
  if (active >= MAX_DOWNLOADS) await new Promise<void>((go) => queue.push(go));
  active++;
  try {
    for (let i = 1; ; i++) {
      try {
        const res = await fetch(url, { headers: AGENT, signal: AbortSignal.timeout(30_000) });
        if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
        writeFileSync(`${file}.part`, Buffer.from(await res.arrayBuffer()));
        renameSync(`${file}.part`, file);
        return;
      } catch (e) {
        if (i === TRIES) throw new Error(`${url}: ${String(e)}`, { cause: e });
      }
    }
  } finally {
    active--;
    queue.shift()?.();
  }
}

const PH_NAMES: Record<MapName, string> = {
  color: 'diff',
  normal: 'nor_gl',
  rough: 'rough',
  ao: 'ao',
};
const ACG_NAMES: Record<MapName, string> = {
  color: 'Color',
  normal: 'NormalGL',
  rough: 'Roughness',
  ao: 'AmbientOcclusion',
};

async function maps(src: Source): Promise<Partial<Record<MapName, string>>> {
  const dir = join(RAW, src.id);
  mkdirSync(dir, { recursive: true });
  const names = Object.keys(PH_NAMES) as MapName[];
  const out: Partial<Record<MapName, string>> = {};
  if (src.from === 'polyhaven') {
    await Promise.all(
      names.map(async (n) => {
        const name = `${src.id}_${PH_NAMES[n]}_1k.jpg`;
        const file = join(dir, name);
        await download(
          `https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/${src.id}/${name}`,
          file,
        );
        out[n] = file;
      }),
    );
    return out;
  }
  const zip = join(dir, `${src.id}_1K-JPG.zip`);
  await download(`https://ambientcg.com/get?file=${src.id}_1K-JPG.zip`, zip);
  await run('unzip', ['-o', '-q', zip, '*.jpg', '-d', dir]);
  for (const n of names) {
    const file = join(dir, `${src.id}_1K-JPG_${ACG_NAMES[n]}.jpg`);
    if (existsSync(file)) out[n] = file;
    else if (n !== 'ao') throw new Error(`${src.id}: no ${n} map`);
  }
  return out;
}

async function pixels(file: string): Promise<Uint8Array> {
  const { stdout } = await run(
    'ffmpeg',
    // prettier-ignore
    ['-v', 'error', '-i', file, '-vf', `scale=${FULL}:${FULL}:flags=area`, '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'],
    { encoding: 'buffer', maxBuffer: FULL * FULL * 4 },
  );
  if (stdout.length !== FULL * FULL * 3) throw new Error(`${file}: ${stdout.length} bytes`);
  return new Uint8Array(stdout);
}

const toLinear = Float64Array.from({ length: 256 }, (_, i) => {
  const v = i / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
});

const byte = (v: number): number => Math.min(255, Math.max(0, Math.round(v * 255)));

function halve(src: Float32Array, size: number): Float32Array {
  const n = size / 2;
  const out = new Float32Array(n * n);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const k = y * 2 * size + x * 2;
      out[y * n + x] =
        ((src[k] ?? 0) + (src[k + 1] ?? 0) + (src[k + size] ?? 0) + (src[k + size + 1] ?? 0)) / 4;
    }
  return out;
}

const mean = (a: Float32Array): number => a.reduce((s, v) => s + v, 0) / a.length;

interface Baked {
  planes: Float32Array[]; // 밝기, 노멀 x, 노멀 y, 거칠기(0..1)
  hue: Uint8Array; // HUE_SIZE² RGB
  color: number[]; // 선형 평균색
  rough: number;
}

function level(luma: Float32Array): void {
  for (let pass = 0; pass < 4; pass++) {
    const m = mean(luma); // 잘린 만큼 평균이 내려가므로 되풀이한다: 멀리서 바탕색 그대로여야 한다
    for (let i = 0; i < luma.length; i++) luma[i] = Math.min(LUMA_MAX, (luma[i] ?? 0) / m);
  }
}

function bakeDrawn(id: string, period: number): Baked {
  const d = draw(id, FULL);
  level(d.luma);
  return {
    planes: [d.luma.map((v) => v / LUMA_MAX), ...slopes(d.height, FULL, period), d.rough],
    hue: new Uint8Array(HUE_SIZE * HUE_SIZE * 3).fill(byte(1 / HUE_MAX)),
    color: [...d.color],
    rough: mean(d.rough),
  };
}

async function bake(src: Source, period: number): Promise<Baked> {
  if (src.from === 'drawn') return bakeDrawn(src.id, period);
  const files = await maps(src);
  const [color, normal, rough, ao] = await Promise.all(
    (['color', 'normal', 'rough', 'ao'] as const).map((n) => {
      const f = files[n];
      return f ? pixels(f) : Promise.resolve(null);
    }),
  );
  if (!color || !normal || !rough) throw new Error(`${src.id}: missing map`);
  const n = FULL * FULL;
  const lin = [0, 1, 2].map((c) => {
    const p = new Float32Array(n);
    for (let i = 0; i < n; i++) p[i] = toLinear[color[i * 3 + c] ?? 0] ?? 0;
    return p;
  }) as [Float32Array, Float32Array, Float32Array];
  const luma = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const l = 0.2126 * (lin[0][i] ?? 0) + 0.7152 * (lin[1][i] ?? 0) + 0.0722 * (lin[2][i] ?? 0);
    luma[i] = l * (ao ? ((ao[i * 3] ?? 255) / 255) ** AO_POWER : 1);
  }
  level(luma);
  const avg = lin.map(mean);
  const avgL = 0.2126 * (avg[0] ?? 0) + 0.7152 * (avg[1] ?? 0) + 0.0722 * (avg[2] ?? 0);
  const small = lin.map((p) => {
    let q = p;
    for (let s = FULL; s > HUE_SIZE; s /= 2) q = halve(q, s);
    return q;
  }) as [Float32Array, Float32Array, Float32Array];
  const hue = new Uint8Array(HUE_SIZE * HUE_SIZE * 3);
  for (let i = 0; i < HUE_SIZE * HUE_SIZE; i++) {
    const rgb = small.map((p) => p[i] ?? 0);
    const l = 0.2126 * (rgb[0] ?? 0) + 0.7152 * (rgb[1] ?? 0) + 0.0722 * (rgb[2] ?? 0);
    for (let c = 0; c < 3; c++)
      hue[i * 3 + c] = byte((rgb[c] ?? 0) / Math.max(l, 1e-5) / ((avg[c] ?? 1) / avgL) / HUE_MAX);
  }
  const plane = (p: Uint8Array, c: number): Float32Array =>
    Float32Array.from({ length: n }, (_, i) => (p[i * 3 + c] ?? 0) / 255);
  let r = plane(rough, 0);
  if (src.rough !== undefined) {
    const shift = src.rough - mean(r);
    r = r.map((v) => Math.min(1, Math.max(0, v + shift)));
  }
  return {
    planes: [luma.map((v) => v / LUMA_MAX), plane(normal, 0), plane(normal, 1), r],
    hue,
    color: avg,
    rough: mean(r),
  };
}

// 이 기기의 ffmpeg는 webp를 쓰지 못해 Chromium 캔버스로 저장한다
async function encode(
  page: Page,
  rgb: Uint8Array,
  w: number,
  h: number,
  quality: number,
): Promise<Buffer> {
  const id = pending.push(Buffer.from(rgb.buffer, rgb.byteOffset, rgb.byteLength)) - 1;
  const b64 = await page.evaluate(
    async ([path, width, height, q]) => {
      const src = new Uint8Array(await (await fetch(path)).arrayBuffer());
      const img = new ImageData(width, height);
      for (let i = 0, j = 0; i < src.length; i += 3, j += 4) {
        img.data[j] = src[i] ?? 0;
        img.data[j + 1] = src[i + 1] ?? 0;
        img.data[j + 2] = src[i + 2] ?? 0;
        img.data[j + 3] = 255;
      }
      const canvas = new OffscreenCanvas(width, height);
      canvas.getContext('2d')?.putImageData(img, 0, 0);
      const blob = await canvas.convertToBlob({ type: 'image/webp', quality: q });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let s = '';
      for (let i = 0; i < bytes.length; i += 0x8000)
        s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(s);
    },
    [`/${id}`, w, h, quality] as const,
  );
  pending[id] = Buffer.alloc(0);
  return Buffer.from(b64, 'base64');
}

const pending: Buffer[] = [];

function quadrants(planes: readonly Float32Array[], size: number): Uint8Array {
  const side = size * 2;
  const out = new Uint8Array(side * side * 3);
  planes.forEach((p, q) => {
    const ox = (q % 2) * size;
    const oy = (q >> 1) * size;
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++)
        out.fill(
          byte(p[y * size + x] ?? 0),
          ((oy + y) * side + ox + x) * 3,
          ((oy + y) * side + ox + x) * 3 + 3,
        );
  });
  return out;
}

const QUALITY: Record<MaterialTier, number> = { high: 0.72, medium: 0.8 };

async function main(): Promise<void> {
  mkdirSync('public/assets/materials', { recursive: true });
  const server = createServer((req, res) => {
    const body = pending[Number((req.url ?? '/').slice(1) || NaN)];
    if (body) res.end(body);
    else res.setHeader('content-type', 'text/html').end('<!doctype html>');
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  let total = 0;
  const save = (url: string, data: Buffer): void => {
    const file = join('public', url);
    writeFileSync(file, data);
    total += statSync(file).size;
    console.log(`${file}  ${(data.length / 1024).toFixed(0)} KB`);
  };
  try {
    for (const set of Object.keys(LAYERS) as MaterialSet[]) {
      const layers = LAYERS[set];
      const results = await Promise.all(
        layers.map((l) => {
          const src = SOURCES[`${set}/${l.file}`];
          if (!src) throw new Error(`${set}/${l.file}: no source`);
          return bake(src, l.period);
        }),
      );
      const hue = new Uint8Array(HUE_SIZE * HUE_SIZE * 3 * layers.length);
      const baked: string[] = [];
      for (const [i, layer] of layers.entries()) {
        const b = results[i] as Baked;
        hue.set(b.hue, i * HUE_SIZE * HUE_SIZE * 3);
        for (const tier of Object.keys(DETAIL_SIZE[set]) as MaterialTier[]) {
          const size = DETAIL_SIZE[set][tier];
          const planes = b.planes.map((p) => {
            let q = p;
            for (let s = FULL; s > size; s /= 2) q = halve(q, s);
            return q;
          });
          save(
            detailUrl(set, tier, layer),
            await encode(page, quadrants(planes, size), size * 2, size * 2, QUALITY[tier]),
          );
        }
        const c = b.color.map((v) => Number(v.toFixed(4))).join(', ');
        baked.push(`  { color: [${c}], rough: ${Number(b.rough.toFixed(3))} }, // ${layer.file}`);
      }
      const name = set === 'floor' ? 'Floor' : 'Wall';
      writeFileSync(
        `src/materials/baked${name}.ts`,
        `// npm run assets가 쓴다. 손으로 고치지 않는다
import type { BakedLayer } from './shared';

export const ${set.toUpperCase()}_BAKED: readonly BakedLayer[] = [
${baked.join('\n')}
];
`,
      );
      save(hueUrl(set), await encode(page, hue, HUE_SIZE, HUE_SIZE * layers.length, 0.85));
    }
  } finally {
    await browser.close();
    server.close();
  }
  console.log(`total ${(total / 1024 / 1024).toFixed(2)} MB`);
}

if (process.argv[1]?.endsWith('materials.ts')) await main();
