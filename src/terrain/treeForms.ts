import { createRng, type Rng } from '../core/random';
import { ATLAS_CELL, ATLAS_PITCH, CLUMP_BOXES } from './greenbeltFormat';

// 나무 형태의 유일한 출처. 가까이서는 이 삼각형을 그대로 그리고, 멀리서는 같은 삼각형을 구운 그림을 쓴다
export const FORM = { round: 0, wide: 1, conifer: 2, shrub: 3 } as const;

export interface TreeForm {
  pos: number[]; // m, 삼각형마다 정점 셋
  nor: number[];
  shade: number[]; // 정점마다 0..1, 0은 줄기, SHADOW는 발밑 그림자
}

const SHADOW = 0.14; // 그림판 밝기. 줄기(0)와 잎(0.2 이상) 사이

type V = readonly [number, number, number];

const PHI = (1 + Math.sqrt(5)) / 2;
const ICO_V: readonly V[] = [
  [-1, PHI, 0],
  [1, PHI, 0],
  [-1, -PHI, 0],
  [1, -PHI, 0],
  [0, -1, PHI],
  [0, 1, PHI],
  [0, -1, -PHI],
  [0, 1, -PHI],
  [PHI, 0, -1],
  [PHI, 0, 1],
  [-PHI, 0, -1],
  [-PHI, 0, 1],
];
const ICO_F: readonly V[] = [
  [0, 11, 5],
  [0, 5, 1],
  [0, 1, 7],
  [0, 7, 10],
  [0, 10, 11],
  [1, 5, 9],
  [5, 11, 4],
  [11, 10, 2],
  [10, 7, 6],
  [7, 1, 8],
  [3, 9, 4],
  [3, 4, 2],
  [3, 2, 6],
  [3, 6, 8],
  [3, 8, 9],
  [4, 9, 5],
  [2, 4, 11],
  [6, 2, 10],
  [8, 6, 7],
  [9, 8, 1],
];

function tri(f: TreeForm, p: readonly V[], n: readonly V[], s: readonly number[]): void {
  for (let i = 0; i < 3; i++) {
    f.pos.push(...(p[i] as V));
    f.nor.push(...(n[i] as V));
    f.shade.push(s[i] ?? 0);
  }
}

// 울퉁불퉁한 잎 덩어리. 아래쪽이 어두워 겹친 덩어리가 갈라져 보인다
function lobe(f: TreeForm, rng: Rng, c: V, r: V): void {
  const len = Math.hypot(1, PHI);
  const spin = rng.range(0, Math.PI * 2);
  const co = Math.cos(spin);
  const si = Math.sin(spin);
  const tone = rng.range(-0.08, 0.08);
  const v = ICO_V.map(([x, y, z]) => {
    const n: V = [(x * co + z * si) / len, y / len, (z * co - x * si) / len];
    const k = rng.range(0.86, 1.14);
    const p: V = [c[0] + n[0] * r[0] * k, c[1] + n[1] * r[1] * k, c[2] + n[2] * r[2] * k];
    return { n, p, s: 0.62 + 0.3 * n[1] + tone + rng.range(-0.05, 0.05) };
  });
  for (const face of ICO_F) {
    const q = face.map((i) => v[i] as (typeof v)[number]);
    tri(
      f,
      q.map((a) => a.p),
      q.map((a) => a.n),
      q.map((a) => a.s),
    );
  }
}

function trunk(f: TreeForm, h: number, r0: number, r1: number): void {
  const at = (i: number, r: number, y: number): V => {
    const a = (i * Math.PI) / 2;
    return [Math.cos(a) * r, y, Math.sin(a) * r];
  };
  for (let i = 0; i < 4; i++) {
    const [a, b, c, d] = [at(i, r0, -0.6), at(i, r1, h), at(i + 1, r1, h), at(i + 1, r0, -0.6)];
    const [n0, n1] = [at(i, 1, 0), at(i + 1, 1, 0)];
    tri(f, [a, b, c], [n0, n0, n1], [0, 0, 0]);
    tri(f, [a, c, d], [n0, n1, n1], [0, 0, 0]);
  }
}

function skirt(f: TreeForm, rng: Rng, y: number, h: number, r: number): void {
  const N = 7;
  const spin = rng.range(0, 1);
  const rim = Array.from({ length: N }, (_, i) => {
    const a = ((i + spin) / N) * Math.PI * 2;
    const k = r * rng.range(0.82, 1.14);
    return {
      p: [Math.cos(a) * k, y + rng.range(-0.35, 0.2), Math.sin(a) * k] as V,
      n: [Math.cos(a) * 0.88, 0.48, Math.sin(a) * 0.88] as V,
    };
  });
  for (let i = 0; i < N; i++) {
    const a = rim[i] as (typeof rim)[number];
    const b = rim[(i + 1) % N] as (typeof rim)[number];
    const n: V = [(a.n[0] + b.n[0]) / 2, 0.55, (a.n[2] + b.n[2]) / 2];
    tri(f, [a.p, [0, y + h, 0], b.p], [a.n, n, b.n], [0.42, 0.9, 0.42]);
  }
}

// 배율 1에서 활엽수 11 m와 9.5 m, 침엽수 13 m, 관목 1.6 m
export function buildTreeForms(): TreeForm[] {
  const make = (seed: number, draw: (f: TreeForm, rng: Rng) => void): TreeForm => {
    const f: TreeForm = { pos: [], nor: [], shade: [] };
    draw(f, createRng(seed));
    return f;
  };
  return [
    make(501, (f, rng) => {
      trunk(f, 3.4, 0.3, 0.2);
      lobe(f, rng, [0.3, 4.3, 0.2], [3.1, 2.6, 3]);
      lobe(f, rng, [-1.1, 6.4, -0.8], [2.5, 2.3, 2.4]);
      lobe(f, rng, [0.7, 8.3, 0.4], [2, 2.2, 2]);
    }),
    make(502, (f, rng) => {
      trunk(f, 2.8, 0.36, 0.24);
      lobe(f, rng, [0, 5.9, 0], [3.2, 3, 3.2]);
      lobe(f, rng, [2.3, 3.9, 0.9], [2.5, 2, 2.4]);
      lobe(f, rng, [-2, 4.2, 1.2], [2.4, 2.1, 2.3]);
      lobe(f, rng, [-0.2, 3.9, -2.3], [2.6, 2, 2.2]);
    }),
    make(503, (f, rng) => {
      trunk(f, 2.6, 0.26, 0.2);
      skirt(f, rng, 1.8, 4.6, 3);
      skirt(f, rng, 4.2, 4.2, 2.45);
      skirt(f, rng, 6.7, 3.9, 1.8);
      skirt(f, rng, 9.2, 3.9, 1.1);
    }),
    make(504, (f, rng) => {
      lobe(f, rng, [0, 0.7, 0], [1.2, 0.95, 1.1]);
      lobe(f, rng, [1.1, 0.45, 0.5], [0.85, 0.7, 0.8]);
    }),
  ];
}

const DISC_R = [3.1, 3.7, 2.7, 1.5]; // m, 형태마다 발밑 그림자 반경

function disc(r: number): TreeForm {
  const f: TreeForm = { pos: [], nor: [], shade: [] };
  const at = (i: number): V => {
    const a = (i / 10) * Math.PI * 2;
    return [Math.cos(a) * r, 0.05, Math.sin(a) * r];
  };
  const up: V = [0, 1, 0];
  for (let i = 0; i < 10; i++)
    tri(f, [[0, 0.05, 0], at(i), at(i + 1)], [up, up, up], [SHADOW, SHADOW, SHADOW]);
  return f;
}

export interface ClumpPart {
  form: number;
  x: number; // m, 무리 가운데에서
  z: number;
  s: number;
  yaw: number;
}

const part = (form: number, x: number, z: number, s: number, yaw: number): ClumpPart => ({
  form,
  x,
  z,
  s,
  yaw,
});

// CLUMP 번호 순서
export const CLUMP_PARTS: readonly (readonly ClumpPart[])[] = [
  [
    part(FORM.round, -4.2, 1.6, 1.12, 0.4),
    part(FORM.wide, 3.6, 2.4, 1.05, 2.1),
    part(FORM.round, 0.6, -4.4, 0.86, 4.4),
  ],
  [
    part(FORM.wide, -1.8, -0.8, 1.08, 1.2),
    part(FORM.shrub, 4.6, 1.6, 1.15, 0.3),
    part(FORM.shrub, 2.4, 4.4, 0.8, 3.2),
    part(FORM.shrub, -5.2, 3.8, 0.95, 5),
  ],
  [
    part(FORM.conifer, -3.6, -1.6, 1.05, 0.7),
    part(FORM.round, 3.4, -1, 0.95, 2.6),
    part(FORM.conifer, 0.4, 4, 0.78, 4),
  ],
  [
    part(FORM.conifer, -2.8, 1.2, 1.12, 0.2),
    part(FORM.conifer, 2.8, 1.8, 0.92, 1.7),
    part(FORM.conifer, 0.2, -3.2, 0.72, 3.3),
  ],
  [
    part(FORM.shrub, -1.8, 0.6, 1.1, 0.9),
    part(FORM.shrub, 1.3, -1.2, 0.85, 2.4),
    part(FORM.shrub, 1.7, 1.7, 0.7, 4.7),
  ],
  [part(FORM.wide, 0, 0, 1.16, 0.6)],
];

function hash(x: number, y: number): number {
  const v = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return v - Math.floor(v);
}

function noise(x: number, y: number): number {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const u = x - i;
  const v = y - j;
  const top = hash(i, j) + (hash(i + 1, j) - hash(i, j)) * u;
  const low = hash(i, j + 1) + (hash(i + 1, j + 1) - hash(i, j + 1)) * u;
  return top + (low - top) * v;
}

export interface TreeAtlas {
  data: Uint8Array;
  width: number;
  height: number;
}

// 무리마다 옆과 위에서 본 그림을 굽는다. RG = 카드 기준 법선, B = 밝기(0.1 아래는 줄기), A = 있음
export function bakeTreeAtlas(): TreeAtlas {
  const C = ATLAS_CELL;
  const width = C * CLUMP_PARTS.length;
  const height = C * ATLAS_PITCH.length;
  const data = new Uint8Array(width * height * 4);
  const forms = buildTreeForms();
  const discs = DISC_R.map(disc);
  const buf = new Float32Array(C * C * 4); // 깊이, 법선 x, y, 밝기
  ATLAS_PITCH.forEach((pitch, row) => {
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    CLUMP_PARTS.forEach((parts, col) => {
      const { size, cy } = CLUMP_BOXES[col] as (typeof CLUMP_BOXES)[number];
      for (let k = 0; k < buf.length; k += 4) buf[k] = -Infinity;
      const drawn = parts.flatMap((q) => [
        { q, f: discs[q.form] as TreeForm },
        { q, f: forms[q.form] as TreeForm },
      ]);
      for (const { q, f } of drawn) {
        const co = Math.cos(q.yaw);
        const si = Math.sin(q.yaw);
        const view = (a: readonly number[], i: number, at: boolean): V => {
          const x0 = a[i * 3] ?? 0;
          const y0 = a[i * 3 + 1] ?? 0;
          const z0 = a[i * 3 + 2] ?? 0;
          const k = at ? q.s : 1;
          const x = (x0 * co + z0 * si) * k + (at ? q.x : 0);
          const z = (z0 * co - x0 * si) * k + (at ? q.z : 0);
          const y = y0 * k - (at ? cy : 0);
          return [x, y * cp - z * sp, y * sp + z * cp];
        };
        for (let t = 0; t < f.shade.length; t += 3) {
          const p = [0, 1, 2].map((i) => {
            const v = view(f.pos, t + i, true);
            return [(v[0] / size + 0.5) * C, (v[1] / size + 0.5) * C, v[2]] as V;
          }) as [V, V, V];
          const n = [0, 1, 2].map((i) => view(f.nor, t + i, false)) as [V, V, V];
          const [a, b, c] = p;
          const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
          if (Math.abs(area) < 1e-6) continue;
          const u0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0])));
          const u1 = Math.min(C - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
          const v0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1])));
          const v1 = Math.min(C - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
          for (let v = v0; v <= v1; v++) {
            for (let u = u0; u <= u1; u++) {
              const px = u + 0.5;
              const py = v + 0.5;
              const wb = ((px - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (py - a[1])) / area;
              const wc = ((b[0] - a[0]) * (py - a[1]) - (px - a[0]) * (b[1] - a[1])) / area;
              const wa = 1 - wb - wc;
              if (wa < 0 || wb < 0 || wc < 0) continue;
              const depth = a[2] * wa + b[2] * wb + c[2] * wc;
              const k = (v * C + u) * 4;
              if (depth <= (buf[k] ?? 0)) continue;
              buf[k] = depth;
              buf[k + 1] = n[0][0] * wa + n[1][0] * wb + n[2][0] * wc;
              buf[k + 2] = n[0][1] * wa + n[1][1] * wb + n[2][1] * wc;
              buf[k + 3] =
                (f.shade[t] ?? 0) * wa + (f.shade[t + 1] ?? 0) * wb + (f.shade[t + 2] ?? 0) * wc;
            }
          }
        }
      }
      for (let v = 0; v < C; v++) {
        for (let u = 0; u < C; u++) {
          // 읽는 자리를 잡음만큼 밀어 가장자리를 잎처럼 해지게 한다
          const jx = (noise(u / 3.1 + col * 40, v / 3.1) - 0.5) * 7;
          const jy = (noise(u / 3.1, v / 3.1 + 60 + row * 40) - 0.5) * 7;
          const su = Math.min(C - 1, Math.max(0, Math.round(u + jx)));
          const sv = Math.min(C - 1, Math.max(0, Math.round(v + jy)));
          let k = (sv * C + su) * 4;
          const own = (v * C + u) * 4;
          if (buf[own] !== -Infinity && (buf[own + 3] ?? 0) < 0.05) k = own; // 줄기는 곧게 둔다
          const hit = buf[k] !== -Infinity;
          const leaf = noise(u / 2.2 + 9, v / 2.2 + col * 17);
          const s = buf[k + 3] ?? 0;
          const o = ((row * C + v) * width + col * C + u) * 4;
          const nx = hit ? (buf[k + 1] ?? 0) + (leaf - 0.5) * 0.35 : 0;
          const ny = hit ? (buf[k + 2] ?? 0) + (noise(u / 2.2, v / 2.2 + 33) - 0.5) * 0.35 : 0;
          const flat = Math.abs(s - SHADOW) < 0.01;
          const bright = !hit
            ? 0.5
            : s < 0.05
              ? 0
              : flat
                ? SHADOW
                : Math.max(0.2, s * (0.72 + 0.56 * leaf));
          data[o] = Math.round((Math.max(-1, Math.min(1, nx)) * 0.5 + 0.5) * 255);
          data[o + 1] = Math.round((Math.max(-1, Math.min(1, ny)) * 0.5 + 0.5) * 255);
          data[o + 2] = Math.round(Math.min(1, bright) * 255);
          data[o + 3] = hit ? 255 : 0;
        }
      }
    });
  });
  return { data, width, height };
}
