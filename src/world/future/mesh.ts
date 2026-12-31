import type { Skin } from './skin';

export type V3 = readonly [number, number, number];

export interface FutureMesh {
  position: Float32Array; // 묶음 원점 기준 m. y는 해발
  normal: Int8Array; // 정규화, 3개씩
  color: Uint8Array; // sRGB, 정규화, 3개씩
  face: Float32Array; // 면을 따라 잰 가로, 해발 높이. 수평면은 로컬 x, z
  skin: Uint8Array; // 종류, 시드, 색, param
  index: Uint32Array | Uint16Array;
  min: [number, number, number];
  max: [number, number, number];
}

export const futureBuffers = (m: FutureMesh): ArrayBuffer[] =>
  [m.position, m.normal, m.color, m.face, m.skin, m.index].map((a) => a.buffer as ArrayBuffer);

class Column<T extends Float32Array | Int8Array | Uint8Array | Uint32Array> {
  len = 0;
  constructor(private data: T) {}
  push(...v: number[]): void {
    if (this.len + v.length > this.data.length) {
      const next = new (this.data.constructor as new (n: number) => T)(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
    for (const x of v) this.data[this.len++] = x;
  }
  done(): T {
    return this.data.slice(0, this.len) as T;
  }
}

export class FutureWriter {
  private readonly pos = new Column(new Float32Array(3 << 14));
  private readonly nrm = new Column(new Int8Array(3 << 14));
  private readonly col = new Column(new Uint8Array(3 << 14));
  private readonly fac = new Column(new Float32Array(2 << 14));
  private readonly skn = new Column(new Uint8Array(4 << 14));
  private readonly idx = new Column(new Uint32Array(6 << 14));
  private readonly min: [number, number, number] = [Infinity, Infinity, Infinity];
  private readonly max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  private count = 0;

  constructor(
    private readonly ox: number,
    private readonly oz: number,
  ) {}

  get triangles(): number {
    return this.idx.len / 3;
  }

  vertex(p: V3, n: V3, u: number, v: number, s: Skin): number {
    const q: V3 = [p[0] - this.ox, p[1], p[2] - this.oz];
    this.pos.push(...q);
    this.nrm.push(Math.round(n[0] * 127), Math.round(n[1] * 127), Math.round(n[2] * 127));
    this.col.push((s.hex >> 16) & 255, (s.hex >> 8) & 255, s.hex & 255);
    this.fac.push(u, v);
    this.skn.push(s.type, s.seed & 255, s.hue, Math.round(Math.min(1, Math.max(0, s.param)) * 255));
    for (let k = 0; k < 3; k++) {
      this.min[k] = Math.min(this.min[k] as number, q[k] as number);
      this.max[k] = Math.max(this.max[k] as number, q[k] as number);
    }
    return this.count++;
  }

  tri(a: number, b: number, c: number): void {
    this.idx.push(a, b, c);
  }

  // 바깥에서 볼 때 아래 왼쪽부터 반시계
  quad(a: V3, b: V3, c: V3, d: V3, s: Skin, u0 = 0, u1?: number): void {
    const n = normalOf(a, b, c, d);
    if (!n) return;
    const flat = Math.abs(n[1]) > 0.75;
    const end = u1 ?? u0 + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const at = (p: V3, u: number): number =>
      flat ? this.vertex(p, n, p[0], p[2], s) : this.vertex(p, n, u, p[1], s);
    const i = at(a, u0);
    at(b, end);
    at(c, end);
    at(d, u0);
    this.tri(i, i + 1, i + 2);
    this.tri(i, i + 2, i + 3);
  }

  // 볼록 다각형. 위에서 볼 때 반시계로 받는다
  cap(ring: readonly V3[], s: Skin, down = false): void {
    const n: V3 = [0, down ? -1 : 1, 0];
    const ids = ring.map((p) => this.vertex(p, n, p[0], p[2], s));
    for (let i = 1; i + 1 < ids.length; i++) {
      const [a, b, c] = [ids[0] as number, ids[i] as number, ids[i + 1] as number];
      if (down) this.tri(a, c, b);
      else this.tri(a, b, c);
    }
  }

  // 두 점을 잇는 네모 막대
  beam(a: V3, b: V3, size: number, s: Skin, depth = size): void {
    const t = unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
    if (!t) return;
    const up: V3 = Math.abs(t[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const x = unit(cross(up, t)) as V3;
    const y = cross(t, x);
    const at = (p: V3, i: number): V3 => {
      const u = ([-1, 1, 1, -1][i] as number) * size * 0.5;
      const v = ([-1, -1, 1, 1][i] as number) * depth * 0.5;
      return [p[0] + x[0] * u + y[0] * v, p[1] + x[1] * u + y[1] * v, p[2] + x[2] * u + y[2] * v];
    };
    const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      this.quad(at(a, i), at(a, j), at(b, j), at(b, i), s, 0, len);
    }
    this.quad(at(a, 0), at(a, 3), at(a, 2), at(a, 1), s);
    this.quad(at(b, 0), at(b, 1), at(b, 2), at(b, 3), s);
  }

  // 멀리서 쓰는 발광선. 세모 기둥이라 어느 쪽에서도 보이고 삼각형은 막대의 절반이다
  wire(a: V3, b: V3, size: number, s: Skin): void {
    const t = unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
    if (!t) return;
    const x = unit(cross(Math.abs(t[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], t)) as V3;
    const y = cross(t, x);
    const at = (p: V3, i: number): V3 => {
      const q = (i / 3) * Math.PI * 2;
      const [u, v] = [Math.cos(q) * size * 0.6, Math.sin(q) * size * 0.6];
      return [p[0] + x[0] * u + y[0] * v, p[1] + x[1] * u + y[1] * v, p[2] + x[2] * u + y[2] * v];
    };
    for (let i = 0; i < 3; i++) this.quad(at(a, i), at(a, i + 1), at(b, i + 1), at(b, i), s);
  }

  finish(): FutureMesh | null {
    if (this.count === 0) return null;
    const index = this.idx.done();
    return {
      position: this.pos.done(),
      normal: this.nrm.done(),
      color: this.col.done(),
      face: this.fac.done(),
      skin: this.skn.done(),
      index: this.count < 65536 ? Uint16Array.from(index) : index,
      min: this.min,
      max: this.max,
    };
  }
}

export const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

export function unit(a: V3): V3 | null {
  const len = Math.hypot(...a);
  return len < 1e-6 ? null : [a[0] / len, a[1] / len, a[2] / len];
}

function normalOf(a: V3, b: V3, c: V3, d: V3): V3 | null {
  return unit(
    cross([c[0] - a[0], c[1] - a[1], c[2] - a[2]], [d[0] - b[0], d[1] - b[1], d[2] - b[2]]),
  );
}
