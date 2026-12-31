import { NEON, type NeonName } from '../core/palette';
import type { Cell } from './catalog';
import type { FlatSign } from './signBase';
import type { GlowQuad, SignBox } from './signWallPlan';

// 간판 목록을 인스턴스 속성으로 묶는다. three 없이 돌아 워커에서도 부른다
export type FlatCells = readonly (Pick<Cell, 'uv' | 'aspect' | 'chars' | 'text' | 'light'> & {
  picture?: boolean;
})[];

export type SignQuad = Pick<
  FlatSign,
  | 'kind'
  | 'x'
  | 'y'
  | 'z'
  | 'nx'
  | 'nz'
  | 'w'
  | 'h'
  | 'cell'
  | 'color'
  | 'anim'
  | 'zone'
  | 'seed'
  | 'doubleSided'
  | 'dim'
>;

export interface FlatPack {
  count: number;
  iPos: Float32Array;
  iDir: Float32Array;
  iSize: Float32Array;
  iRect: Float32Array;
  iAnim: Float32Array;
  iHue: Float32Array;
}

export interface GlowPack {
  count: number;
  iPos: Float32Array;
  iColor: Float32Array;
  iRect: Float32Array;
  iParam: Float32Array;
  iSize: Float32Array;
}

export interface BoxPack {
  count: number;
  matrix: Float32Array;
}

const FAR_FADE_KINDS = new Set(['band', 'blade', 'panel', 'ad', 'tent']);

export function neonHdr(name: NeonName, t: number): number {
  const [a, b] = NEON[name].hdr;
  return a + (b - a) * t;
}

export function linearHue(name: NeonName): [number, number, number] {
  const ch = (s: number): number => {
    const v = ((NEON[name].hex >> s) & 255) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return [ch(16), ch(8), ch(0)];
}

export function packFlat(cells: FlatCells, flats: readonly SignQuad[]): FlatPack {
  const n = flats.length;
  const iPos = new Float32Array(n * 3);
  const iDir = new Float32Array(n * 4);
  const iSize = new Float32Array(n * 4);
  const iRect = new Float32Array(n * 4);
  const iAnim = new Float32Array(n * 4);
  const iHue = new Float32Array(n * 4);
  flats.forEach((s, i) => {
    iHue.set([...linearHue(s.color), s.dim ?? 1], i * 4);
    const cell = cells[s.cell];
    iPos.set([s.x, s.y, s.z], i * 3);
    iDir.set(
      [
        s.nx,
        s.nz,
        s.doubleSided ? 1 : 0,
        (FAR_FADE_KINDS.has(s.kind) ? 1 : 0) + (cell?.picture ? 4 : cell?.light ? 2 : 0),
      ], // 비트 0 먼 곳 페이드, 1 라이트박스, 2 그림(낮에도 색 그대로)
      i * 4,
    );
    iSize.set(
      [
        s.w,
        s.h,
        cell?.aspect ?? 1,
        Math.max(1, cell?.chars || Array.from(cell?.text ?? 'x').length) * // 글자 수, 음수는 세로 글자
          (s.kind === 'vtext' || s.kind === 'blade' ? -1 : 1),
      ],
      i * 4,
    );
    iRect.set(cell?.uv ?? [0, 0, 0, 0], i * 4);
    const hdr =
      cell?.picture && s.kind === 'ad'
        ? 1.15 // 색 면이 넓어 더 밝으면 하얗게 탄다
        : s.kind === 'ad' || s.kind === 'tent'
          ? 1.6
          : s.kind === 'crown'
            ? 1.5
            : neonHdr(s.color, (s.seed % 97) / 97) * 0.75;
    iAnim.set([s.anim, (s.seed % 9973) / 9973, s.zone, hdr], i * 4);
  });
  return { count: n, iPos, iDir, iSize, iRect, iAnim, iHue };
}

export function packGlow(cells: readonly Pick<Cell, 'uv'>[], list: readonly GlowQuad[]): GlowPack {
  const n = list.length;
  const iPos = new Float32Array(n * 4);
  const iColor = new Float32Array(n * 4);
  const iRect = new Float32Array(n * 4);
  const iParam = new Float32Array(n * 4);
  const iSize = new Float32Array(n * 2);
  list.forEach((q, i) => {
    iPos.set([q.x, q.y, q.z, q.h], i * 4);
    iColor.set([...linearHue(q.color), 0], i * 4);
    iRect.set(cells[q.cell]?.uv ?? [0, 0, 0, 0], i * 4);
    const turn = Math.atan2(q.nx, q.nz) / (Math.PI * 2);
    iParam.set([0, q.alpha, turn - Math.floor(turn), q.zone], i * 4);
    iSize.set([q.w / q.h, q.wash ? 1 : 0], i * 2);
  });
  return { count: n, iPos, iColor, iRect, iParam, iSize };
}

export function packBoxes(list: readonly SignBox[]): BoxPack {
  const matrix = new Float32Array(list.length * 16);
  list.forEach((b, i) => {
    const l = Math.hypot(b.nx, b.nz) || 1;
    const c = b.nz / l;
    const s = b.nx / l;
    matrix.set(
      [c * b.w, 0, -s * b.w, 0, 0, b.h, 0, 0, s * b.d, 0, c * b.d, 0, b.x, b.y, b.z, 1],
      i * 16,
    );
  });
  return { count: list.length, matrix };
}
