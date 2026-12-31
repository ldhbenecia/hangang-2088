import { DataUtils } from 'three/src/extras/DataUtils.js';
import { FACADE, type FacadeType } from '../../buildings/facadeTypes';
import { scaleHex } from '../../core/color';
import { PROPS } from '../../materials/props';
import type { SignWall, TileBuildingsMesh } from './types';

export type V3 = readonly [number, number, number];

export interface Style {
  type: FacadeType;
  hex: number; // sRGB
  cellW: number;
  cellH: number;
  winW: number;
  winH: number;
  windowY: number;
  seed: number; // 0..1
  lit: number;
  param: number;
  shop: boolean;
  layer: number; // src/materials/layers.ts의 WALL 번호
}

export const NO_LAYER = 255;

const BASE: Style = {
  type: FACADE.plain,
  hex: 0,
  cellW: 3,
  cellH: 3,
  winW: 0,
  winH: 0,
  windowY: 0,
  seed: 0,
  lit: 1,
  param: 0,
  shop: false,
  layer: NO_LAYER,
};

export const makeStyle = (type: FacadeType, hex: number, o: Partial<Style> = {}): Style => ({
  ...BASE,
  type,
  hex,
  ...o,
});
export const plain = (hex: number, windowY = 0, rough = 0.85): Style =>
  makeStyle(FACADE.plain, hex, { param: rough, windowY });
export const glow = (hex: number, hdr: number): Style =>
  makeStyle(FACADE.emissive, hex, { param: hdr });
// 바닥 조명이 y0에서 위로 reach만큼 옅어지며 비춘다. 낮에는 제 색 그대로다
export const wash = (hex: number, y0: number, gain: number, reach: number): Style =>
  makeStyle(FACADE.emissive, hex, { param: -gain, windowY: y0, cellH: reach });

const half = (v: number): number => DataUtils.toHalfFloat(Math.max(-65504, Math.min(65504, v)));

type Buf = Float32Array | Uint32Array | Uint16Array | Uint8Array | Int8Array;

function grown<T extends Buf>(a: T, need: number): T {
  if (need <= a.length) return a;
  let cap = a.length * 2;
  while (cap < need) cap *= 2;
  const next = new (a.constructor as new (n: number) => T)(cap);
  next.set(a);
  return next;
}

export class MeshWriter {
  private pos = new Float32Array(3 * 4096);
  private nrm = new Int8Array(3 * 4096);
  private col = new Uint8Array(3 * 4096);
  private face = new Float32Array(2 * 4096);
  private win = new Uint16Array(4 * 4096);
  private info = new Uint16Array(4 * 4096);
  private wall = new Uint8Array(4 * 4096);
  groundY = 0; // 지금 쓰는 건물의 땅 높이
  readonly signWalls: SignWall[] = [];
  private readonly props: number[] = [];
  street = false; // 지금 쓰는 면이 길 쪽인가
  private idx = new Uint32Array(6 * 4096);
  private verts = 0;
  private tris = 0;
  private last: Style | null = null;
  private readonly bits = new Uint16Array(8);
  private hex = 0; // last의 색에 dim을 곱한 것

  constructor(private readonly dim = 1) {}

  get indexCount(): number {
    return this.tris * 3;
  }

  vertex(
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    u: number,
    v: number,
    s: Style,
  ): number {
    const i = this.verts++;
    if (i * 3 + 3 > this.pos.length) this.grow(i + 1);
    if (s !== this.last) this.load(s);
    this.pos[i * 3] = x;
    this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = z;
    this.nrm[i * 3] = Math.round(nx * 127);
    this.nrm[i * 3 + 1] = Math.round(ny * 127);
    this.nrm[i * 3 + 2] = Math.round(nz * 127);
    this.col[i * 3] = (this.hex >> 16) & 255;
    this.col[i * 3 + 1] = (this.hex >> 8) & 255;
    this.col[i * 3 + 2] = this.hex & 255;
    this.face[i * 2] = u;
    this.face[i * 2 + 1] = v;
    for (let k = 0; k < 4; k++) {
      this.win[i * 4 + k] = this.bits[k] as number;
      this.info[i * 4 + k] = this.bits[k + 4] as number;
    }
    this.wall[i * 4] = Math.min(255, Math.max(0, Math.round((y - this.groundY) * 4)));
    this.wall[i * 4 + 1] = this.street ? 1 : 0;
    this.wall[i * 4 + 2] = s.layer;
    return i;
  }

  private grow(verts: number): void {
    this.pos = grown(this.pos, verts * 3);
    this.nrm = grown(this.nrm, verts * 3);
    this.col = grown(this.col, verts * 3);
    this.face = grown(this.face, verts * 2);
    this.win = grown(this.win, verts * 4);
    this.info = grown(this.info, verts * 4);
    this.wall = grown(this.wall, verts * 4);
  }

  // 스타일은 만든 뒤 고치지 않는다는 약속이 있어 객체가 같으면 다시 바꾸지 않는다
  private load(s: Style): void {
    this.last = s;
    this.hex = s.type === FACADE.emissive ? s.hex : scaleHex(s.hex, this.dim);
    [
      s.cellW,
      s.cellH,
      s.winW,
      s.winH,
      s.type * 2 + (s.shop ? 1 : 0),
      s.seed,
      s.lit,
      s.param,
    ].forEach((v, i) => {
      this.bits[i] = half(v);
    });
  }

  // 벽 설비 하나. (x, y, z)는 벽에 닿는 면의 가운데, (nx, nz)는 벽 바깥
  prop(
    kind: keyof typeof PROPS,
    x: number,
    y: number,
    z: number,
    nx: number,
    nz: number,
    size: number,
    shade: number,
  ): void {
    this.props.push(PROPS[kind], x, y, z, nx, nz, size, shade);
  }

  tri(a: number, b: number, c: number): void {
    const k = this.tris++ * 3;
    this.idx = grown(this.idx, k + 3);
    this.idx[k] = a;
    this.idx[k + 1] = b;
    this.idx[k + 2] = c;
  }

  // 바깥에서 볼 때 아래 왼쪽부터 반시계. 면 좌표는 (u, y - windowY)
  quad(a: V3, b: V3, c: V3, d: V3, s: Style, u?: readonly number[]): void {
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const;
    const e2 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]] as const;
    const nx = e1[1] * e2[2] - e1[2] * e2[1];
    const ny = e1[2] * e2[0] - e1[0] * e2[2];
    const nz = e1[0] * e2[1] - e1[1] * e2[0];
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-7) return;
    // u가 없는 면(지붕, 상자의 위아래)은 질감이 늘어지지 않게 면을 따라 펼친다
    const l1 = Math.hypot(...e1);
    const flat = (p: V3): readonly [number, number] => {
      const q = [p[0] - a[0], p[1] - a[1], p[2] - a[2]] as const;
      const along = (q[0] * e1[0] + q[1] * e1[1] + q[2] * e1[2]) / l1;
      return [along, Math.sqrt(Math.max(0, q[0] ** 2 + q[1] ** 2 + q[2] ** 2 - along ** 2))];
    };
    const put = (p: V3, i: number): number => {
      const [fu, fv] = u ? [u[i] as number, p[1] - s.windowY] : flat(p);
      return this.vertex(p[0], p[1], p[2], nx / len, ny / len, nz / len, fu, fv, s);
    };
    const i0 = put(a, 0);
    const i1 = put(b, 1);
    const i2 = put(c, 2);
    const i3 = put(d, 3);
    this.tri(i0, i1, i2);
    this.tri(i0, i2, i3);
  }

  // 회전한 상자. (x, z)는 가운데, y는 바닥
  box(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    rotY: number,
    s: Style,
    bottom = false,
  ): void {
    const c = Math.cos(rotY);
    const n = Math.sin(rotY);
    const at = (u: number, v: number, t: number): V3 => [
      x + c * u * w * 0.5 + n * v * d * 0.5,
      y + t * h,
      z - n * u * w * 0.5 + c * v * d * 0.5,
    ];
    const side = (u0: number, v0: number, u1: number, v1: number, len: number): void =>
      this.quad(at(u0, v0, 0), at(u1, v1, 0), at(u1, v1, 1), at(u0, v0, 1), s, [0, len, len, 0]);
    side(-1, 1, 1, 1, w);
    side(1, 1, 1, -1, d);
    side(1, -1, -1, -1, w);
    side(-1, -1, -1, 1, d);
    this.quad(at(-1, 1, 1), at(1, 1, 1), at(1, -1, 1), at(-1, -1, 1), s);
    if (bottom) this.quad(at(-1, -1, 0), at(1, -1, 0), at(1, 1, 0), at(-1, 1, 0), s);
  }

  // 세운 원통과 뚜껑
  drum(x: number, y: number, z: number, r: number, h: number, s: Style, segs = 8): void {
    const top = this.vertex(x, y + h, z, 0, 1, 0, 0, y + h - s.windowY, s);
    let prev = -1;
    for (let i = 0; i <= segs; i++) {
      const a = (-i / segs) * Math.PI * 2;
      const [cx, cz] = [Math.cos(a), Math.sin(a)];
      const u = (i / segs) * Math.PI * 2 * r;
      const p = this.vertex(x + cx * r, y, z + cz * r, cx, 0, cz, u, y - s.windowY, s);
      this.vertex(x + cx * r, y + h, z + cz * r, cx, 0, cz, u, y + h - s.windowY, s);
      this.vertex(x + cx * r, y + h, z + cz * r, 0, 1, 0, u, y + h - s.windowY, s);
      if (prev >= 0) {
        this.tri(prev, p, p + 1);
        this.tri(prev, p + 1, prev + 1);
        this.tri(top, prev + 2, p + 2);
      }
      prev = p;
    }
  }

  finish(ids: number[], starts: number[]): TileBuildingsMesh | null {
    if (this.tris === 0) return null;
    const min: [number, number, number] = [Infinity, Infinity, Infinity];
    const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < this.verts * 3; i++) {
      const k = i % 3;
      const v = this.pos[i] as number;
      if (v < (min[k] as number)) min[k] = v;
      if (v > (max[k] as number)) max[k] = v;
    }
    const idx = this.idx.subarray(0, this.tris * 3);
    return {
      position: this.pos.slice(0, this.verts * 3),
      normal: this.nrm.slice(0, this.verts * 3),
      color: this.col.slice(0, this.verts * 3),
      aFace: this.face.slice(0, this.verts * 2),
      aWin: this.win.slice(0, this.verts * 4),
      aInfo: this.info.slice(0, this.verts * 4),
      aWall: this.wall.slice(0, this.verts * 4),
      index: this.verts < 65536 ? new Uint16Array(idx) : idx.slice(),
      bounds: { min, max },
      signWalls: this.signWalls,
      props: Float32Array.from(this.props),
      ids: Float64Array.from(ids),
      starts: Uint32Array.from(starts),
    };
  }
}
