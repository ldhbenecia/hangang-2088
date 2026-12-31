import * as THREE from 'three';
import { ROUTE_WIDTH, RouteEnd, type Loop, type V3 } from './sidewalks';

const STEP = 1; // m, 점 사이

// 꺾인 길들을 고르게 나눈 점으로 이어 담는다
export class RouteBook {
  private readonly points: number[] = [];

  add(
    line: readonly V3[],
    ends: number,
    height?: (p: V3) => number,
    stop: readonly number[] = [], // RouteEnd.crossing의 멈추는 자리, 기다리는 시간, 주기
  ): Loop {
    const closed = (ends & RouteEnd.closed) !== 0;
    const all = closed && line[0] ? [...line, line[0]] : line;
    const at = [0];
    for (let i = 1; i < all.length; i++) {
      const [p, q] = [all[i - 1] as V3, all[i] as V3];
      at.push((at[i - 1] ?? 0) + Math.hypot(q[0] - p[0], q[2] - p[2]));
    }
    const length = at[at.length - 1] ?? 0;
    const count = Math.max(3, Math.ceil(length / STEP) + 1);
    const offset = this.points.length / 4;
    const lo: [number, number, number] = [Infinity, Infinity, Infinity];
    const hi: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    let k = 1;
    for (let i = 0; i < count; i++) {
      const d = (length * i) / (count - 1);
      while (k < all.length - 1 && (at[k] ?? 0) < d) k++;
      const [p, q] = [all[k - 1] as V3, all[k] as V3];
      const f = Math.min(
        1,
        (d - (at[k - 1] ?? 0)) / Math.max((at[k] ?? 0) - (at[k - 1] ?? 0), 1e-6),
      );
      const v: [number, number, number] = [
        p[0] + (q[0] - p[0]) * f,
        p[1] + (q[1] - p[1]) * f,
        p[2] + (q[2] - p[2]) * f,
      ];
      if (height) v[1] += height(v);
      for (let c = 0; c < 3; c++) {
        lo[c] = Math.min(lo[c] ?? 0, v[c] ?? 0);
        hi[c] = Math.max(hi[c] ?? 0, v[c] ?? 0);
      }
      this.points.push(...v, stop[i] ?? 0);
    }
    return { a: lo, b: hi, side: offset, shift: -count, door: length, bow: ends };
  }

  data(): Float32Array<ArrayBuffer> {
    return new Float32Array(this.points);
  }
}

export interface RouteTexture {
  uniform: THREE.IUniform<THREE.DataTexture>;
  load(points: Float32Array): void;
  dispose(): void;
}

export function routeTexture(): RouteTexture {
  const make = (points: Float32Array): THREE.DataTexture => {
    const rows = Math.max(1, Math.ceil(points.length / 4 / ROUTE_WIDTH));
    const data = new Float32Array(rows * ROUTE_WIDTH * 4);
    data.set(points);
    const tex = new THREE.DataTexture(data, ROUTE_WIDTH, rows, THREE.RGBAFormat, THREE.FloatType);
    tex.needsUpdate = true;
    return tex;
  };
  const uniform = { value: make(new Float32Array(0)) };
  return {
    uniform,
    load(points) {
      uniform.value.dispose();
      uniform.value = make(points);
    },
    dispose: () => uniform.value.dispose(),
  };
}
