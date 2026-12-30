import { NEON, type NeonName } from '../../core/palette';
import { createRng, type Rng } from '../../core/random';

export type V3 = readonly [number, number, number];

// 점마다의 움직임(material.ts의 정점 셰이더)
export const Move = {
  none: 0,
  swim: 1, // 몸을 따라 위아래로 물결친다. a = 머리(0)에서 꼬리(1)
  flap: 2, // 날갯짓. a = 어깨에서 잰 거리(m), b = 위상
  bloom: 3, // 꽃잎이 열리고 닫힌다. a = 꽃잎 뿌리에서 끝(0..1), b = 꽃잎의 방향(라디안)
  pound: 4, // 절구질. a = 오르내리는 폭(m)
  drift: 5, // 옆으로 흐르는 물결. a = 폭(m), b = 위상
} as const;

export interface CloudData {
  count: number;
  position: Float32Array;
  normal: Float32Array; // 0이면 어느 쪽에서나 같은 밝기로 보이는 선
  color: Uint8Array;
  move: Float32Array; // 종류, a, b, 밝기
  solids: Float32Array; // 타원체 가운데 셋, 반지름 셋. 뒤에 있는 점을 가린다
}

interface Style {
  color: NeonName;
  gain?: number;
  move?: readonly [number, number, number];
  keep?: (p: V3) => boolean; // 무늬: false면 점을 뺀다
}

const ORIGIN: V3 = [0, 0, 0];
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

export class Cloud {
  readonly rng: Rng;
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly col: number[] = [];
  private readonly mov: number[] = [];
  private readonly solid: number[] = [];
  // point는 점의 지름(m). 점이 촘촘히 겹치는 만큼 어둡게 해 어디나 밝기가 고르다
  constructor(
    seed: number,
    private readonly point: number,
  ) {
    this.rng = createRng(seed);
  }

  get count(): number {
    return this.pos.length / 3;
  }

  add(p: V3, n: V3, s: Style): void {
    if (s.keep && !s.keep(p)) return;
    const hex = NEON[s.color].hex;
    this.pos.push(...p);
    this.nor.push(...n);
    this.col.push((hex >> 16) & 255, (hex >> 8) & 255, hex & 255);
    this.mov.push(...(s.move ?? [Move.none, 0, 0]), s.gain ?? 1);
  }

  private even(s: Style, spacing: number): Style {
    const k = Math.min(1, spacing / this.point);
    return { ...s, gain: (s.gain ?? 1) * k };
  }

  ball(c: V3, r: V3, n: number, style: Style): void {
    const mean = (r[0] * r[1] + r[1] * r[2] + r[0] * r[2]) / 3;
    const s = this.even(style, (4 * Math.PI * mean) / n / this.point);
    if (!style.move) this.solid.push(...c, ...r);
    for (let i = 0; i < n; i++) {
      const y = 1 - (2 * (i + 0.5)) / n;
      const k = Math.sqrt(1 - y * y);
      const a = i * GOLDEN;
      const u: V3 = [Math.cos(a) * k, y, Math.sin(a) * k];
      this.add(
        [c[0] + u[0] * r[0], c[1] + u[1] * r[1], c[2] + u[2] * r[2]],
        unit([u[0] / r[0], u[1] / r[1], u[2] / r[2]]),
        s,
      );
    }
  }

  // 길을 따라 굵기가 바뀌는 관
  tube(path: readonly V3[], radius: (t: number) => number, n: number, s: Style): void {
    const turns = Math.max(4, Math.round(Math.sqrt(n / 4)));
    const rings = Math.max(2, Math.round(n / turns));
    for (let i = 0; i < rings; i++) {
      const t = (i + 0.5) / rings;
      const c = curveAt(path, t);
      const f = unit(
        sub(curveAt(path, Math.min(1, t + 0.02)), curveAt(path, Math.max(0, t - 0.02))),
      );
      const side = unit(Math.abs(f[1]) > 0.9 ? cross(f, [1, 0, 0]) : cross(f, [0, 1, 0]));
      const up = cross(side, f);
      const r = radius(t);
      for (let k = 0; k < turns; k++) {
        const a = ((k + (i % 2) / 2) / turns) * Math.PI * 2;
        const d: V3 = [0, 1, 2].map(
          (j) => (side[j] ?? 0) * Math.cos(a) + (up[j] ?? 0) * Math.sin(a),
        ) as unknown as V3;
        this.add([c[0] + d[0] * r, c[1] + d[1] * r, c[2] + d[2] * r], d, s);
      }
    }
  }

  line(path: readonly V3[], n: number, style: Style): void {
    let length = 0;
    for (let i = 1; i < path.length; i++)
      length += Math.hypot(...sub(path[i] ?? ORIGIN, path[i - 1] ?? ORIGIN));
    const s = this.even(style, length / n);
    for (let i = 0; i < n; i++) this.add(curveAt(path, i / Math.max(1, n - 1)), [0, 0, 0], s);
  }

  ring(c: V3, r: number, n: number, style: Style, tilt: 'flat' | 'front' = 'front'): void {
    const s = this.even(style, (Math.PI * 2 * r) / n);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const [u, v] = [Math.cos(a) * r, Math.sin(a) * r];
      this.add(
        tilt === 'front' ? [c[0] + u, c[1] + v, c[2]] : [c[0] + u, c[1], c[2] + v],
        [0, 0, 0],
        s,
      );
    }
  }

  // u, v가 0..1인 얇은 면
  sheet(
    at: (u: number, v: number) => V3,
    nu: number,
    nv: number,
    s: (u: number, v: number) => Style,
  ): void {
    for (let i = 0; i < nu; i++) {
      for (let j = 0; j < nv; j++) {
        const u = (i + 0.5) / nu;
        const v = (j + 0.5) / nv;
        const p = at(u, v);
        const n = cross(sub(at(u + 0.01, v), p), sub(at(u, v + 0.01), p));
        this.add(p, unit(n), s(u, v));
      }
    }
  }

  done(): CloudData {
    return {
      count: this.count,
      position: new Float32Array(this.pos),
      normal: new Float32Array(this.nor),
      color: new Uint8Array(this.col),
      move: new Float32Array(this.mov),
      solids: new Float32Array(this.solid),
    };
  }
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
function unit(a: V3): V3 {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

// 점들을 지나는 부드러운 곡선(Catmull-Rom)
export function curveAt(path: readonly V3[], t: number): V3 {
  const last = path.length - 1;
  const f = Math.min(1, Math.max(0, t)) * last;
  const i = Math.min(last - 1, Math.floor(f));
  const k = f - i;
  const g = (j: number): V3 => path[Math.min(last, Math.max(0, j))] ?? [0, 0, 0];
  const [a, b, c, d] = [g(i - 1), g(i), g(i + 1), g(i + 2)];
  const mix = (j: 0 | 1 | 2): number =>
    0.5 *
    (2 * b[j] +
      (c[j] - a[j]) * k +
      (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * k * k +
      (3 * b[j] - a[j] - 3 * c[j] + d[j]) * k * k * k);
  return [mix(0), mix(1), mix(2)];
}
