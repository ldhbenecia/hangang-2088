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

// 이어지는 정점은 거의 같은 스타일이라 바로 앞의 변환 결과를 다시 쓴다. 스타일 객체는 고쳐 쓰이므로 값으로 비교한다
class Memo {
  private readonly from = [NaN, NaN, NaN, NaN];
  private readonly bits = [0, 0, 0, 0];
  constructor(
    private readonly size: 3 | 4,
    private readonly convert: (v: number) => number,
  ) {}
  write(
    out: Growable<Uint8Array> | Growable<Uint16Array>,
    a: number,
    b: number,
    c: number,
    d = 0,
  ): void {
    const { from, bits } = this;
    if (a !== from[0] || b !== from[1] || c !== from[2] || d !== from[3]) {
      from[0] = a;
      from[1] = b;
      from[2] = c;
      from[3] = d;
      for (let i = 0; i < this.size; i++) bits[i] = this.convert(Math.fround(from[i] as number));
    }
    const k = out.take(this.size);
    for (let i = 0; i < this.size; i++) out.arr[k + i] = bits[i] as number;
  }
}

export class GeoBuilder {
  // 정점마다 GPU 형식으로 바로 쓴다: 다 모은 뒤 한꺼번에 바꾸면 build()가 한 프레임을 오래 잡는다
  private pos = new Growable(new Float32Array(3 * 1024));
  private nrm = new Growable(new Int8Array(3 * 1024));
  private col = new Growable(new Uint8Array(3 * 1024)); // sRGB 바이트: 선형 바이트는 어두운 파사드에 띠가 생김
  private face = new Growable(new Float32Array(2 * 1024));
  private win = new Growable(new Uint16Array(4 * 1024));
  private info = new Growable(new Uint16Array(4 * 1024));
  private idx = new Growable(new Uint32Array(1536));
  private readonly rgb = new Memo(3, (v) => Math.round(linearToSrgb(v) * 255));
  private readonly winBits = new Memo(4, (v) => THREE.DataUtils.toHalfFloat(v));
  private readonly infoBits = new Memo(4, (v) => THREE.DataUtils.toHalfFloat(v));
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
    this.rgb.write(this.col, s.color.r, s.color.g, s.color.b);
    this.winBits.write(this.win, s.cellW, s.cellH, s.winW, s.winH);
    this.infoBits.write(
      this.info,
      s.type * 2 + (s.storefront ? 1 : 0),
      Math.round(s.seed * 1024) / 1024, // half float이 2 미만에서 정확한 격자
      s.lit,
      s.param,
    );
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
    const i0 = this.vertex(a, n, u[0], s);
    const i1 = this.vertex(b, n, u[1], s);
    const i2 = this.vertex(c, n, u[2], s);
    const i3 = this.vertex(d, n, u[3], s);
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
    const n: V3 = [-tz, 0, tx];
    const i0 = this.vertex([ax, y0, az], na ?? n, u0, s);
    const i1 = this.vertex([bx, y0, bz], nb ?? n, u0 + len, s);
    const i2 = this.vertex([bx, y1, bz], nb ?? n, u0 + len, s);
    const i3 = this.vertex([ax, y1, az], na ?? n, u0, s);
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
    for (let i = 0; i < P.count; i++) {
      tv.fromBufferAttribute(P, i).applyMatrix4(m);
      tn.fromBufferAttribute(N, i).applyMatrix3(nm).normalize();
      const u =
        s.type === FACADE.emissive
          ? tv.y // 발광 상자의 마디는 높이를 따라 난다
          : uv
            ? uv.getX(i) * round
            : tn.x * tv.z - tn.z * tv.x; // 옆면을 따라 재지 않으면 외벽 질감이 가로 줄무늬가 된다
      this.put(tv.x, tv.y, tv.z, tn.x, tn.y, tn.z, u, s);
    }
    const I = g.getIndex();
    if (I) {
      for (let i = 0; i < I.count; i += 3) {
        this.tri(base + I.getX(i), base + I.getX(i + 1), base + I.getX(i + 2));
      }
    } else {
      for (let i = 0; i < P.count; i += 3) this.tri(base + i, base + i + 1, base + i + 2);
    }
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
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

function linearToSrgb(v: number): number {
  const c = Math.min(1, Math.max(0, v));
  return c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
}

const UP = new THREE.Vector3(0, 1, 0);
const tv = new THREE.Vector3();
const tn = new THREE.Vector3();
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
