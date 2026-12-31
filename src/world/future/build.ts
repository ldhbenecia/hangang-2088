import { arcShape } from './arcs';
import { emitShape, type Detail } from './emit';
import { planLinks, type Link } from './links';
import { FutureWriter, type FutureMesh, type V3 } from './mesh';
import type { Plan, PlanArc, PlanBlock, PlanDeck, PlanLink, PlanStation, PlanTower } from './plan';
import type { Shape } from './shape';
import type { Rect } from './siting';
import { glow, HUE, SKIN, type Hue, type Skin } from './skin';
import { towerShape } from './towers';
import { emitDeck, emitDeckLink, emitStation, emitTube, type TubeRun } from './waistEmit';

// 구조물을 묶어 한 메시로 그리는 칸. 타일과 상관없이 따로 돈다
export const CELL = 384; // m

export interface FutureCell {
  key: string;
  x: number; // m, 칸의 원점
  z: number;
  towers: number[];
  arcs: number[];
  links: number[];
  decks: PlanDeck[];
  spans: PlanLink[];
  tubes: TubeRun[];
  stations: PlanStation[];
}

export interface FutureModel {
  plan: Plan;
  towers: Shape[];
  arcs: Shape[];
  links: Link[];
  cells: FutureCell[];
}

const RUN = 8; // 튜브를 칸에 나눠 담는 점 수

const emptyCell = (key: string, x: number, z: number): FutureCell => ({
  key,
  x,
  z,
  towers: [],
  arcs: [],
  links: [],
  decks: [],
  spans: [],
  tubes: [],
  stations: [],
});

export function buildModel(plan: Plan): FutureModel {
  const towers = plan.towers.map(towerShape);
  const arcs = plan.arcs.map(arcShape);
  const links = planLinks(plan.towers, towers);
  const cells = new Map<string, FutureCell>();
  const cellAt = (x: number, z: number): FutureCell => {
    const cx = Math.floor(x / CELL);
    const cz = Math.floor(z / CELL);
    const key = `${cx}_${cz}`;
    let c = cells.get(key);
    if (!c) {
      c = emptyCell(key, (cx + 0.5) * CELL, (cz + 0.5) * CELL);
      cells.set(key, c);
    }
    return c;
  };
  plan.towers.forEach((t, i) => cellAt(t.x, t.z).towers.push(i));
  links.forEach((l, i) => cellAt(l.from[0], l.from[2]).links.push(i));
  const { decks, links: spans, tubes, stations } = plan;
  for (const d of decks) cellAt(d.x, d.z).decks.push(d);
  for (const l of spans) cellAt(l.a[0], l.a[2]).spans.push(l);
  for (const s of stations) cellAt(s.x, s.z).stations.push(s);
  for (const tube of tubes) {
    const { pts } = tube;
    const end = pts.length / 3 - 1;
    let at = 0;
    for (let from = 0; from < end; from += RUN) {
      const to = Math.min(end, from + RUN);
      const mid = Math.floor((from + to) / 2) * 3;
      cellAt(pts[mid] as number, pts[mid + 2] as number).tubes.push({ tube, from, to, at });
      for (let i = from; i < to; i++)
        at += Math.hypot(
          (pts[i * 3 + 3] as number) - (pts[i * 3] as number),
          (pts[i * 3 + 5] as number) - (pts[i * 3 + 2] as number),
        );
    }
  }
  const list = [...cells.values()];
  // 아크는 여러 칸에 걸치므로 하나가 한 칸이다
  plan.arcs.forEach((a, i) => list.push({ ...emptyCell(`arc${i}`, a.x, a.z), arcs: [i] }));
  return { plan, towers, arcs, links, cells: list };
}

// sky는 높이 떠서 볼 때 쓴다: 타워는 far, 허리는 dist
export type Level = Detail | 'sky';

export function buildCell(model: FutureModel, cell: FutureCell, level: Level): FutureMesh | null {
  const m = new FutureWriter(cell.x, cell.z);
  const detail = level === 'sky' ? 'far' : level;
  const above = level === 'sky';
  const low = above ? 'dist' : level; // 허리와 스카이브리지
  for (const i of cell.towers)
    emitShape(
      m,
      model.towers[i] as Shape,
      model.plan.towers[i] as PlanTower,
      detail,
      level !== 'near' && level !== 'far',
    );
  for (const i of cell.arcs) {
    const a: Rect & { ground: number } = model.plan.arcs[i] as PlanArc;
    emitShape(m, model.arcs[i] as Shape, a, detail, above);
  }
  for (const i of cell.links) emitLink(m, model.links[i] as Link, low);
  for (const d of cell.decks) emitDeck(m, d, model.plan.blocks[d.block] as PlanBlock, low);
  for (const l of cell.spans) emitDeckLink(m, l, low);
  for (const t of cell.tubes) emitTube(m, t, low);
  for (const s of cell.stations) emitStation(m, s, low);
  return m.finish();
}

const LINK_HUES: readonly Hue[] = [HUE.cyan, HUE.amber, HUE.white, HUE.magenta];

function emitLink(m: FutureWriter, l: Link, detail: Detail): void {
  const hue = LINK_HUES[l.seed % LINK_HUES.length] as Hue;
  const body: Skin = { type: SKIN.glass, hex: 0x1c2428, seed: l.seed, hue, param: 1 };
  const steel: Skin = { type: SKIN.panel, hex: 0x4b5558, seed: l.seed, hue, param: 0 };
  m.beam(l.from, l.to, l.width, body, l.height);
  if (detail === 'dist') return m.wire(l.from, l.to, l.height * 1.5, glow(hue, 0.3));
  const len = Math.hypot(l.to[0] - l.from[0], l.to[2] - l.from[2]) || 1;
  const n: V3 = [(l.to[2] - l.from[2]) / len, 0, -(l.to[0] - l.from[0]) / len];
  const at = (t: number, side: number, dy: number): V3 => [
    l.from[0] + (l.to[0] - l.from[0]) * t + n[0] * side,
    l.from[1] + dy,
    l.from[2] + (l.to[2] - l.from[2]) * t + n[2] * side,
  ];
  for (const s of [-1, 1]) {
    const e = s * (l.width / 2 + 0.2);
    m.beam(
      at(0, e, -l.height / 2),
      at(1, e, -l.height / 2),
      detail === 'near' ? 0.5 : 1.3,
      glow(hue, 0.55),
    );
    if (detail !== 'near') continue;
    m.beam(at(0, e, l.height / 2 + 1.2), at(1, e, l.height / 2 + 1.2), 0.3, steel);
    const steps = Math.max(2, Math.round(len / 9));
    for (let i = 0; i < steps; i++) {
      const up = i % 2 === 0 ? 1 : -1;
      m.beam(
        at(i / steps, e, (-up * l.height) / 2),
        at((i + 1) / steps, e, (up * l.height) / 2),
        0.5,
        steel,
      );
    }
  }
}
