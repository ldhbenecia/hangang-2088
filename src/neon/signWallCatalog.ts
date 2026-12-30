import type { NeonName } from '../core/palette';
import type { FontRole } from './fonts';
import {
  WALL_BANDS,
  WALL_BLADES,
  WALL_HOLOS,
  WALL_MOVERS,
  WALL_POSTERS,
  WALL_ROOFS,
  WALL_TAGS,
  WALL_TICKERS,
  type BandStyle,
  type Icon,
} from './signWallCopy';

export type WallCellKind =
  'band' | 'tag' | 'blade' | 'poster' | 'mover' | 'holo' | 'ticker' | 'roof' | 'blob';

export interface WallCell {
  kind: WallCellKind;
  text: string;
  sub: string;
  icon: Icon;
  color: NeonName;
  accent: NeonName;
  style: BandStyle;
  font: FontRole;
  subFont: FontRole;
  pw: number;
  ph: number;
  px: number;
  py: number;
  uv: readonly [number, number, number, number];
  aspect: number; // 보이는 한 장의 비율. mover는 두 장 중 하나
  chars: number;
  picture: true; // 낮에 판과 글자를 뒤집지 않고 그림 그대로 비춘다(signs.ts)
}

export interface WallCatalog {
  width: number;
  height: number;
  cells: readonly WallCell[];
  byKind: Readonly<Record<WallCellKind, readonly number[]>>;
}

export const WALL_ATLAS_W = 2048;
const PAD = 2;
const SIZE: Readonly<Record<WallCellKind, readonly [number, number]>> = {
  band: [506, 80],
  tag: [252, 80],
  blade: [96, 384],
  poster: [192, 288],
  mover: [384, 192],
  holo: [192, 192],
  ticker: [1020, 48],
  roof: [500, 256],
  blob: [64, 64],
};

type Draft = Omit<WallCell, 'pw' | 'ph' | 'px' | 'py' | 'uv' | 'aspect' | 'chars' | 'picture'>;

function drafts(): Draft[] {
  const base = {
    sub: '',
    icon: 'star' as Icon,
    accent: 'neonWhite' as NeonName,
    style: 'tube' as BandStyle,
    subFont: 'gothic' as FontRole,
  };
  return [
    ...WALL_BANDS.map((b) => ({ ...base, kind: 'band' as const, ...b })),
    ...WALL_TAGS.map((t) => ({ ...base, kind: 'tag' as const, ...t })),
    ...WALL_BLADES.map((b) => ({
      ...base,
      kind: 'blade' as const,
      text: b.text,
      color: b.color,
      style: b.box ? ('box' as const) : ('tube' as const),
      font: 'title' as const,
    })),
    ...WALL_POSTERS.map((p) => ({
      ...base,
      kind: 'poster' as const,
      ...p,
      accent: p.ground,
      font: 'title' as const,
    })),
    ...WALL_MOVERS.map((m) => ({
      ...base,
      kind: 'mover' as const,
      text: '',
      ...m,
      font: 'title' as const,
    })),
    ...WALL_HOLOS.map((h) => ({ ...base, kind: 'holo' as const, ...h, font: 'round' as const })),
    ...WALL_TICKERS.map((t) => ({
      ...base,
      kind: 'ticker' as const,
      ...t,
      font: 'gothic' as const,
    })),
    ...WALL_ROOFS.map((r) => ({ ...base, kind: 'roof' as const, ...r, font: 'title' as const })),
    {
      ...base,
      kind: 'blob' as const,
      text: '',
      color: 'neonWhite' as const,
      font: 'sign' as const,
    },
  ];
}

let cached: WallCatalog | null = null;

export function wallCatalog(): WallCatalog {
  if (cached) return cached;
  const list = drafts();
  const order = list
    .map((d, i) => ({ i, h: SIZE[d.kind][1] }))
    .sort((a, b) => b.h - a.h || a.i - b.i);
  const at: [number, number][] = [];
  let x = 0;
  let y = 0;
  let row = 0;
  for (const { i, h } of order) {
    const w = SIZE[(list[i] as Draft).kind][0] + PAD * 2;
    if (x + w > WALL_ATLAS_W) {
      x = 0;
      y += row;
      row = 0;
    }
    at[i] = [x + PAD, y + PAD];
    x += w;
    row = Math.max(row, h + PAD * 2);
  }
  const height = Math.ceil((y + row) / 64) * 64;
  const byKind: Record<WallCellKind, number[]> = {
    band: [],
    tag: [],
    blade: [],
    poster: [],
    mover: [],
    holo: [],
    ticker: [],
    roof: [],
    blob: [],
  };
  const cells = list.map((d, i): WallCell => {
    const [pw, ph] = SIZE[d.kind];
    const [px, py] = at[i] as [number, number];
    byKind[d.kind].push(i);
    return {
      ...d,
      pw,
      ph,
      px,
      py,
      uv: [
        (px + 0.5) / WALL_ATLAS_W,
        1 - (py + ph - 0.5) / height,
        (pw - 1) / WALL_ATLAS_W,
        (ph - 1) / height,
      ],
      aspect: (d.kind === 'mover' ? pw / 2 : pw) / ph,
      chars: Math.max(1, Array.from(d.text).length),
      picture: true,
    };
  });
  cached = { width: WALL_ATLAS_W, height, cells, byKind };
  return cached;
}
