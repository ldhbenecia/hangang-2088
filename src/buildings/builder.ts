// 정점 속성은 facadeGlsl.ts와 맞춰야 함. aFace(m)는 600 m까지 가서 float32, aWin과 aInfo는 half float
import * as THREE from 'three';
import { FACADE, type FacadeType } from './params';

export interface Style {
  type: FacadeType;
  color: THREE.Color;
  cellW: number;
  cellH: number;
  winW: number;
  winH: number;
  windowY: number;
  seed: number;
  lit: number;
  param: number;
  storefront: boolean;
}

export type V3 = readonly [number, number, number];

type Buf = Float32Array | Uint32Array | Uint16Array | Uint8Array | Int8Array;

class Growable<T extends Buf> {
  len = 0;
  constructor(public arr: T) {}
  // n칸을 늘리고 첫 칸의 자리를 돌려준다
  take(n: number): number {
    const at = this.len;
    this.len += n;
    if (this.len > this.arr.length) {
      let cap = this.arr.length * 2;
      while (cap < this.len) cap *= 2;
      const next = new (this.arr.constructor as new (n: number) => T)(cap);
      next.set(this.arr.subarray(0, at));
      this.arr = next;
    }
    return at;
  }
}

// 이어지는 정점은 거의 같은 스타일이라 바로 앞의 변환 결과를 다시 쓴다. 스타일 객체는 고쳐 쓰이므로 값으로 비교한다.
// 실수를 인자로 넘기면 호출마다 힙에 상자가 생겨서 객체째 받아 비교한다
class StyleBits {
  readonly rgb = new Uint8Array(3); // sRGB 바이트: 선형 바이트는 어두운 파사드에 띠가 생김
  readonly win = new Uint16Array(4);
  readonly info = new Uint16Array(4);
  private readonly from = new Float64Array(11).fill(NaN);

  load(s: Style): void {
    const { from, rgb, win, info } = this;
    const c = s.color;
    if (c.r !== from[0] || c.g !== from[1] || c.b !== from[2]) {
      from[0] = c.r;
      from[1] = c.g;
      from[2] = c.b;
      for (let i = 0; i < 3; i++)
        rgb[i] = Math.round(linearToSrgb(Math.fround(from[i] as number)) * 255);
    }
    if (s.cellW !== from[3] || s.cellH !== from[4] || s.winW !== from[5] || s.winH !== from[6]) {
      from[3] = s.cellW;
      from[4] = s.cellH;
      from[5] = s.winW;
      from[6] = s.winH;
      for (let i = 0; i < 4; i++) win[i] = half(from[3 + i] as number);
    }
    const kind = s.type * 2 + (s.storefront ? 1 : 0);
    if (kind !== from[7] || s.seed !== from[8] || s.lit !== from[9] || s.param !== from[10]) {
      from[7] = kind;
      from[8] = s.seed;
      from[9] = s.lit;
      from[10] = s.param;
      info[0] = half(kind);
      info[1] = half(Math.round(s.seed * 1024) / 1024); // half float이 2 미만에서 정확한 격자
      info[2] = half(s.lit);
      info[3] = half(s.param);
    }
  }
}

const half = (v: number): number => THREE.DataUtils.toHalfFloat(Math.fround(v));

export class GeoBuilder {
  // 정점마다 GPU 형식으로 바로 쓴다: 다 모은 뒤 한꺼번에 바꾸면 build()가 한 프레임을 오래 잡는다
  private pos = new Growable(new Float32Array(3 * 1024));
  private nrm = new Growable(new Int8Array(3 * 1024));
  private col = new Growable(new Uint8Array(3 * 1024));
  private face = new Growable(new Float32Array(2 * 1024));
  private win = new Growable(new Uint16Array(4 * 1024));
  private info = new Growable(new Uint16Array(4 * 1024));
  private idx = new Growable(new Uint32Array(1536));
  private readonly bits = new StyleBits();
  private count = 0;
  constructor(
    readonly ox: number,
    readonly oz: number,
  ) {}

  get vertexCount(): number {
    return this.count;
  }

  get indexCount(): number {
    return this.idx.len;
  }

  vertex(p: V3, n: V3, u: number, s: Style): number {
    return this.put(p[0], p[1], p[2], n[0], n[1], n[2], u, s);
  }

  protected put(
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    u: number,
    s: Style,
  ): number {
    let k = this.pos.take(3);
    this.pos.arr[k] = x - this.ox;
    this.pos.arr[k + 1] = y;
    this.pos.arr[k + 2] = z - this.oz;
    k = this.nrm.take(3);
    this.nrm.arr[k] = Math.round(Math.fround(nx) * 127);
    this.nrm.arr[k + 1] = Math.round(Math.fround(ny) * 127);
    this.nrm.arr[k + 2] = Math.round(Math.fround(nz) * 127);
    k = this.face.take(2);
    this.face.arr[k] = u;
    this.face.arr[k + 1] = y - s.windowY;
    this.bits.load(s);
    const { rgb, win, info } = this.bits;
    k = this.col.take(3);
    for (let i = 0; i < 3; i++) this.col.arr[k + i] = rgb[i] as number;
    k = this.win.take(4);
    this.info.take(4);
    for (let i = 0; i < 4; i++) {
      this.win.arr[k + i] = win[i] as number;
      this.info.arr[k + i] = info[i] as number;
    }
    return this.count++;
  }

  tri(a: number, b: number, c: number): void {
    const k = this.idx.take(3);
    this.idx.arr[k] = a;
    this.idx.arr[k + 1] = b;
    this.idx.arr[k + 2] = c;
  }

  quad(
    a: V3,
    b: V3,
    c: V3,
    d: V3,
    n: V3,
    u: readonly [number, number, number, number],
    s: Style,
  ): void {
    const i0 = this.put(a[0], a[1], a[2], n[0], n[1], n[2], u[0], s);
    const i1 = this.put(b[0], b[1], b[2], n[0], n[1], n[2], u[1], s);
    const i2 = this.put(c[0], c[1], c[2], n[0], n[1], n[2], u[2], s);
    const i3 = this.put(d[0], d[1], d[2], n[0], n[1], n[2], u[3], s);
    this.tri(i0, i1, i2);
    this.tri(i0, i2, i3);
  }

  // 바깥 법선이 (-tz, tx)라 외곽선의 shoelace 면적은 음수여야 함
  wall(
    ax: number,
    az: number,
    bx: number,
    bz: number,
    y0: number,
    y1: number,
    u0: number,
    s: Style,
    na?: V3,
    nb?: V3,
  ): void {
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 1e-4 || y1 - y0 < 1e-4) return;
    const tx = (bx - ax) / len;
    const tz = (bz - az) / len;
    const ax1 = na ? na[0] : -tz;
    const ay1 = na ? na[1] : 0;
    const az1 = na ? na[2] : tx;
    const bx1 = nb ? nb[0] : -tz;
    const by1 = nb ? nb[1] : 0;
    const bz1 = nb ? nb[2] : tx;
    const i0 = this.put(ax, y0, az, ax1, ay1, az1, u0, s);
    const i1 = this.put(bx, y0, bz, bx1, by1, bz1, u0 + len, s);
    const i2 = this.put(bx, y1, bz, bx1, by1, bz1, u0 + len, s);
    const i3 = this.put(ax, y1, az, ax1, ay1, az1, u0, s);
    this.tri(i0, i1, i2);
    this.tri(i0, i2, i3);
  }

  cap(pts: readonly { x: number; z: number }[], y: number, s: Style, down = false): void {
    if (pts.length < 3) return;
    const n: V3 = down ? [0, -1, 0] : [0, 1, 0];
    const base = this.count;
    for (const p of pts) this.vertex([p.x, y, p.z], n, p.x, s);
    for (let i = 1; i < pts.length - 1; i++) {
      if (down) this.tri(base, base + i + 1, base + i);
      else this.tri(base, base + i, base + i + 1);
    }
  }

  // 옥상 바닥: aFace에 건물 로컬 xz를 싣는다
  roof(
    pts: readonly { x: number; z: number }[],
    y: number,
    s: Style,
    cx: number,
    cz: number,
    rotY: number,
  ): void {
    const base = this.count;
    const c = Math.cos(rotY);
    const n = Math.sin(rotY);
    for (const p of pts) {
      const dx = p.x - cx;
      const dz = p.z - cz;
      this.vertex([p.x, y, p.z], [0, 1, 0], c * dx - n * dz, {
        ...s,
        windowY: y - n * dx - c * dz,
      });
    }
    for (let i = 1; i < pts.length - 1; i++) this.tri(base, base + i, base + i + 1);
  }

  // 위를 보는 볼록 바닥 조각. 꼭짓점마다 높이가 달라도 된다
  fan(pts: readonly { x: number; y: number; z: number }[], s: Style): void {
    const base = this.count;
    for (const p of pts) this.vertex([p.x, p.y, p.z], [0, 1, 0], p.x, s);
    for (let i = 1; i < pts.length - 1; i++) this.tri(base, base + i, base + i + 1);
  }

  geometry(g: THREE.BufferGeometry, m: THREE.Matrix4, s: Style): void {
    const P = g.getAttribute('position');
    const N = g.getAttribute('normal');
    const uv = g === UNIT_BOX || g === BOX_NO_BOTTOM ? undefined : g.getAttribute('uv');
    const round = Math.PI * 2 * ts.setFromMatrixScale(m).x; // 원통은 둘레 길이로 편다
    nm.getNormalMatrix(m);
    const base = this.count;
    const verts = P.count;
    const from = floats(P);
    const dirs = floats(N);
    const uvs = uv ? floats(uv) : null;
    const e = m.elements;
    const f = nm.elements;
    this.bits.load(s); // 한 번에 놓는 형상은 스타일이 하나다
    const { rgb, win, info } = this.bits;
    const glow = s.type === FACADE.emissive;
    const p0 = this.pos.take(verts * 3);
    this.nrm.take(verts * 3);
    this.col.take(verts * 3);
    const f0 = this.face.take(verts * 2);
    const w0 = this.win.take(verts * 4);
    this.info.take(verts * 4);
    const pos = this.pos.arr;
    const nrm = this.nrm.arr;
    const col = this.col.arr;
    const face = this.face.arr;
    const wins = this.win.arr;
    const infos = this.info.arr;
    // Vector3.applyMatrix4, applyMatrix3, normalize와 같은 순서로 셈한다. 메서드로 부르면 정점마다 실수가 힙에 놓인다
    for (let i = 0; i < verts; i++) {
      const k = i * 3;
      const lx = from[k] as number;
      const ly = from[k + 1] as number;
      const lz = from[k + 2] as number;
      const x = e[0] * lx + e[4] * ly + e[8] * lz + e[12];
      const y = e[1] * lx + e[5] * ly + e[9] * lz + e[13];
      const z = e[2] * lx + e[6] * ly + e[10] * lz + e[14];
      const nx = dirs[k] as number;
      const ny = dirs[k + 1] as number;
      const nz = dirs[k + 2] as number;
      const gx = f[0] * nx + f[3] * ny + f[6] * nz;
      const gy = f[1] * nx + f[4] * ny + f[7] * nz;
      const gz = f[2] * nx + f[5] * ny + f[8] * nz;
      const inv = 1 / (Math.sqrt(gx * gx + gy * gy + gz * gz) || 1);
      const ux = gx * inv;
      const uy = gy * inv;
      const uz = gz * inv;
      const o = p0 + k;
      pos[o] = x - this.ox;
      pos[o + 1] = y;
      pos[o + 2] = z - this.oz;
      nrm[o] = Math.round(Math.fround(ux) * 127);
      nrm[o + 1] = Math.round(Math.fround(uy) * 127);
      nrm[o + 2] = Math.round(Math.fround(uz) * 127);
      for (let j = 0; j < 3; j++) col[o + j] = rgb[j] as number;
      face[f0 + i * 2] = glow
        ? y // 발광 상자의 마디는 높이를 따라 난다
        : uvs
          ? (uvs[i * 2] as number) * round
          : ux * z - uz * x; // 옆면을 따라 재지 않으면 외벽 질감이 가로 줄무늬가 된다
      face[f0 + i * 2 + 1] = y - s.windowY;
      for (let j = 0; j < 4; j++) {
        wins[w0 + i * 4 + j] = win[j] as number;
        infos[w0 + i * 4 + j] = info[j] as number;
      }
    }
    this.count += verts;
    const I = g.getIndex()?.array;
    const n = I ? I.length : verts;
    const t = this.idx.take(n);
    for (let i = 0; i < n; i++) this.idx.arr[t + i] = base + (I ? (I[i] as number) : i);
  }

  beam(p: V3, q: V3, sx: number, sy: number, side: V3, s: Style): void {
    ta.set(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
    const len = ta.length();
    if (len < 1e-4) return;
    ta.divideScalar(len);
    tb.set(side[0], side[1], side[2]);
    tb.addScaledVector(ta, -tb.dot(ta));
    if (tb.lengthSq() < 1e-8) tb.set(1, 0, 0).addScaledVector(ta, -ta.x);
    if (tb.lengthSq() < 1e-8) tb.set(0, 0, 1).addScaledVector(ta, -ta.z);
    tb.normalize();
    tc.crossVectors(tb, ta).normalize();
    tm.makeBasis(tb, ta, tc);
    tm.scale(ts.set(sx, len, sy));
    tm.setPosition((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2);
    this.geometry(UNIT_BOX, tm, s);
  }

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
    tq.setFromAxisAngle(UP, rotY);
    tm.compose(tv.set(x, y + h / 2, z), tq, ts.set(w, h, d));
    this.geometry(bottom ? UNIT_BOX : BOX_NO_BOTTOM, tm, s);
  }

  place(
    g: THREE.BufferGeometry,
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    rotY: number,
    s: Style,
  ): void {
    tq.setFromAxisAngle(UP, rotY);
    tm.compose(tv.set(x, y, z), tq, ts.set(sx, sy, sz));
    this.geometry(g, tm, s);
  }

  build(): THREE.BufferGeometry | null {
    if (this.count === 0) return null;
    const g = new THREE.BufferGeometry();
    const cut = <T extends Buf>(b: Growable<T>): T => b.arr.slice(0, b.len) as T;
    g.setAttribute('position', new THREE.BufferAttribute(cut(this.pos), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(cut(this.nrm), 3, true));
    g.setAttribute('color', new THREE.BufferAttribute(cut(this.col), 3, true));
    g.setAttribute('aFace', new THREE.BufferAttribute(cut(this.face), 2));
    g.setAttribute('aWin', new THREE.Float16BufferAttribute(cut(this.win), 4));
    g.setAttribute('aInfo', new THREE.Float16BufferAttribute(cut(this.info), 4));
    const idx = this.idx.arr.subarray(0, this.idx.len);
    g.setIndex(
      new THREE.BufferAttribute(this.count < 65536 ? new Uint16Array(idx) : idx.slice(), 1),
    );
    setBounds(g, this.pos.arr, this.pos.len);
    return g;
  }
}

function linearToSrgb(v: number): number {
  const c = Math.min(1, Math.max(0, v));
  return c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
}

// computeBoundingBox, computeBoundingSphere와 같은 값을 정점마다 할당하지 않고 구한다
function setBounds(g: THREE.BufferGeometry, p: Float32Array, len: number): void {
  let x0 = Infinity;
  let y0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let z1 = -Infinity;
  for (let i = 0; i < len; i += 3) {
    x0 = Math.min(x0, p[i] as number);
    y0 = Math.min(y0, p[i + 1] as number);
    z0 = Math.min(z0, p[i + 2] as number);
    x1 = Math.max(x1, p[i] as number);
    y1 = Math.max(y1, p[i + 1] as number);
    z1 = Math.max(z1, p[i + 2] as number);
  }
  const box = new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1));
  const c = box.getCenter(new THREE.Vector3());
  const { x, y, z } = c;
  let far = 0;
  for (let i = 0; i < len; i += 3) {
    const dx = x - (p[i] as number);
    const dy = y - (p[i + 1] as number);
    const dz = z - (p[i + 2] as number);
    far = Math.max(far, dx * dx + dy * dy + dz * dz);
  }
  g.boundingBox = box;
  g.boundingSphere = new THREE.Sphere(c, Math.sqrt(far));
}

function floats(a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): Float32Array {
  if (a instanceof THREE.BufferAttribute && a.array instanceof Float32Array) return a.array;
  const out = new Float32Array(a.count * a.itemSize);
  for (let i = 0; i < out.length; i++)
    out[i] = a.getComponent(Math.floor(i / a.itemSize), i % a.itemSize);
  return out;
}

const UP = new THREE.Vector3(0, 1, 0);
const tv = new THREE.Vector3();
const ta = new THREE.Vector3();
const tb = new THREE.Vector3();
const tc = new THREE.Vector3();
const ts = new THREE.Vector3();
const tq = new THREE.Quaternion();
const tm = new THREE.Matrix4();
const nm = new THREE.Matrix3();

export const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);

const BOX_NO_BOTTOM = ((): THREE.BufferGeometry => {
  const src = UNIT_BOX;
  const P = src.getAttribute('position');
  const N = src.getAttribute('normal');
  const I = src.getIndex();
  const keep: number[] = [];
  const remap = new Map<number, number>();
  for (let i = 0; i < P.count; i++) {
    if (N.getY(i) > -0.5) {
      remap.set(i, keep.length);
      keep.push(i);
    }
  }
  const pos: number[] = [];
  const nrm: number[] = [];
  for (const i of keep) {
    pos.push(P.getX(i), P.getY(i), P.getZ(i));
    nrm.push(N.getX(i), N.getY(i), N.getZ(i));
  }
  const idx: number[] = [];
  if (I) {
    for (let k = 0; k < I.count; k += 3) {
      const a = remap.get(I.getX(k));
      const b = remap.get(I.getX(k + 1));
      const c = remap.get(I.getX(k + 2));
      if (a !== undefined && b !== undefined && c !== undefined) idx.push(a, b, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setIndex(idx);
  return g;
})();
export const UNIT_CYL8 = new THREE.CylinderGeometry(1, 1, 1, 8, 1).translate(0, 0.5, 0);
export const UNIT_CYL12 = new THREE.CylinderGeometry(1, 1, 1, 12, 1).translate(0, 0.5, 0);
export const UNIT_ICO = new THREE.IcosahedronGeometry(1, 0);
export const UNIT_SPIRE = new THREE.CylinderGeometry(0.08, 1, 1, 4, 1)
  .rotateY(Math.PI / 4)
  .translate(0, 0.5, 0);
export const UNIT_CONE8 = new THREE.ConeGeometry(1, 1, 8, 1).translate(0, 0.5, 0);
export const UNIT_DOME = new THREE.SphereGeometry(1, 12, 4, 0, Math.PI * 2, 0, Math.PI / 2);
export const UNIT_DOME_FINE = new THREE.SphereGeometry(1, 24, 8, 0, Math.PI * 2, 0, Math.PI / 2);
// 물탱크: 받침과 뚜껑에 가려지는 면이 없다
export const TANK_BODY = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true).translate(0, 0.5, 0);
export const TANK_LID = new THREE.ConeGeometry(1, 1, 8, 1, true).translate(0, 0.5, 0);
