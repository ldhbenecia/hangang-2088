// CC0 원본에 없는 미래 표면을 높이맵으로 그린다. 결과는 원본 질감과 같은 네 값이고 가장자리가 이어진다
import { createRng, type Rng } from '../../src/core/random';

export interface Drawn {
  luma: Float32Array; // 선형 밝기(평균은 굽는 쪽에서 1로 맞춘다)
  height: Float32Array; // m
  rough: Float32Array;
  color: readonly [number, number, number]; // 선형 평균색
}

type Paint = (n: number, rng: Rng) => Drawn;

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const blank = (n: number, v: number): Float32Array => new Float32Array(n * n).fill(v);
const wrap = (v: number, n: number): number => ((v % n) + n) % n;

// 이어지는 얼룩: 격자 값을 부드럽게 잇는다
function blotch(n: number, cells: number, rng: Rng): Float32Array {
  const g = Float32Array.from({ length: cells * cells }, () => rng.next());
  const out = new Float32Array(n * n);
  const at = (x: number, y: number): number => g[wrap(y, cells) * cells + wrap(x, cells)] ?? 0;
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const u = (x / n) * cells;
      const v = (y / n) * cells;
      const xi = Math.floor(u);
      const yi = Math.floor(v);
      const s = (u - xi) ** 2 * (3 - 2 * (u - xi));
      const t = (v - yi) ** 2 * (3 - 2 * (v - yi));
      const a = at(xi, yi) + (at(xi + 1, yi) - at(xi, yi)) * s;
      const b = at(xi, yi + 1) + (at(xi + 1, yi + 1) - at(xi, yi + 1)) * s;
      out[y * n + x] = a + (b - a) * t;
    }
  return out;
}

function dirt(n: number, rng: Rng): Float32Array {
  const layers = [8, 24, 96, 320].map((c) => blotch(n, c, rng));
  const w = [0.4, 0.28, 0.2, 0.12];
  return Float32Array.from({ length: n * n }, (_, i) =>
    layers.reduce((s, l, k) => s + (l[i] ?? 0) * (w[k] ?? 0), 0),
  );
}

// 한 칸을 번갈아 갈라 크기가 다른 판으로 나눈다
function split(r: Rect, min: number, rng: Rng, out: Rect[]): void {
  const wide = r.w >= r.h;
  const span = wide ? r.w : r.h;
  if (span < min * 2 || (span < min * 4 && rng.chance(0.25))) {
    out.push(r);
    return;
  }
  const cut = Math.round((span * rng.range(0.3, 0.7)) / 16) * 16;
  if (cut <= 0 || cut >= span) {
    out.push(r);
    return;
  }
  split(wide ? { ...r, w: cut } : { ...r, h: cut }, min, rng, out);
  split(
    wide ? { ...r, x: r.x + cut, w: r.w - cut } : { ...r, y: r.y + cut, h: r.h - cut },
    min,
    rng,
    out,
  );
}

function fill(
  n: number,
  r: Rect,
  fn: (i: number, edge: number, x: number, y: number) => void,
): void {
  for (let y = 0; y < r.h; y++)
    for (let x = 0; x < r.w; x++)
      fn(
        wrap(r.y + y, n) * n + wrap(r.x + x, n),
        Math.min(x + 0.5, y + 0.5, r.w - x - 0.5, r.h - y - 0.5),
        x,
        y,
      );
}

const smooth = (a: number, b: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function dot(n: number, h: Float32Array, cx: number, cy: number, r: number, up: number): void {
  for (let y = -r; y <= r; y++)
    for (let x = -r; x <= r; x++) {
      const d = Math.hypot(x, y) / r;
      if (d >= 1) continue;
      const i = wrap(cy + y, n) * n + wrap(cx + x, n);
      h[i] = (h[i] ?? 0) + up * Math.sqrt(1 - d * d);
    }
}

// 설비 외피: 크기가 다른 판, 리벳, 환기 살, 얕은 홈
const machinery: Paint = (n, rng) => {
  const luma = blank(n, 0);
  const height = blank(n, 0);
  const rough = blank(n, 0.5);
  const grime = dirt(n, rng);
  const panels: Rect[] = [];
  split({ x: 0, y: 0, w: n, h: n }, 96, rng, panels);
  for (const p of panels) {
    const lift = rng.pick([0, 0, 0.006, 0.014, -0.01]);
    const tone = rng.range(0.75, 1.25);
    const kind = rng.next();
    const vent = kind < 0.22 && Math.min(p.w, p.h) > 90;
    const ribs = kind > 0.88;
    const along = p.w >= p.h;
    fill(n, p, (i, e, x, y) => {
      const seam = 1 - smooth(2, 5, e);
      let z = lift * smooth(3, 9, e) - 0.012 * seam;
      let l = tone * (1 - 0.75 * seam);
      const s = along ? x : y;
      if (vent && e > 18) {
        const f = (s % 16) / 16;
        z -= 0.014 * smooth(0.25, 0.45, f) * (1 - smooth(0.85, 1, f));
        l *= f > 0.4 && f < 0.95 ? 0.35 : 1.1;
      } else if (ribs && e > 12) z += 0.006 * (0.5 + 0.5 * Math.cos((s / 24) * Math.PI * 2));
      const g = grime[i] ?? 0.5;
      const worn = smooth(0.55, 0.75, g);
      luma[i] = l * (0.7 + 0.6 * g) * (1 + 0.5 * worn * (1 - smooth(4, 14, e)));
      height[i] = z;
      rough[i] = 0.34 + 0.4 * g + 0.2 * seam;
    });
    if (!vent && !ribs && Math.min(p.w, p.h) > 64)
      for (const [dx, dy] of [
        [14, 14],
        [p.w - 14, 14],
        [14, p.h - 14],
        [p.w - 14, p.h - 14],
      ] as const)
        dot(n, height, p.x + dx, p.y + dy, 5, 0.006);
  }
  return { luma, height, rough, color: [0.105, 0.112, 0.12] };
};

// 검은 유리: 한 변이 주기의 절반인 판 네 장, 가는 줄눈, 살짝 울렁이는 면
const blackGlass: Paint = (n, rng) => {
  const wave = blotch(n, 6, rng);
  const film = dirt(n, rng);
  const luma = blank(n, 0);
  const height = blank(n, 0);
  const rough = blank(n, 0);
  const tones = Array.from({ length: 4 }, () => rng.range(0.85, 1.15));
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      const half = n / 2;
      const e = Math.min(x % half, half - 1 - (x % half), y % half, half - 1 - (y % half));
      const joint = 1 - smooth(3, 6, e);
      luma[i] =
        (tones[(y < half ? 0 : 2) + (x < half ? 0 : 1)] ?? 1) *
        (0.8 + 0.4 * (film[i] ?? 0.5)) *
        (1 - 0.6 * joint);
      height[i] = 0.004 * (wave[i] ?? 0) - 0.01 * joint;
      rough[i] = 0.05 + 0.14 * smooth(0.45, 0.8, film[i] ?? 0.5) + 0.5 * joint;
    }
  return { luma, height, rough, color: [0.012, 0.015, 0.018] };
};

// 금속 격자: 세로 살 3.1 cm 간격, 가로대 12.5 cm 간격, 틈은 검다
const grating: Paint = (n, rng) => {
  const g = dirt(n, rng);
  const luma = blank(n, 0);
  const height = blank(n, 0);
  const rough = blank(n, 0);
  const near = (v: number, step: number): number => Math.abs(((v + step / 2) % step) - step / 2);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      const bar = 1 - smooth(4, 7, near(x, 32));
      const rod = 1 - smooth(5, 8, near(y, 128));
      const frame = 1 - smooth(14, 18, Math.min(near(x, n), near(y, n)));
      const solid = Math.max(bar, 0.85 * rod, frame);
      luma[i] = 0.04 + solid * (0.6 + 0.8 * (g[i] ?? 0.5));
      height[i] = 0.016 * solid;
      rough[i] = 0.9 - 0.5 * solid + 0.25 * ((g[i] ?? 0.5) - 0.5);
    }
  return { luma, height, rough, color: [0.05, 0.053, 0.056] };
};

// 덱 세라믹: 1 m × 0.5 m 판, 둥근 모서리, 배수 홈
const deckCeramic: Paint = (n, rng) => {
  const g = dirt(n, rng);
  const luma = blank(n, 0);
  const height = blank(n, 0);
  const rough = blank(n, 0);
  for (let row = 0; row < 4; row++)
    for (let col = 0; col < 2; col++) {
      const w = n / 2;
      const h = n / 4;
      const tone = rng.range(0.85, 1.15);
      const slot = row % 2 === 1;
      fill(n, { x: col * w + (row % 2) * (w / 2), y: row * h, w, h }, (i, e, _x, y) => {
        const joint = 1 - smooth(2, 5, e);
        const drain = slot && e > 40 && Math.abs(y - h / 2) < 5 ? 1 : 0;
        const d = g[i] ?? 0.5;
        luma[i] = tone * (0.75 + 0.5 * d) * (1 - 0.7 * joint) * (1 - 0.7 * drain);
        height[i] = -0.008 * joint - 0.008 * drain + 0.002 * smooth(5, 16, e);
        rough[i] = 0.38 + 0.35 * d + 0.2 * joint;
      });
    }
  return { luma, height, rough, color: [0.085, 0.09, 0.095] };
};

export const DRAW: Readonly<Record<string, Paint>> = {
  machinery,
  blackGlass,
  grating,
  deckCeramic,
};

export function draw(id: string, n: number): Drawn {
  const paint = DRAW[id];
  if (!paint) throw new Error(`no procedural texture: ${id}`);
  return paint(n, createRng(2088 + Object.keys(DRAW).indexOf(id)));
}

// 높이(m)를 접선 기울기로. 이미지 위쪽이 +y(GL 방식). 반환은 0..1로 담은 nx, ny
export function slopes(
  height: Float32Array,
  n: number,
  period: number,
): [Float32Array, Float32Array] {
  const nx = new Float32Array(n * n);
  const ny = new Float32Array(n * n);
  const k = n / period / 2;
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const at = (dx: number, dy: number): number =>
        height[wrap(y + dy, n) * n + wrap(x + dx, n)] ?? 0;
      const sx = -(at(1, 0) - at(-1, 0)) * k;
      const sy = (at(0, 1) - at(0, -1)) * k;
      const l = Math.hypot(sx, sy, 1);
      nx[y * n + x] = 0.5 + (0.5 * sx) / l;
      ny[y * n + x] = 0.5 + (0.5 * sy) / l;
    }
  return [nx, ny];
}
