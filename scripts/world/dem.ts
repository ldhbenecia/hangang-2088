import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { GROUND_STEP, unproject } from '../../src/world/format/projection';
import { demFile, demPixel } from './fetch';

export function decodePng(file: Uint8Array): { width: number; height: number; rgb: Uint8Array } {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  if (view.getUint8(24) !== 8 || view.getUint8(25) !== 2 || view.getUint8(28) !== 0) {
    throw new Error('png: 8비트 RGB만 읽는다');
  }
  const chunks: Uint8Array[] = [];
  for (let at = 8; at < file.length;) {
    const length = view.getUint32(at);
    if (view.getUint32(at + 4) === 0x49444154) chunks.push(file.subarray(at + 8, at + 8 + length));
    at += length + 12;
  }
  const raw = inflateSync(Buffer.concat(chunks));
  const stride = width * 3;
  const rgb = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let i = 0; i < stride; i++) {
      const at = y * stride + i;
      const left = i >= 3 ? (rgb[at - 3] ?? 0) : 0;
      const up = y > 0 ? (rgb[at - stride] ?? 0) : 0;
      const corner = i >= 3 && y > 0 ? (rgb[at - stride - 3] ?? 0) : 0;
      let guess = 0;
      if (filter === 1) guess = left;
      else if (filter === 2) guess = up;
      else if (filter === 3) guess = (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - corner;
        const [a, b, c] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - corner)];
        guess = a <= b && a <= c ? left : b <= c ? up : corner;
      }
      rgb[at] = (raw[y * (stride + 1) + 1 + i] ?? 0) + guess;
    }
  }
  return { width, height, rgb };
}

export type Sampler = (x: number, z: number) => number;

export function demSampler(): Sampler {
  const tiles = new Map<number, Uint8Array>();
  const pixel = (px: number, py: number): number => {
    const [tx, ty] = [Math.floor(px / 256), Math.floor(py / 256)];
    const key = tx * 65536 + ty;
    let rgb = tiles.get(key);
    if (!rgb) tiles.set(key, (rgb = decodePng(readFileSync(demFile(tx, ty))).rgb));
    const at = ((py - ty * 256) * 256 + px - tx * 256) * 3;
    return (rgb[at] ?? 0) * 256 + (rgb[at + 1] ?? 0) + (rgb[at + 2] ?? 0) / 256 - 32768;
  };
  return (x, z) => {
    const { lat, lon } = unproject(x, z);
    const p = demPixel(lat, lon);
    const [px, py] = [p.x - 0.5, p.y - 0.5];
    const [ix, iy] = [Math.floor(px), Math.floor(py)];
    const [fx, fy] = [px - ix, py - iy];
    const top = pixel(ix, iy) * (1 - fx) + pixel(ix + 1, iy) * fx;
    const bottom = pixel(ix, iy + 1) * (1 - fx) + pixel(ix + 1, iy + 1) * fx;
    return top * (1 - fy) + bottom * fy;
  };
}

// 기준점에서 GROUND_STEP 간격으로 놓인 격자. (col, row)의 자리는 ((x0 + col) * STEP, (z0 + row) * STEP)이다.
export class Grid {
  readonly data: Float64Array;

  constructor(
    readonly x0: number,
    readonly z0: number,
    readonly cols: number,
    readonly rows: number,
  ) {
    this.data = new Float64Array(cols * rows);
  }

  static from(like: Grid, value: (col: number, row: number) => number): Grid {
    const grid = new Grid(like.x0, like.z0, like.cols, like.rows);
    for (let r = 0; r < grid.rows; r++) {
      for (let c = 0; c < grid.cols; c++) grid.data[r * grid.cols + c] = value(c, r);
    }
    return grid;
  }

  at(col: number, row: number): number {
    const c = Math.min(Math.max(col, 0), this.cols - 1);
    const r = Math.min(Math.max(row, 0), this.rows - 1);
    return this.data[r * this.cols + c] ?? 0;
  }

  // 지형 메시와 같은 삼각형 위의 값(src/world/format/ground.ts)
  sample(x: number, z: number): number {
    const gx = x / GROUND_STEP - this.x0;
    const gz = z / GROUND_STEP - this.z0;
    const [c, r] = [Math.floor(gx), Math.floor(gz)];
    const [fx, fz] = [gx - c, gz - r];
    const nw = this.at(c, r);
    const se = this.at(c + 1, r + 1);
    const ne = this.at(c + 1, r);
    const sw = this.at(c, r + 1);
    return fx >= fz ? nw + (ne - nw) * fx + (se - ne) * fz : nw + (sw - nw) * fz + (se - sw) * fx;
  }
}

// 서울 전체는 600만 칸이라 배열을 바로 돈다. 가장자리 밖은 끝 칸을 되풀이한다.
function along(grid: Grid, vertical: boolean, visit: (line: Float64Array) => Float64Array): Grid {
  const out = new Grid(grid.x0, grid.z0, grid.cols, grid.rows);
  const [lines, length] = vertical ? [grid.cols, grid.rows] : [grid.rows, grid.cols];
  const [step, stride] = vertical ? [grid.cols, 1] : [1, grid.cols];
  const line = new Float64Array(length);
  for (let n = 0; n < lines; n++) {
    for (let i = 0; i < length; i++) line[i] = grid.data[n * stride + i * step] ?? 0;
    const result = visit(line);
    for (let i = 0; i < length; i++) out.data[n * stride + i * step] = result[i] ?? 0;
  }
  return out;
}

function slide(grid: Grid, radius: number, sign: 1 | -1): Grid {
  const pass = (line: Float64Array) => {
    const out = new Float64Array(line.length);
    for (let i = 0; i < line.length; i++) {
      let best = -Infinity;
      const end = Math.min(i + radius, line.length - 1);
      for (let k = Math.max(i - radius, 0); k <= end; k++) {
        const value = (line[k] ?? 0) * sign;
        if (value > best) best = value;
      }
      out[i] = best * sign;
    }
    return out;
  };
  return along(along(grid, false, pass), true, pass);
}

function blur(grid: Grid, sigma: number): Grid {
  const radius = Math.ceil(sigma * 3);
  const weights = Float64Array.from({ length: radius * 2 + 1 }, (_, i) =>
    Math.exp(-((i - radius) ** 2) / (2 * sigma * sigma)),
  );
  const total = weights.reduce((a, b) => a + b, 0);
  const pass = (line: Float64Array) => {
    const out = new Float64Array(line.length);
    const last = line.length - 1;
    for (let i = 0; i <= last; i++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) {
        const at = i + k < 0 ? 0 : i + k > last ? last : i + k;
        sum += (line[at] ?? 0) * (weights[k + radius] ?? 0);
      }
      out[i] = sum / total;
    }
    return out;
  };
  return along(along(grid, false, pass), true, pass);
}

const VOID = -20; // m. 서울에 이보다 낮은 땅은 없다

// 고도 자료에는 물가를 따라 수천 m 아래로 꺼진 빈 픽셀이 있다. 둘레 두 칸까지 버리고 가장자리에서부터 메운다.
export function fillVoids(raw: Grid): Grid {
  const low = slide(raw, 2, -1);
  const out = Grid.from(raw, (c, r) => raw.at(c, r));
  let holes: number[] = [];
  low.data.forEach((value, i) => {
    if (value < VOID) holes.push(i);
  });
  const open = new Set(holes);
  while (holes.length) {
    const filled: [number, number][] = [];
    for (const i of holes) {
      const [c, r] = [i % raw.cols, Math.floor(i / raw.cols)];
      let sum = 0;
      let count = 0;
      for (const [dc, dr] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const [x, y] = [c + dc, r + dr];
        if (x < 0 || y < 0 || x >= raw.cols || y >= raw.rows) continue;
        const at = y * raw.cols + x;
        if (open.has(at)) continue;
        sum += out.data[at] ?? 0;
        count++;
      }
      if (count) filled.push([i, sum / count]);
    }
    if (!filled.length) throw new Error('고도 자료가 모두 비었다');
    for (const [i, value] of filled) {
      out.data[i] = value;
      open.delete(i);
    }
    holes = holes.filter((i) => open.has(i));
  }
  return out;
}

// 위성 고도에는 건물 높이가 섞여 있다. 건물이 찬 곳만 좁은 봉우리를 깎고 고르게 편다. 비탈과 산은 남는다.
// built는 건폐율(0..1), tall은 높은 건물의 건폐율이다. 높은 건물이 모인 곳일수록 넓은 봉우리까지 깎는다.
export function bareEarth(raw: Grid, built: Grid, tall: Grid): Grid {
  const open = (radius: number, sigma: number) =>
    blur(slide(slide(raw, radius, -1), radius, 1), sigma);
  const natural = blur(raw, 0.8);
  const narrow = open(4, 3);
  const wide = open(11, 6);
  const share = (grid: Grid, full: number) => {
    const spread = blur(slide(grid, 1, 1), 4);
    return Grid.from(grid, (c, r) => Math.min(spread.at(c, r) / full, 1));
  };
  const city = share(built, 0.15);
  const core = share(tall, 0.08);
  const mixed = Grid.from(raw, (c, r) => {
    const k = core.at(c, r);
    const flat = narrow.at(c, r) * (1 - k) + wide.at(c, r) * k;
    return natural.at(c, r) * (1 - city.at(c, r)) + flat * city.at(c, r);
  });
  const smooth = blur(mixed, 2);
  return Grid.from(raw, (c, r) => {
    const k = city.at(c, r);
    return mixed.at(c, r) * (1 - k) + smooth.at(c, r) * k;
  });
}
