import { createRng } from '../../core/random';
import { ringArea, type P2 } from './blocks';
import type { PlanBlock, PlanDeck, PlanLink } from './plan';
import { rectsOverlap, ringHitsRect, toLocal, type Rect } from './siting';

// 허리: 옛 지붕 위의 보행 덱, 길을 건너는 다리의 자리
export interface WaistHouse extends P2 {
  ring: P2[];
  top: number; // m, 해발
  keep: boolean;
}

const COVER = 0.3; // 덱이 덮는 블록 넓이의 몫. 나머지 틈으로 옛 지붕이 보여야 한다
const TILE = 22; // m, 덱 조각의 길이
const BELLY = 5; // m, 덱 밑 구조의 두께
const KEEP_AWAY = 26; // m, 보존 건물에서
const LINK_REACH = 62; // m

const lenOf = (a: P2, b: P2): number => Math.hypot(b.x - a.x, b.z - a.z);

export function planDecks(
  blocks: readonly PlanBlock[],
  widths: readonly (readonly number[])[], // 블록의 변마다 길의 폭
  houses: readonly (readonly WaistHouse[])[], // 블록마다
  kept: readonly WaistHouse[],
  solid: readonly Rect[], // 타워와 아크의 발
): PlanDeck[] {
  return blocks.flatMap((b, i) => {
    if (b.deckY === 0) return [];
    const rng = createRng(b.seed ^ 0x5bd1);
    const area = Math.abs(ringArea(b.ring));
    const near = solid.filter((r) => lenOf(r, b.ring[0] ?? r) < 900);
    const old = kept.filter((h) => b.ring.some((p) => lenOf(p, h) < 260));
    const tall = (houses[i] ?? []).filter((h) => h.top > b.deckY - BELLY);
    const out: PlanDeck[] = [];
    const free = (r: Rect): boolean =>
      !near.some((q) => rectsOverlap(q, r)) &&
      !tall.some((h) => ringHitsRect(h.ring, r)) &&
      !old.some((h) =>
        ringHitsRect(h.ring, { ...r, w: r.w + 2 * KEEP_AWAY, d: r.d + 2 * KEEP_AWAY }),
      );
    const edges = b.ring
      .map((a, k) => ({ a, b: b.ring[(k + 1) % b.ring.length] as P2, width: widths[i]?.[k] ?? 0 }))
      .map((e) => ({ ...e, len: lenOf(e.a, e.b) }))
      .filter((e) => e.len > 16)
      .sort((p, q) => q.width * Math.min(q.len, 120) - p.width * Math.min(p.len, 120));
    let covered = 0;
    for (const e of edges) {
      const deep = e.width > 18 ? rng.range(11, 16) : rng.range(7, 10);
      const [ux, uz] = [(e.b.x - e.a.x) / e.len, (e.b.z - e.a.z) / e.len];
      const rot = Math.atan2(-uz, ux);
      const n = Math.max(1, Math.round(e.len / TILE));
      const w = e.len / n;
      let bay = 1;
      for (let k = 0; k < n; k++) {
        if (covered > area * COVER) return out;
        if (rng.chance(0.2)) bay = rng.pick([1, 1, 1.7, 2.2]);
        const d = deep * bay;
        const s = (k + 0.5) * w;
        const v = d / 2 + 0.5;
        const r = { x: e.a.x + ux * s + uz * v, z: e.a.z + uz * s - ux * v, w: w + 0.3, d, rot };
        if (!free(r)) continue;
        out.push({ ...r, y: b.deckY, block: b.id, plaza: bay > 1.5, seed: rng.int(1, 9999) });
        covered += w * d;
      }
    }
    return out;
  });
}

// 덱의 중심에서 to로 갈 때 덱을 벗어나는 자리(0..1). 1 m는 물려 둔다
function exitOf(d: PlanDeck, to: P2): number {
  const [u, v] = toLocal(d, to.x, to.z);
  const t = Math.min((d.w / 2 - 1) / (Math.abs(u) || 1e-6), (d.d / 2 - 1) / (Math.abs(v) || 1e-6));
  return Math.max(0, Math.min(1, t));
}

// 길 건너 이웃 블록의 덱을 잇는 다리. 블록 한 쌍에 하나
export function planDeckLinks(decks: readonly PlanDeck[], solid: readonly Rect[]): PlanLink[] {
  const pairs: { a: PlanDeck; b: PlanDeck; d: number }[] = [];
  decks.forEach((a, i) => {
    for (let j = i + 1; j < decks.length; j++) {
      const b = decks[j] as PlanDeck;
      if (a.block === b.block || Math.abs(a.y - b.y) > 9) continue;
      const d = Math.hypot(a.x - b.x, a.z - b.z);
      if (d < LINK_REACH + 20) pairs.push({ a, b, d });
    }
  });
  pairs.sort((p, q) => p.d - q.d);
  const seen = new Set<string>();
  const used = new Map<number, number>();
  const out: PlanLink[] = [];
  for (const { a, b, d } of pairs) {
    const key = `${Math.min(a.block, b.block)}_${Math.max(a.block, b.block)}`;
    if (seen.has(key) || d < 14 || d > LINK_REACH) continue;
    if ((used.get(a.block) ?? 0) >= 4 || (used.get(b.block) ?? 0) >= 4) continue;
    const w = a.plaza || b.plaza ? 9 : 5.5;
    const lane: Rect = {
      x: (a.x + b.x) / 2,
      z: (a.z + b.z) / 2,
      w: d,
      d: w,
      rot: Math.atan2(-(b.z - a.z), b.x - a.x),
    };
    if (solid.some((r) => rectsOverlap(r, lane))) continue;
    seen.add(key);
    used.set(a.block, (used.get(a.block) ?? 0) + 1);
    used.set(b.block, (used.get(b.block) ?? 0) + 1);
    // 난간이 덱을 가로지르지 않게 덱의 가장자리에서 끊는다
    const [s, e] = [exitOf(a, b), 1 - exitOf(b, a)];
    const at = (t: number, y: number): [number, number, number] => [
      a.x + (b.x - a.x) * t,
      y,
      a.z + (b.z - a.z) * t,
    ];
    if (e - s > 0.05) out.push({ a: at(s, a.y), b: at(e, b.y), w, seed: a.seed });
  }
  return out;
}
