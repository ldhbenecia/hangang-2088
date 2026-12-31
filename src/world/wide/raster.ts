import { AreaKind, RoadKind, WIDE_CELL, type WideWorld } from '../format';

export const FINE = WIDE_CELL / 2; // m, 물과 길을 그리는 칸
export const MESH_STEP = 2; // 땅 격자의 한 칸이 덮는 자료의 칸 수

// 칸마다 RGBA: 물이 덮는 비율, 큰길이 덮는 비율, 건폐율, 숲과 풀
export interface WideRaster {
  width: number;
  height: number;
  data: Uint8Array<ArrayBuffer>;
}

const GREEN: ReadonlySet<number> = new Set([
  AreaKind.farmland,
  AreaKind.cemetery,
  AreaKind.park,
  AreaKind.forest,
  AreaKind.scrub,
  AreaKind.grass,
  AreaKind.garden,
]);
const ROAD_WIDTH: Partial<Record<number, number>> = {
  [RoadKind.motorway]: 34,
  [RoadKind.trunk]: 30,
  [RoadKind.primary]: 26,
};
const PARTS = 5; // 가로와 세로로 나누는 수
const SUB = 4; // 물가를 부드럽게 하려고 한 칸을 네 줄로 나눠 채운다

export function rasterWide(w: WideWorld): WideRaster {
  const width = w.cols * 2;
  const height = w.rows * 2;
  const data = new Uint8Array(width * height * 4);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const c = (y >> 1) * w.cols + (x >> 1);
      const o = (y * width + x) * 4;
      data[o + 2] = w.built[c] ?? 0;
      data[o + 3] = GREEN.has(w.land[c] ?? 0) ? 255 : 0;
    }
  }

  // 다각형마다 짝홀 규칙으로 가로줄을 채운다. 구멍(섬)은 저절로 빠진다
  const cover = new Float32Array(width);
  for (let p = 0; p + 1 < w.waterRing.length; p++) {
    const edges: [number, number, number, number][] = [];
    let [top, bottom] = [Infinity, -Infinity];
    for (let r = w.waterRing[p] ?? 0; r < (w.waterRing[p + 1] ?? 0); r++) {
      const [a, b] = [w.waterStart[r] ?? 0, w.waterStart[r + 1] ?? 0];
      for (let i = a; i < b; i++) {
        const j = i + 1 < b ? i + 1 : a;
        const z0 = ((w.waterZ[i] ?? 0) - w.z0) / FINE;
        const z1 = ((w.waterZ[j] ?? 0) - w.z0) / FINE;
        [top, bottom] = [Math.min(top, z0), Math.max(bottom, z0)];
        if (z0 === z1) continue;
        edges.push([
          ((w.waterX[i] ?? 0) - w.x0) / FINE,
          z0,
          ((w.waterX[j] ?? 0) - w.x0) / FINE,
          z1,
        ]);
      }
    }
    for (let y = Math.max(0, Math.floor(top)); y < Math.min(height, Math.ceil(bottom)); y++) {
      cover.fill(0);
      for (let k = 0; k < SUB; k++) {
        const z = y + (k + 0.5) / SUB;
        const xs: number[] = [];
        for (const [x0, z0, x1, z1] of edges)
          if (z0 <= z !== z1 <= z) xs.push(x0 + ((z - z0) / (z1 - z0)) * (x1 - x0));
        xs.sort((a, b) => a - b);
        for (let i = 0; i + 1 < xs.length; i += 2) {
          const from = Math.max(0, xs[i] ?? 0);
          const to = Math.min(width, xs[i + 1] ?? 0);
          for (let x = Math.floor(from); x < to; x++)
            cover[x] = (cover[x] ?? 0) + (Math.min(to, x + 1) - Math.max(from, x)) / SUB;
        }
      }
      for (let x = 0; x < width; x++) {
        const v = cover[x] ?? 0;
        const o = (y * width + x) * 4;
        if (v > 0) data[o] = Math.min(255, (data[o] ?? 0) + Math.round(v * 255));
      }
    }
  }

  for (let r = 0; r + 1 < w.roadStart.length; r++) {
    const half = (ROAD_WIDTH[w.roadKind[r] ?? 0] ?? 20) / FINE / 2;
    for (let i = w.roadStart[r] ?? 0; i + 1 < (w.roadStart[r + 1] ?? 0); i++) {
      const ax = ((w.roadX[i] ?? 0) - w.x0) / FINE;
      const az = ((w.roadZ[i] ?? 0) - w.z0) / FINE;
      const dx = ((w.roadX[i + 1] ?? 0) - w.x0) / FINE - ax;
      const dz = ((w.roadZ[i + 1] ?? 0) - w.z0) / FINE - az;
      const pad = half + 0.5;
      const len2 = dx * dx + dz * dz || 1;
      const y1 = Math.min(height - 1, Math.floor(Math.max(az, az + dz) + pad));
      const x1 = Math.min(width - 1, Math.floor(Math.max(ax, ax + dx) + pad));
      for (let y = Math.max(0, Math.floor(Math.min(az, az + dz) - pad)); y <= y1; y++) {
        for (let x = Math.max(0, Math.floor(Math.min(ax, ax + dx) - pad)); x <= x1; x++) {
          const [px, pz] = [x + 0.5 - ax, y + 0.5 - az];
          const t = Math.max(0, Math.min(1, (px * dx + pz * dz) / len2));
          const v = Math.max(0, Math.min(1, half + 0.5 - Math.hypot(px - dx * t, pz - dz * t)));
          const o = (y * width + x) * 4 + 1;
          data[o] = Math.max(data[o] ?? 0, Math.round(v * 255));
        }
      }
    }
  }
  return { width, height, data };
}

export interface WideMesh {
  position: Float32Array; // 절대 좌표 m
  normal: Int8Array; // 4개씩, 마지막은 비움
  parts: WidePart[];
}

// 정점을 함께 쓰는 조각. 보이는 것만 그리려고 나눈다
export interface WidePart {
  index: Uint32Array;
  sphere: [x: number, y: number, z: number, r: number];
}

export function meshWide(w: WideWorld): WideMesh {
  const cols = Math.floor((w.cols - 1) / MESH_STEP) + 1;
  const rows = Math.floor((w.rows - 1) / MESH_STEP) + 1;
  const step = WIDE_CELL * MESH_STEP;
  const h = (x: number, z: number): number => {
    const i = Math.max(0, Math.min(cols - 1, x)) * MESH_STEP;
    const j = Math.max(0, Math.min(rows - 1, z)) * MESH_STEP;
    return (w.ground[j * w.cols + i] ?? 0) / 10;
  };
  const position = new Float32Array(cols * rows * 3);
  const normal = new Int8Array(cols * rows * 4);
  for (let z = 0; z < rows; z++) {
    for (let x = 0; x < cols; x++) {
      const i = z * cols + x;
      position.set(
        [w.x0 + WIDE_CELL / 2 + x * step, h(x, z), w.z0 + WIDE_CELL / 2 + z * step],
        i * 3,
      );
      const nx = h(x - 1, z) - h(x + 1, z);
      const nz = h(x, z - 1) - h(x, z + 1);
      const l = 127 / Math.hypot(nx, 2 * step, nz);
      normal.set([nx * l, 2 * step * l, nz * l, 0], i * 4);
    }
  }
  const parts: WidePart[] = [];
  const cut = (n: number, k: number): number => Math.round(((n - 1) * k) / PARTS);
  for (let pz = 0; pz < PARTS; pz++) {
    for (let px = 0; px < PARTS; px++) {
      const [x0, x1, z0, z1] = [cut(cols, px), cut(cols, px + 1), cut(rows, pz), cut(rows, pz + 1)];
      const index = new Uint32Array((x1 - x0) * (z1 - z0) * 6);
      let q = 0;
      let [low, high] = [Infinity, -Infinity];
      for (let z = z0; z <= z1; z++) {
        for (let x = x0; x <= x1; x++) {
          const i = z * cols + x;
          const y = position[i * 3 + 1] ?? 0;
          [low, high] = [Math.min(low, y), Math.max(high, y)];
          if (x === x1 || z === z1) continue;
          index.set([i, i + cols, i + 1, i + 1, i + cols, i + cols + 1], q);
          q += 6;
        }
      }
      const at = (a: number, b: number, from: number): number =>
        from + WIDE_CELL / 2 + ((a + b) / 2) * step;
      parts.push({
        index,
        sphere: [
          at(x0, x1, w.x0),
          (low + high) / 2,
          at(z0, z1, w.z0),
          Math.hypot(((x1 - x0) * step) / 2, (high - low) / 2, ((z1 - z0) * step) / 2),
        ],
      });
    }
  }
  return { position, normal, parts };
}
