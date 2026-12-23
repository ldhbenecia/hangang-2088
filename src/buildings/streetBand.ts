import { highwaySamples } from '../city/layout';
import { GridHash } from '../city/spatial';
import { NEON } from '../core/palette';
import { createRng } from '../core/random';
import type { Layout } from '../city/types';
import { planBands } from './avenueBand';
import { roadHeight } from './roads';
import { Kit, METAL, glow, plain, type Spot } from './streetKit';
import type { NearItem } from './streetNear';
import { tree, treeAt } from './trees';

export interface Planter extends Spot {
  w: number; // m, 화단 폭
  wide: boolean; // 벤치를 둘 만큼 넓은 띠
  tree: boolean;
  seed: number;
}

const PITCH = 12; // m, 화단 하나와 쉼터 하나
const BED = 8.4; // m, 화단 길이
const MARGIN = 0.4; // m, 띠 가장자리에서 안쪽으로(옆 차로의 버스와 닿지 않게)
const DECK = 12; // m, 고가 아래에는 나무를 심지 않는다

const planCache = new WeakMap<Layout, Planter[]>();

export function planPlanters(L: Layout): Planter[] {
  let out = planCache.get(L);
  if (!out) {
    out = computePlanters(L);
    planCache.set(L, out);
  }
  return out;
}

function computePlanters(L: Layout): Planter[] {
  const decks = new GridHash(32);
  let n = 0;
  for (const h of L.highways)
    for (const { x, z } of highwaySamples(h, 8))
      decks.insert(n++, { minX: x - DECK, minZ: z - DECK, maxX: x + DECK, maxZ: z + DECK });
  const out: Planter[] = [];
  for (const b of planBands(L)) {
    const { a, b: e } = b.road;
    const len = Math.hypot(e.x - a.x, e.z - a.z);
    const ux = (e.x - a.x) / len;
    const uz = (e.z - a.z) / len;
    const rng = createRng(((b.road.id + 1) * 2654435761 + Math.round(b.s0) * 31 + b.side) >>> 0);
    const l = ((b.l0 + b.l1) / 2) * b.side;
    const room = b.l1 - b.l0 - 2 * MARGIN;
    const wide = room > 5;
    const count = Math.floor((b.s1 - b.s0) / PITCH);
    const first = (b.s0 + b.s1 - (count - 1) * PITCH) / 2;
    for (let i = 0; i < count; i++) {
      const s = first + i * PITCH;
      const x = a.x + ux * s - uz * l;
      const z = a.z + uz * s + ux * l;
      const under = decks.query({ minX: x, minZ: z, maxX: x, maxZ: z }).length > 0;
      out.push({
        x,
        y: roadHeight(b.road, x, z),
        z,
        yaw: b.side > 0 ? Math.atan2(-uz, ux) : Math.atan2(uz, -ux), // 로컬 -z가 차 차로 쪽
        w: wide ? 2.8 : Math.min(1.9, room),
        wide,
        tree: !under && (wide || i % 2 === 0),
        seed: rng.int(0, 1e9),
      });
    }
  }
  return out;
}

const STONE = plain(0x3a3c3b, 0.85);
const WOOD = plain(0x4a3826, 0.8);
const HEDGE = [0x1c2c18, 0x22341c, 0x182818] as const;
const BLOOM = [0x5a3440, 0x6a5c34, 0x443c58] as const;

export function planterBody(K: Kit, p: Planter): void {
  const rng = createRng(p.seed);
  K.box(0, -0.4, 0, BED, 0.82, p.w, STONE);
  K.box(0, 0.42, 0, BED - 0.4, 0.42, p.w - 0.4, plain(rng.pick(HEDGE), 0.95));
  if (!p.tree) return;
  const slot = { x: p.x, y: p.y + 0.3, z: p.z, rotY: p.yaw, kind: 'tree' as const, seed: p.seed };
  if (!p.wide) for (let k = 0; k < 40 && treeAt(slot).species !== 'ginkgo'; k++) slot.seed++; // 좁은 띠에는 폭이 좁은 은행나무만
  tree(K.g, slot, { base: false });
}

export function planterNear(K: Kit, p: Planter): void {
  const rng = createRng(p.seed ^ 0x2b1);
  for (const z of [-1, 1]) K.box(0, 0.38, (z * p.w) / 2, BED + 0.08, 0.07, 0.16, METAL); // 화단 테
  const bloom = plain(rng.pick(BLOOM), 0.9);
  for (let k = 0; k < 6; k++) {
    const x = -BED / 2 + 0.9 + k * 1.32 + rng.range(-0.2, 0.2);
    const r = rng.range(0.25, 0.42);
    K.post(
      x,
      0.8,
      rng.range(-0.25, 0.25) * p.w,
      r,
      r * 0.45,
      rng.range(0.2, 0.5),
      5,
      k % 2 ? bloom : plain(rng.pick(HEDGE), 0.95),
    );
  }
  const x = PITCH / 2;
  if (!p.wide) {
    K.post(x, 0, 0, 0.07, 0.06, 0.95, 6, METAL);
    K.post(x, 0.8, 0, 0.075, 0.07, 0.06, 6, glow(NEON.neonTeal.hex, 0.8)); // 볼라드 등
    return;
  }
  for (const z of [-0.55, 0.55]) {
    K.box(x, 0.42, z, 2, 0.07, 0.5, WOOD); // 등을 맞댄 벤치
    K.box(x, 0.1, z, 1.8, 0.03, 0.06, glow(NEON.windowWarm.hex, 0.7));
    for (const e of [-0.85, 0.85]) K.box(x + e, 0, z, 0.08, 0.42, 0.42, METAL);
  }
  K.box(x, 0.49, 0, 2, 0.45, 0.06, WOOD);
}

export const bandDetails = (planters: readonly Planter[]): NearItem[] =>
  planters.map((p) => ({
    x: p.x,
    y: p.y,
    z: p.z,
    yaw: p.yaw,
    emit: (g) => planterNear(new Kit(g, p), p),
  }));
