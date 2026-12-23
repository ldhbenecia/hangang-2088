import { createRng } from '../core/random';
import { CORPS, type Layout } from '../city/layout';
import type { NeonName } from '../core/palette';
import {
  AD_COPY,
  CARGO_CROWN,
  MAGOK_CAMPUS,
  campusKey,
  CORP_EN,
  SCREEN_ADS,
  FLOOR_DIRECTORIES,
  SHEET_COPY,
  MENU_BOARDS,
  SCREEN_LINES,
  INFO_LINES,
  LIGHTBOX_NOTES,
  GENERIC_BANDS,
  GENERIC_BLADES,
  GENERIC_COLORS,
  GENERIC_VTEXT,
  HOLO_COPY,
  PANEL_WORDS,
  RING_COPY,
  SHOPS,
  PAINT_COPY,
  TENT_COPY,
  type CellKind,
} from './content';

export interface CellSpec {
  kind: CellKind;
  text: string;
  sub: string;
  color: NeonName;
  pw: number;
  ph: number;
  chars: number;
  key: string;
  style?: 0 | 1 | 2 | 3; // 0 네온 글자, 1 라이트박스, 2 튜브 테두리, 3 채널 글자
  light?: boolean; // 라이트박스: 빛나는 판에 검은 글자. 낮 인쇄 판(signs.ts)이 글자와 판을 뒤집는 기준
  pooled?: boolean; // false면 pickCell 무작위 풀에서 뺀다
}

export interface Cell extends CellSpec {
  index: number;
  px: number;
  py: number;
  uv: readonly [number, number, number, number];
  aspect: number;
}

export interface Catalog {
  width: number;
  height: number;
  cells: readonly Cell[];
  byKind: Readonly<Record<CellKind, readonly number[]>>;
}

const PAD = 2;
const BAND_PX = [640, 80] as const; // 눈높이 상가 간판이 가까이서 뭉개지지 않게(512×64에서 키움)
const BLADE_PX = [80, 400] as const;
export const ATLAS_WIDTH = 4 * (512 + 2 * PAD); // 512 px 띠·크라운 셀이 한 줄에 넷(2048이면 셋이라 높이가 7488 px까지 늘었다)
export const VCHAR_PX = 96;

// flipY 때문에 글자 0은 셀 위쪽(v 최대). atlas와 테스트가 이 함수를 같이 씀
export function glyphSlotY(i: number, cellPx: number): number {
  return cellPx * (i + 0.5);
}

export function glyphCenterV(cell: Cell, i: number, atlasHeight: number): number {
  return 1 - (cell.py + glyphSlotY(i, cell.pw)) / atlasHeight;
}

export function verticalGlyphs(text: string): string[] {
  return Array.from(text.replace(/\s+/g, '')).slice(0, 6);
}

export const WORD_SLOT_W = 336; // px, 낱말 하나의 칸. 띠 셀은 칸 셋을 가로로 잇는다
export const WORD_SLOT_H = 96;

function wordStrip(words: readonly string[]): Omit<CellSpec, 'key'> {
  return {
    kind: 'words',
    text: words.join('|'),
    sub: '',
    color: 'neonWhite',
    pw: WORD_SLOT_W * 3,
    ph: WORD_SLOT_H,
    chars: words.length,
  };
}

function color(i: number): NeonName {
  return GENERIC_COLORS[i % GENERIC_COLORS.length] as NeonName;
}

function specs(
  complexes: readonly string[],
  towers: readonly string[] = [],
  corps: readonly string[] = CORPS,
): CellSpec[] {
  const out: CellSpec[] = [];
  const add = (kind: CellKind, text: string, sub: string, c: NeonName, pw: number, ph: number) =>
    out.push({ kind, text, sub, color: c, pw, ph, chars: 0, key: text });
  const crown = (key: string, text: string, sub: string, pooled = true) =>
    out.push({
      kind: 'crown',
      text,
      sub,
      color: 'neonWhite',
      pw: 512,
      ph: 80,
      chars: 0,
      key,
      pooled,
    });
  SHOPS.forEach((s) => {
    if (s.kind === 'band') add('band', s.name, s.sub, s.color, BAND_PX[0], BAND_PX[1]);
    if (s.kind === 'blade') add('blade', s.name, s.sub, s.color, BLADE_PX[0], BLADE_PX[1]);
    if (s.kind === 'vtext') {
      const g = verticalGlyphs(s.name.split(' ')[0] ?? s.name);
      out.push({
        kind: 'vtext',
        text: g.join(''),
        sub: s.sub,
        color: s.color,
        pw: VCHAR_PX,
        ph: VCHAR_PX * g.length,
        chars: g.length,
        key: s.name,
      });
    }
  });
  GENERIC_BANDS.forEach((b, i) => add('band', b.name, b.sub, color(i), BAND_PX[0], BAND_PX[1]));
  GENERIC_BLADES.forEach((t, i) => add('blade', t, '', color(i + 3), BLADE_PX[0], BLADE_PX[1]));
  GENERIC_VTEXT.forEach((t, i) => {
    const g = verticalGlyphs(t);
    out.push({
      kind: 'vtext',
      text: g.join(''),
      sub: '',
      color: color(i + 5),
      pw: VCHAR_PX,
      ph: VCHAR_PX * g.length,
      chars: g.length,
      key: t,
    });
  });
  corps.forEach((c) => {
    const en = CORP_EN[c as (typeof CORPS)[number]] as { name: string; tag: string } | undefined;
    if (en) crown(c, en.name, en.tag, false); // 기업 크라운은 그 기업 건물에만(무작위 사무 건물이 사옥처럼 보이지 않게)
  });
  towers.forEach((t) => crown(t, t, '', false));
  complexes.forEach((c) => crown(c, c, ''));
  crown(CARGO_CROWN.name, CARGO_CROWN.name, CARGO_CROWN.tag, false);
  MAGOK_CAMPUS.forEach((c) =>
    out.push({
      kind: 'crown',
      text: c.name,
      sub: c.tag,
      color: 'neonWhite',
      pw: 512,
      ph: 80,
      chars: 0,
      key: campusKey(c.name),
      pooled: false,
    }),
  );
  PANEL_WORDS.forEach((t, i) => add('panel', t, '', color(i + 1), 128, 80));
  RING_COPY.forEach((t, i) => add('ring', t, '', i % 2 ? 'neonCyan' : 'neonOrange', 1024, 64));
  AD_COPY.forEach((a, i) => add('ad', a.name, a.sub, color(i + 2), 128, 192));
  TENT_COPY.forEach((t) => add('tent', t, '', 'neonOrange', 256, 64));
  PAINT_COPY.forEach((t) => add('paint', t, '', 'neonWhite', 512, 96));
  SHEET_COPY.forEach((t, i) => add('sheet', t, '', i % 3 ? 'neonWhite' : 'neonAmber', 256, 96));
  MENU_BOARDS.forEach((m, i) =>
    out.push({
      kind: 'menu',
      text: m.rows.join('|'),
      sub: m.head,
      color: color(i + 2),
      pw: 160,
      ph: 240,
      chars: 0,
      key: `menu:${i}`,
    }),
  );
  SCREEN_LINES.forEach((t, i) => add('line', t, '', i % 2 ? 'neonCyan' : 'neonOrange', 512, 64));
  INFO_LINES.forEach((t) => add('info', t, '', 'neonWhite', 512, 64));
  FLOOR_DIRECTORIES.forEach((rows, i) =>
    out.push({
      kind: 'floors',
      text: rows.join('|'),
      sub: '층별 안내',
      color: (['neonCyan', 'neonOrange', 'neonTeal', 'neonMagenta'] as const)[i % 4] ?? 'neonCyan',
      pw: 128,
      ph: 320,
      chars: rows.length,
      key: `floors:${i}`,
    }),
  );
  SCREEN_ADS.forEach((a) =>
    out.push({ ...wordStrip(a.words), key: `words:${a.line}`, pooled: false }),
  );
  CORPS.forEach((c, i) =>
    add('logo', CORP_EN[c].name, CORP_EN[c].tag, i % 2 ? 'neonCyan' : 'neonOrange', 256, 256),
  );
  HOLO_COPY.forEach((t, i) => add('holo', t, '', color(i + 4), 192, 192));
  add('koi', 'HANGANG KOI', '', 'neonCyan', 256, 256);
  return out;
}

const LIGHT_SHARE: Partial<Record<CellKind, number>> = { blade: 0.3, vtext: 0.3, panel: 0.5 };

export function buildCatalog(L: Pick<Layout, 'buildings'>): Catalog {
  const complexes = [
    ...new Set(L.buildings.map((b) => b.tags.complex).filter((c): c is string => !!c)),
  ];
  const tag = (k: 'crown' | 'corp'): string[] => [
    ...new Set(L.buildings.map((b) => b.tags[k]).filter((c): c is string => !!c)),
  ];
  const list = specs(complexes, tag('crown'), tag('corp'));
  let band = 0;
  for (const c of list) {
    if (c.kind !== 'band') continue;
    c.style = (band % 4) as 0 | 1 | 2 | 3;
    if (c.style === 1 && !c.sub) c.sub = LIGHTBOX_NOTES[band % LIGHTBOX_NOTES.length] ?? ''; // 라이트박스 부제: 영업시간, 층, 전화
    c.light = c.style === 1;
    band++;
  }
  const rng = createRng(4177);
  for (const c of list) {
    const p = LIGHT_SHARE[c.kind];
    if (p !== undefined) c.light = rng.chance(p);
  }
  const order = list.map((_, i) => i).sort((a, b) => (list[b]?.ph ?? 0) - (list[a]?.ph ?? 0));
  const pos: { x: number; y: number }[] = list.map(() => ({ x: 0, y: 0 }));
  let x = 0;
  let y = 0;
  let rowH = 0;
  for (const i of order) {
    const s = list[i] as CellSpec;
    const w = s.pw + PAD * 2;
    if (x + w > ATLAS_WIDTH) {
      x = 0;
      y += rowH;
      rowH = 0;
    }
    pos[i] = { x: x + PAD, y: y + PAD };
    x += w;
    rowH = Math.max(rowH, s.ph + PAD * 2);
  }
  const height = Math.ceil((y + rowH) / 64) * 64;
  const W = ATLAS_WIDTH;
  const byKind: Record<CellKind, number[]> = {
    band: [],
    blade: [],
    vtext: [],
    crown: [],
    panel: [],
    ring: [],
    line: [],
    info: [],
    words: [],
    floors: [],
    ad: [],
    tent: [],
    logo: [],
    koi: [],
    holo: [],
    paint: [],
    sheet: [],
    menu: [],
  };
  const cells: Cell[] = list.map((s, index) => {
    const p = pos[index] as { x: number; y: number };
    if (s.pooled !== false) byKind[s.kind].push(index); // 이름으로만 고르는 셀은 무작위 풀 밖
    // 반 텍셀 안쪽: 바이리니어 번짐 방지(mip 2 이상은 이웃 셀이 섞일 수 있음)
    const u0 = (p.x + 0.5) / W;
    const u1 = (p.x + s.pw - 0.5) / W;
    const vTop = 1 - (p.y + 0.5) / height;
    const vBot = 1 - (p.y + s.ph - 0.5) / height;
    return {
      ...s,
      index,
      px: p.x,
      py: p.y,
      uv: [u0, vBot, u1 - u0, vTop - vBot],
      aspect: s.pw / s.ph,
    };
  });
  return { width: W, height, cells, byKind };
}
