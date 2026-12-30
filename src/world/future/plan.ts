import type { P2 } from './blocks';
import type { Rect } from './siting';

// plan.json: scripts/world/plan.ts가 굽고 워커와 future 층이 읽는다. three와 DOM 없이 돈다
export const PLAN_VERSION = 2;
export const PLAN_FILE = 'plan.json';

export type BlockKind = 'old' | 'tower' | 'deck' | 'keep' | 'green';
const KINDS: readonly BlockKind[] = ['old', 'tower', 'deck', 'keep', 'green'];

export const Role = { old: 0, gone: 1, deck: 2, keep: 3 } as const;

export interface PlanBlock {
  id: number;
  kind: BlockKind;
  seed: number;
  ring: P2[]; // 길과 보도를 뺀 땅. 기준점에서 잰 m, 위에서 볼 때 반시계
  low: number; // m, 해발. 땅의 가장 낮은 곳과 높은 곳
  high: number;
  height: number; // m, 가장 높은 타워의 목표 높이. 타워가 없으면 0
  deckY: number; // m, 해발. 덱 윗면. 덱이 없으면 0
  front: number; // m, 둘레에서 가장 넓은 길의 폭
}

export type ArcForm = 'bridge' | 'terrace' | 'ring' | 'spine' | 'spire';

export interface PlanTower extends Rect {
  name: string;
  block: number;
  seed: number;
  ground: number; // m, 해발. 발자국 안의 가장 낮은 땅
  height: number; // m
}

export interface PlanArc extends Rect {
  name: string;
  form: ArcForm;
  height: number; // m
  ground: number; // m, 해발
  feet: (Rect & { ground: number })[]; // 땅에 닿는 자리. 이 밖의 옛 건물은 아크 밑에 남는다
}

export interface PlanDeck extends Rect {
  y: number; // m, 해발. 윗면
  block: number;
  plaza: boolean;
  seed: number;
}

type Point3 = [x: number, y: number, z: number];

export interface PlanLink {
  a: Point3;
  b: Point3;
  w: number;
  seed: number;
}

export interface PlanTube {
  name: string; // 길 이름
  half: number; // m, 길 폭의 절반
  pts: number[]; // [x, y, z, …] 튜브의 축, 해발 m
}

export interface PlanStation {
  name: string;
  x: number;
  y: number;
  z: number;
  rot: number;
}

export interface PlanTile {
  roles: string; // 타일의 buildings 순서대로 Role 한 글자씩
  tops: number[]; // role이 deck인 건물 순서대로 maxTop(해발 m), 제한이 없으면 -1
}

export interface Plan {
  version: number;
  tiles: Record<string, PlanTile>;
  hashes: Record<string, string>; // 어느 타일에서 구웠는지(index.json의 hash)
  blocks: PlanBlock[];
  towers: PlanTower[];
  arcs: PlanArc[];
  decks: PlanDeck[];
  links: PlanLink[];
  tubes: PlanTube[];
  stations: PlanStation[];
}

interface PlanJson extends Omit<Plan, 'blocks'> {
  blocks: { k: number; s: number; r: number[]; v: number[] }[];
}

export function packPlan(plan: Plan): string {
  const blocks = plan.blocks.map((b): PlanJson['blocks'][number] => {
    let px = 0;
    let pz = 0;
    const r: number[] = [];
    for (const p of b.ring) {
      const x = Math.round(p.x * 10);
      const z = Math.round(p.z * 10);
      r.push(x - px, z - pz);
      [px, pz] = [x, z];
    }
    const v = [b.low, b.high, b.height, b.deckY, b.front].map((n) => Math.round(n * 10) / 10);
    return { k: KINDS.indexOf(b.kind), s: b.seed, r, v };
  });
  const round = (key: string, v: unknown): unknown => {
    if (typeof v !== 'number') return v;
    const q = key === 'rot' ? 1000 : 100;
    return Math.round(v * q) / q;
  };
  return JSON.stringify({ ...plan, blocks } satisfies PlanJson, round);
}

export function parsePlan(json: unknown): Plan {
  const src = json as PlanJson;
  if (src.version !== PLAN_VERSION) throw new Error(`world: unsupported plan ${src.version}`);
  const blocks = src.blocks.map((b, id): PlanBlock => {
    const ring: P2[] = [];
    let x = 0;
    let z = 0;
    for (let i = 0; i + 1 < b.r.length; i += 2) {
      x += b.r[i] as number;
      z += b.r[i + 1] as number;
      ring.push({ x: x / 10, z: z / 10 });
    }
    const [low = 0, high = 0, height = 0, deckY = 0, front = 0] = b.v;
    return { id, kind: KINDS[b.k] ?? 'old', seed: b.s, ring, low, high, height, deckY, front };
  });
  return { ...src, blocks };
}

export interface TileRoles {
  roles: Uint8Array;
  maxTop: Float32Array; // 해발 m, 제한이 없으면 Infinity
}

// 타일의 buildings 번호와 나란하다. plan에 없는 타일은 null이고, 그때는 모두 옛 건물이다
export function rolesOf(plan: Plan, tx: number, tz: number): TileRoles | null {
  const t = plan.tiles[`${tx}_${tz}`];
  if (!t) return null;
  const roles = Uint8Array.from(t.roles, Number);
  const maxTop = new Float32Array(roles.length).fill(Infinity);
  let k = 0;
  roles.forEach((r, i) => {
    if (r !== Role.deck) return;
    const top = t.tops[k++] ?? -1;
    if (top >= 0) maxTop[i] = top;
  });
  return { roles, maxTop };
}
