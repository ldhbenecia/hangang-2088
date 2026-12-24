import { PROP_STREET as C } from './colors';
import type { GeoBuilder, Style, V3 } from './builder';
import { FACADE } from './params';
import { glow, plain } from './shapes';

export interface Spot {
  x: number;
  y: number;
  z: number;
  yaw: number; // 로컬 +x가 도로 방향, 로컬 -z가 차도 쪽
}

type Faces = 'all' | 'front'; // front: 차도 쪽(-z) 한 면

const LIT_U = 0.75; // 발광 재질은 1.5 m마다 끊긴다(facadeGlsl). 칸 가운데 값으로 고정해 작은 판이 갈라지지 않게 한다

// 가까이서 보는 소품용 상자 모음. 옆면의 u에 수평 거리를 넣어 표면 질감이 줄무늬로 늘어지지 않는다
export class Kit {
  private c: number;
  private s: number;
  constructor(
    readonly g: GeoBuilder,
    readonly p: Spot,
  ) {
    this.c = Math.cos(p.yaw);
    this.s = Math.sin(p.yaw);
  }

  at(lx: number, ly: number, lz: number): V3 {
    const { p, c, s } = this;
    return [p.x + c * lx + s * lz, p.y + ly, p.z - s * lx + c * lz];
  }

  private dir(x: number, y: number, z: number): V3 {
    return [this.c * x + this.s * z, y, -this.s * x + this.c * z];
  }

  // 바깥에서 봐서 반시계로 도는 네 점(로컬). n은 로컬 법선
  quad(a: V3, b: V3, c: V3, d: V3, n: V3, st: Style): void {
    const lit = st.type === FACADE.emissive ? LIT_U : null;
    const u = (q: V3): number => lit ?? q[0] + q[2];
    this.g.quad(
      this.at(...a),
      this.at(...b),
      this.at(...c),
      this.at(...d),
      this.dir(...n),
      [u(a), u(b), u(c), u(d)],
      st,
    );
  }

  // 밑면 가운데가 (x, y, z)인 상자. 밑면은 그리지 않는다
  box(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    st: Style,
    faces: Faces = 'all',
  ): void {
    const x0 = x - w / 2;
    const x1 = x + w / 2;
    const y1 = y + h;
    const z0 = z - d / 2;
    const z1 = z + d / 2;
    this.quad([x1, y, z0], [x0, y, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], st);
    if (faces === 'front') return;
    this.quad([x0, y, z1], [x1, y, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], st);
    this.quad([x1, y, z1], [x1, y, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], st);
    this.quad([x0, y, z0], [x0, y, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], st);
    this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], st);
  }

  // n각 기둥(밑면 없음, 윗면 있음)
  post(
    x: number,
    y: number,
    z: number,
    r0: number,
    r1: number,
    h: number,
    n: number,
    st: Style,
  ): void {
    const pt = (k: number, r: number, ly: number): V3 => {
      const a = (k / n) * Math.PI * 2;
      return [x + Math.sin(a) * r, ly, z + Math.cos(a) * r];
    };
    for (let k = 0; k < n; k++) {
      const m = ((k + 0.5) / n) * Math.PI * 2;
      this.quad(
        pt(k, r0, y),
        pt(k + 1, r0, y),
        pt(k + 1, r1, y + h),
        pt(k, r1, y + h),
        [Math.sin(m), 0, Math.cos(m)],
        st,
      );
    }
    for (let k = 1; k + 1 < n; k += 2)
      this.quad(
        pt(0, r1, y + h),
        pt(k, r1, y + h),
        pt(k + 1, r1, y + h),
        pt(k + 2, r1, y + h),
        [0, 1, 0],
        st,
      );
  }

  // 차도 쪽을 보는 판 하나
  panel(x: number, y: number, z: number, w: number, h: number, st: Style): void {
    this.box(x, y, z, w, h, 0, st, 'front');
  }

  // 차도에서 읽는 점 글자. x는 첫 글자의 왼쪽 끝(차도에서 보면 로컬 +x가 왼쪽)
  text(x: number, y: number, z: number, dot: number, word: string, st: Style): void {
    let left = x;
    for (const ch of word) {
      const rows = GLYPH[ch] ?? [];
      const top = y + rows.length * dot;
      for (const [c, r, w, h] of glyphRects(rows))
        this.panel(left - (c + w / 2) * dot, top - (r + h) * dot, z, w * dot, h * dot, st);
      left -= ((rows[0]?.length ?? 0) + 1) * dot;
    }
  }

  // 바닥에 붙는 판
  mat(x: number, y: number, z: number, w: number, d: number, st: Style): void {
    const [x0, x1, z0, z1] = [x - w / 2, x + w / 2, z - d / 2, z + d / 2];
    this.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], [0, 1, 0], st);
  }
}

// 안내 화면과 차림표의 숫자(3×5)와 글자(높이 9)
export const GLYPH: Readonly<Record<string, readonly string[]>> = {
  0: ['###', '#.#', '#.#', '#.#', '###'],
  1: ['.#.', '##.', '.#.', '.#.', '###'],
  2: ['###', '..#', '###', '#..', '###'],
  3: ['###', '..#', '###', '..#', '###'],
  4: ['#.#', '#.#', '###', '..#', '..#'],
  5: ['###', '#..', '###', '..#', '###'],
  6: ['###', '#..', '###', '#.#', '###'],
  7: ['###', '..#', '..#', '.#.', '.#.'],
  8: ['###', '#.#', '###', '#.#', '###'],
  9: ['###', '#.#', '###', '..#', '###'],
  라: [
    '####.#.',
    '...#.#.',
    '...#.#.',
    '####.##',
    '#....#.',
    '#....#.',
    '####.#.',
    '.....#.',
    '.....#.',
  ],
  면: ['###..#', '#.#.##', '#.#..#', '#.#.##', '###..#', '......', '#.....', '#.....', '######'],
  분: ['#...#', '#####', '#...#', '#####', '.....', '#####', '..#..', '#....', '#####'],
};

export type Rect4 = readonly [col: number, row: number, w: number, h: number];

export function glyphRects(rows: readonly string[]): Rect4[] {
  const out: [number, number, number, number][] = [];
  rows.forEach((line, r) => {
    for (const m of line.matchAll(/#+/g)) {
      const c = m.index;
      const w = m[0].length;
      const up = out.find((q) => q[0] === c && q[2] === w && q[1] + q[3] === r);
      if (up) up[3]++;
      else out.push([c, r, w, 1]);
    }
  });
  return out;
}

export const TACTILE = plain(0x7a5a0c, 0.85); // 점자 블록
export const METAL = plain(C.metal, 0.4);
export { glow, plain };
