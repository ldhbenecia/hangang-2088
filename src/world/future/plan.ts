import type { P2 } from './blocks';
import type { Rect } from './siting';
import type { Hue } from './skin';

// plan.json: scripts/world/plan.ts가 굽고 워커와 future 층이 읽는다. three와 DOM 없이 돈다
export const PLAN_VERSION = 5;
export const PLAN_FILE = 'plan.json';
export const PLAN_URL = `${PLAN_FILE}?v=${PLAN_VERSION}`; // 브라우저에 남은 옛 형식을 읽지 않게 한다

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
  name: string; // 노선 이름
  hue: Hue;
  lift: number; // m, 길에서 튜브 축까지 가장 높은 곳
  pts: number[]; // [x, y, z, …] 튜브의 축, 해발 m
  posts: number[]; // [점 번호(소수), x, z, …] 기둥
}

export interface PlanStation {
  name: string;
  line: string; // 노선 이름
  hue: Hue;
  lift: number; // m, 길에서 튜브 축까지 가장 높은 곳
  x: number;
  y: number;
  z: number;
  rot: number;
  lifts: [number, number][]; // 역의 로컬 u, v
}

export interface PlanTile {
  roles: string; // 타일의 buildings 순서대로 Role 한 글자씩
  tops: number[]; // role이 deck인 건물 순서대로 maxTop(해발 m), 제한이 없으면 -1
}

// 한강 위에 비워 둔 자리. 아직 아무것도 세우지 않는다
export interface PlanPier extends Rect {
  name: string;
  y: number; // m, 해발. 수면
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
  piers: PlanPier[];
}

interface PlanJson extends Omit<Plan, 'blocks' | 'decks' | 'tubes'> {
  decks: number[]; // DECK_FIELDS개씩
  tubes: PlanTube[]; // pts는 dm, 앞 점과의 차이
  blocks: { k: number; s: number; r: number[]; v: number[] }[];
}

const DECK_FIELDS = 9;

// 덱이 수천 조각이라 열쇠 없이 늘어놓고 자리와 블록은 앞 조각과의 차이로 적는다
function packDecks(decks: readonly PlanDeck[]): number[] {
  let [x, z, block] = [0, 0, 0];
  return decks.flatMap((d) => {
    const [px, pz] = [Math.round(d.x * 10), Math.round(d.z * 10)];
    const row = [px - x, pz - z, Math.round(d.w * 10), Math.round(d.d * 10)];
    row.push(Math.round(d.rot * 1000), d.y, d.block - block, d.plaza ? 1 : 0, d.seed);
    [x, z, block] = [px, pz, d.block];
    return row;
  });
}

function parseDecks(v: readonly number[]): PlanDeck[] {
  const out: PlanDeck[] = [];
  let [x, z, block] = [0, 0, 0];
  for (let i = 0; i + DECK_FIELDS <= v.length; i += DECK_FIELDS) {
    const [dx = 0, dz = 0, w = 0, d = 0, rot = 0, y = 0, db = 0, plaza, seed = 0] = v.slice(
      i,
      i + 9,
    );
    [x, z, block] = [x + dx, z + dz, block + db];
    const size = { w: w / 10, d: d / 10, rot: rot / 1000 };
    out.push({ x: x / 10, z: z / 10, ...size, y, block, plaza: plaza === 1, seed });
  }
  return out;
}

const packLine = (pts: readonly number[]): number[] => {
  const q = pts.map((v) => Math.round(v * 10));
  return q.map((v, i) => v - (i < 3 ? 0 : (q[i - 3] as number)));
};
function parseLine(v: readonly number[]): number[] {
  const at = [0, 0, 0];
  return v.map((d, i) => (at[i % 3] = (at[i % 3] as number) + d) / 10);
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
  const decks = packDecks(plan.decks);
  const tubes = plan.tubes.map((t) => ({ ...t, pts: packLine(t.pts) }));
  const round = (key: string, v: unknown): unknown => {
    if (typeof v !== 'number') return v;
    const q = key === 'rot' ? 1000 : 100;
    return Math.round(v * q) / q;
  };
  return JSON.stringify({ ...plan, blocks, decks, tubes } satisfies PlanJson, round);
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
  const tubes = src.tubes.map((t) => ({ ...t, pts: parseLine(t.pts) }));
  return { ...src, blocks, decks: parseDecks(src.decks), tubes };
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
