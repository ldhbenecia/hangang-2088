import { createRng } from '../../core/random';
import {
  AreaKind,
  BuildingFlag,
  BuildingKind,
  PointKind,
  RoadKind,
  TILE_SIZE,
  UNIT,
  groundAt,
  project,
  type WorldTile,
} from '../format';
import type { WorldSubway } from '../format/subway';
import {
  extractBlocks,
  inRing,
  lotOf,
  ringArea,
  simplifyBlock,
  streetsOf,
  type P2,
  type RawBlock,
  type Street,
} from './blocks';
import { planLifts, planPosts, planSpineFeet, RoadField } from './posts';
import { ARC_SITES, centrePull, CROSSINGS, type ArcSite } from './places';
import {
  PLAN_VERSION,
  Role,
  type BlockKind,
  type Plan,
  type PlanArc,
  type PlanBlock,
  type PlanTower,
} from './plan';
import { isFront, planPiers, RIVER_TOWER, shoreOf, thin } from './riverside';
import {
  corners,
  nudgeFoot,
  rectsOverlap,
  ringHitsRect,
  segmentDistance,
  siteTowers,
  streetsNear,
  toWorld,
  type Obstacle,
  type Rect,
} from './siting';
import { planLines, planStations, type LineWorld } from './lines';
import { planDeckLinks, planDecks } from './waist';

export interface Lot {
  raw: RawBlock;
  ring: P2[];
  area: number;
  x: number;
  z: number;
}

export interface Facts {
  built: number; // 건물 바닥 넓이 / 땅 넓이
  mean: number; // m, 바닥 넓이로 무게를 준 높이
  top: number; // m
  plot: number; // m², 건물 한 채의 평균 바닥 넓이. 건물이 없으면 0
  kept: number; // 보존 건물의 바닥 몫
  heritage: number; // 땅에서 궁과 종묘 터, 녹지, 물이 차지하는 비율
  green: number;
  water: number;
  campus: number;
  rail: number; // 철길과 차량 기지
  road: number; // 둘레에서 가장 큰 길의 RoadKind
  station: number; // m, 가장 가까운 지하철 출구
  heritageAt: number; // m, 가장 가까운 궁이나 종묘
}

const GREEN = new Set<number>([
  AreaKind.park,
  AreaKind.forest,
  AreaKind.scrub,
  AreaKind.grass,
  AreaKind.garden,
  AreaKind.cemetery,
  AreaKind.rock,
  AreaKind.military, // 용산 기지처럼 돌려받아 숲이 된 땅
]);
const WATER = new Set<number>([AreaKind.water, AreaKind.river]);

const TOWER_AT = 0.66;
const DECK_AT = 0.36;
const DECK_REACH = 40; // m, 덱이 타워 블록에서 건너올 수 있는 길 폭
export const DECK_LIFT = 32; // m, 땅에서 덱 윗면까지의 최소 높이
const DECK_STEP = 8; // m, 이웃한 덱이 같은 높이로 만나도록 맞추는 칸
const DECK_BELLY = 5; // m, 덱 두께와 그 밑의 설비
const KEEP_NAMED = 45; // m, 이보다 높고 이름이 있는 건물은 헐지 않는다

export function heightCap(heritageAt: number): number {
  return 40 + Math.max(0, heritageAt - 40) * 0.9;
}

export function scoreOf(f: Facts, pull: number): number {
  const road = f.road <= RoadKind.primary ? 0.26 : f.road <= RoadKind.tertiary ? 0.15 : 0;
  const station = 0.16 * Math.max(0, 1 - f.station / 420);
  const tall = 0.34 * Math.min(1, f.mean / 45);
  const fine = f.mean < 11 && f.built > 0.4 ? 0.12 : 0; // 촘촘하고 낮은 골목은 남긴다
  return road + station + tall + pull - fine;
}

// 북촌, 서촌, 익선동: 궁 가까이의 낮고 작은 집들. 지붕이 내려다보이게 덱도 얹지 않는다
export const isHanokQuarter = (f: Facts): boolean =>
  f.plot > 0 &&
  ((f.heritageAt < 900 && f.plot < 190 && f.mean < 11.5) || (f.heritageAt < 420 && f.mean < 13));

export function kindOf(f: Facts, score: number, area: number): BlockKind {
  if (f.heritage > 0.25 || f.kept > 0.35) return 'keep';
  if (f.green + f.water > 0.5) return 'green';
  if (f.campus > 0.6 || isHanokQuarter(f)) return 'old';
  if (f.rail > 0.4) return 'deck'; // 철길 위는 덱으로만 덮는다
  if (score >= TOWER_AT && area > 1100 && heightCap(f.heritageAt) > 90) return 'tower';
  return score >= DECK_AT ? 'deck' : 'old';
}

export function towerHeight(score: number, cap: number, area: number, r: number): number {
  const t = Math.min(1, Math.max(0, (score - TOWER_AT) / 0.5));
  const slim = Math.min(1, 0.55 + area / 9000); // 좁은 땅에는 아주 높은 타워가 서지 못한다
  return Math.min(cap, Math.min(640, 170 + 680 * t) * slim * (0.72 + 0.5 * r));
}

function centroid(r: readonly P2[]): P2 {
  let [x, z, s] = [0, 0, 0];
  for (let i = 0; i < r.length; i++) {
    const a = r[i] as P2;
    const b = r[(i + 1) % r.length] as P2;
    const k = a.x * b.z - b.x * a.z;
    s += k;
    x += (a.x + b.x) * k;
    z += (a.z + b.z) * k;
  }
  return { x: x / (3 * s), z: z / (3 * s) };
}

export function lotsOf(streets: readonly Street[]): Lot[] {
  const out: Lot[] = [];
  for (const b of extractBlocks(streets)) {
    const raw = simplifyBlock(b, 1.2);
    const ring = lotOf(raw);
    if (ring) out.push({ raw, ring, area: -ringArea(ring), ...centroid(ring) });
  }
  return out.sort((a, b) => a.x - b.x || a.z - b.z);
}

const CELL = 64; // m

class RingIndex {
  private readonly cells = new Map<string, number[]>();
  constructor(private readonly rings: readonly (readonly P2[])[]) {
    rings.forEach((r, i) => {
      const xs = r.map((p) => p.x);
      const zs = r.map((p) => p.z);
      for (let cx = cell(Math.min(...xs)); cx <= cell(Math.max(...xs)); cx++) {
        for (let cz = cell(Math.min(...zs)); cz <= cell(Math.max(...zs)); cz++) {
          const list = this.cells.get(`${cx},${cz}`);
          if (list) list.push(i);
          else this.cells.set(`${cx},${cz}`, [i]);
        }
      }
    });
  }
  at(x: number, z: number): number[] {
    const list = this.cells.get(`${cell(x)},${cell(z)}`) ?? [];
    return list.filter((i) => inRing(this.rings[i] as P2[], x, z));
  }
}
const cell = (v: number): number => Math.floor(v / CELL);

interface House {
  tile: number;
  index: number;
  x: number;
  z: number;
  area: number;
  height: number;
  top: number; // m, 해발
  ring: P2[];
  firm: boolean;
  keep: boolean;
  named: boolean;
}

function housesOf(tiles: readonly WorldTile[], landmarks: ReadonlySet<number>): House[] {
  const out: House[] = [];
  tiles.forEach((t, tile) => {
    const B = t.buildings;
    for (let index = 0; index < B.count; index++) {
      const ring: P2[] = [];
      const r = B.rings[index] as number;
      const V = t.buildingRings.vertices;
      for (let v = V[r] as number; v < (V[r + 1] as number); v++) {
        ring.push({
          x: t.tx * TILE_SIZE + (t.buildingVertices.x[v] as number) * UNIT,
          z: t.tz * TILE_SIZE + (t.buildingVertices.z[v] as number) * UNIT,
        });
      }
      const area = Math.abs(ringArea(ring));
      if (ring.length < 3 || area < 1) continue;
      const height = (B.height[index] as number) / 10;
      const landmark = landmarks.has(B.id[index] as number);
      const keep =
        landmark || B.kind[index] === BuildingKind.traditional || isHeritage(B.flags[index]);
      const named = landmark || ((B.name[index] as number) > 0 && height >= KEEP_NAMED);
      out.push({
        tile,
        index,
        ...centroid(ring),
        area,
        height,
        top: (B.base[index] as number) * UNIT + height,
        ring,
        keep,
        named,
        firm: keep || named,
      });
    }
  });
  return out;
}

const isHeritage = (flags = 0): boolean => (flags & BuildingFlag.heritage) !== 0;

function factsOf(tiles: readonly WorldTile[], lots: readonly Lot[], inLot: House[][]): Facts[] {
  const rings: P2[][] = [];
  const holes: P2[][][] = []; // 둔치 공원처럼 섬을 두르는 터는 가운데가 뚫려 있다
  const kinds: number[] = [];
  const exits: P2[] = [];
  const old: P2[] = [];
  for (const t of tiles) {
    const ox = t.tx * TILE_SIZE;
    const oz = t.tz * TILE_SIZE;
    for (let i = 0; i < t.areas.count; i++) {
      const first = t.areas.rings[i] as number;
      const parts: P2[][] = [];
      for (let r = first; r < (t.areas.rings[i + 1] as number); r++) {
        const part: P2[] = [];
        const V = t.areaRings.vertices;
        for (let v = V[r] as number; v < (V[r + 1] as number); v++)
          part.push({
            x: ox + (t.areaVertices.x[v] as number) * UNIT,
            z: oz + (t.areaVertices.z[v] as number) * UNIT,
          });
        parts.push(part);
      }
      const [ring = [], ...inner] = parts;
      holes.push(inner);
      rings.push(ring);
      kinds.push(t.areas.kind[i] as number);
      if (t.areas.kind[i] === AreaKind.heritage && Math.abs(ringArea(ring)) > 2000)
        old.push(...dense(ring));
    }
    for (let i = 0; i < t.points.count; i++) {
      if (t.points.kind[i] === PointKind.subwayEntrance)
        exits.push({
          x: ox + (t.points.x[i] as number) * UNIT,
          z: oz + (t.points.z[i] as number) * UNIT,
        });
    }
  }
  const index = new RingIndex(rings);
  const nearest = (list: readonly P2[], x: number, z: number): number =>
    list.reduce((d, p) => Math.min(d, Math.hypot(p.x - x, p.z - z)), 5000);
  return lots.map((lot, i) => {
    const houses = inLot[i] as House[];
    const floor = houses.reduce((s, h) => s + h.area, 0);
    const share = { heritage: 0, green: 0, water: 0, campus: 0, rail: 0 };
    const samples = samplesIn(lot.ring);
    for (const p of samples) {
      const at = new Set(
        index
          .at(p.x, p.z)
          .filter((k) => !holes[k]?.some((h) => inRing(h, p.x, p.z)))
          .map((k) => kinds[k] as number),
      );
      if (at.has(AreaKind.heritage)) share.heritage += 1 / samples.length;
      if ([...at].some((k) => WATER.has(k))) share.water += 1 / samples.length;
      else if ([...at].some((k) => GREEN.has(k))) share.green += 1 / samples.length;
      if (at.has(AreaKind.railway)) share.rail += 1 / samples.length;
      if (at.has(AreaKind.campus)) share.campus += 1 / samples.length;
    }
    return {
      ...share,
      built: Math.min(1, floor / lot.area),
      mean: floor > 0 ? houses.reduce((s, h) => s + h.area * h.height, 0) / floor : 0,
      plot: houses.length > 0 ? floor / houses.length : 0,
      top: Math.max(0, ...houses.map((h) => h.height)),
      kept: floor > 0 ? houses.reduce((s, h) => s + (h.keep ? h.area : 0), 0) / floor : 0,
      road: Math.min(...lot.raw.kinds),
      station: nearest(exits, lot.x, lot.z),
      heritageAt: nearest(old, lot.x, lot.z),
    };
  });
}

function dense(ring: readonly P2[]): P2[] {
  return ring.flatMap((a, i) => {
    const b = ring[(i + 1) % ring.length] as P2;
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 25));
    return Array.from({ length: n }, (_, k) => ({
      x: a.x + ((b.x - a.x) * k) / n,
      z: a.z + ((b.z - a.z) * k) / n,
    }));
  });
}

function samplesIn(ring: readonly P2[]): P2[] {
  const xs = ring.map((p) => p.x);
  const zs = ring.map((p) => p.z);
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  const out: P2[] = [];
  for (let i = 0; i < 12; i++) {
    for (let j = 0; j < 12; j++) {
      const p = { x: x0 + ((x1 - x0) * (i + 0.5)) / 12, z: z0 + ((z1 - z0) * (j + 0.5)) / 12 };
      if (inRing(ring, p.x, p.z)) out.push(p);
    }
  }
  return out.length > 0 ? out : [ring[0] as P2];
}

const gapTo = (from: readonly P2[], ring: readonly P2[]): number =>
  Math.min(
    ...from.map((p) =>
      Math.min(...ring.map((a, i) => segmentDistance(p, a, ring[(i + 1) % ring.length] as P2))),
    ),
  );

export const lotGap = (a: readonly P2[], b: readonly P2[]): number =>
  Math.min(gapTo(a, b), gapTo(b, a));

function footOf(form: ArcSite['form'], r: Rect): Rect[] {
  const at = (u: number, v: number, w: number, d: number): Rect => ({
    ...toWorld(r, u, v),
    w,
    d,
    rot: r.rot,
  });
  if (form === 'spire') return []; // N서울타워를 두르고 서므로 땅을 비우지 않는다
  if (form === 'spine' || form === 'terrace') return [at(0, 0, r.w, r.d)];
  if (form === 'bridge') return [-1, 1].map((s) => at(0, (s * (r.d - 40)) / 2, r.w, 40));
  return [0, 1, 2].map((k) => {
    const a = (k / 3) * Math.PI * 2 + 0.5;
    return at((Math.cos(a) * (r.w - 40)) / 2, (Math.sin(a) * (r.d - 40)) / 2, 36, 36);
  });
}

function placeArc(
  site: ArcSite,
  streets: readonly Street[],
  obstacles: readonly Obstacle[],
): Omit<PlanArc, 'ground' | 'feet'> & { feet: Rect[] } {
  const a = project(...site.at);
  const b = site.to ? project(...site.to) : a;
  const c = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
  let axis = { a, b };
  if (!site.to) {
    const main = streetsNear(streets, c.x, c.z, 260).filter((s) => s.kind <= RoadKind.secondary);
    main.sort((p, q) => p.d - q.d);
    if (main[0]) axis = main[0];
  }
  const rot = Math.atan2(-(axis.b.z - axis.a.z), axis.b.x - axis.a.x);
  const w = site.to ? Math.hypot(b.x - a.x, b.z - a.z) : site.w;
  const r = { ...c, w, d: site.d, rot };
  const feet = footOf(site.form, r);
  return {
    ...r,
    name: site.name,
    form: site.form,
    height: site.height,
    feet:
      site.form === 'ring' || site.form === 'bridge'
        ? feet.flatMap((f) => nudgeFoot(f, streets, obstacles, 60) ?? [])
        : feet,
  };
}

// 들인 땅의 변에 가장 가까운 길의 폭 절반
function widthAt(raw: RawBlock, a: P2, b: P2): number {
  const m = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
  let best = Infinity;
  let half = 0;
  raw.ring.forEach((p, i) => {
    const d = segmentDistance(m, p, raw.ring[(i + 1) % raw.ring.length] as P2) - (raw.half[i] ?? 0);
    if (d < best) [best, half] = [d, raw.half[i] ?? 0];
  });
  return half;
}

// 지어낸 건물에는 기업 이름 대신 앞길의 이름을 붙인다
function nameTowers(towers: PlanTower[], streets: readonly Street[]): void {
  const count = new Map<string, number>();
  for (const t of towers) {
    const near = streetsNear(streets, t.x, t.z, 160).filter((s) => s.name);
    const rank = (s: { kind: number; d: number }): number => s.d + s.kind * 12;
    near.sort((p, q) => rank(p) - rank(q));
    const road = near[0]?.name ?? '도심';
    const n = (count.get(road) ?? 0) + 1;
    count.set(road, n);
    t.name = `${road} 타워 ${n}`;
  }
}

const TUBE_BELLY = 7; // m, 튜브의 축에서 밑의 구조와 여유까지
const OLD_AWAY = 16; // m, 보존 건물에서 튜브까지

// 튜브가 지날 하늘: 타워와 높은 건물, 궁의 위를 막는다
function skyOver(
  tiles: ReadonlyMap<string, WorldTile>,
  ground: LineWorld['ground'],
  field: RoadField,
  houses: readonly House[],
  palace: readonly P2[][],
  solid: readonly Rect[],
): LineWorld {
  const by = new Map<string, House[]>();
  for (const h of houses) {
    if (h.height < 24 && !h.keep) continue;
    const key = `${cell(h.x)},${cell(h.z)}`;
    by.set(key, [...(by.get(key) ?? []), h]);
  }
  const yard = new RingIndex(palace);
  return {
    covers: (p) => tiles.has(`${Math.floor(p.x / TILE_SIZE)}_${Math.floor(p.z / TILE_SIZE)}`),
    ground,
    street: (p) => field.onStreet(p, 4),
    blocked(r, y) {
      if (yard.at(r.x, r.z).length > 0) return true;
      const far = (r.w + r.d) / 2 + 160;
      if (solid.some((q) => Math.hypot(q.x - r.x, q.z - r.z) < far && rectsOverlap(q, r)))
        return true;
      const span = r.w / 2 + 70; // m, 건물의 중심에서 벽까지는 70 m로 본다
      for (let cx = cell(r.x - span); cx <= cell(r.x + span); cx++)
        for (let cz = cell(r.z - span); cz <= cell(r.z + span); cz++)
          for (const h of by.get(`${cx},${cz}`) ?? []) {
            if (
              h.keep &&
              ringHitsRect(h.ring, { ...r, w: r.w + 2 * OLD_AWAY, d: r.d + 2 * OLD_AWAY })
            )
              return true;
            if (h.top > y - TUBE_BELLY && ringHitsRect(h.ring, r)) return true;
          }
      return false;
    },
  };
}

const hash2 = (x: number, z: number): number =>
  (Math.imul(Math.round(x), 73856093) ^ Math.imul(Math.round(z), 19349663)) >>> 0;

export function makePlan(
  tiles: readonly WorldTile[],
  landmarks: ReadonlySet<number> = new Set(),
  subway: WorldSubway = { stations: [], lines: [] },
): Plan {
  const streets = streetsOf(tiles);
  const roads = streetsOf(tiles, CROSSINGS);
  const lots = lotsOf(streets);
  const index = new RingIndex(lots.map((l) => l.raw.ring));
  const inLot: House[][] = lots.map(() => []);
  const blockOf = new Map<House, number>();
  const houses = housesOf(tiles, landmarks);
  for (const h of houses) {
    // 블록 안에 따로 떨어진 길이 만든 블록이 또 있으면 작은 쪽이 임자다
    const hits = index.at(h.x, h.z);
    if (hits.length === 0) continue;
    const i = hits.reduce((p, q) => ((lots[q] as Lot).area < (lots[p] as Lot).area ? q : p));
    inLot[i]?.push(h);
    blockOf.set(h, i);
  }
  const shore = shoreOf(tiles);
  const facts = factsOf(tiles, lots, inLot);
  const scores = lots.map((l, i) => scoreOf(facts[i] as Facts, centrePull(l.x, l.z)));
  const kinds = lots.map((l, i) => kindOf(facts[i] as Facts, scores[i] as number, l.area));
  const byKey = new Map(tiles.map((t) => [`${t.tx}_${t.tz}`, t]));
  const ground = (x: number, z: number): number => {
    const tx = Math.floor(x / TILE_SIZE);
    const tz = Math.floor(z / TILE_SIZE);
    const t = byKey.get(`${tx}_${tz}`);
    return t ? groundAt(t.ground, x - tx * TILE_SIZE, z - tz * TILE_SIZE) : 0;
  };
  const lowest = (r: Rect): number =>
    Math.min(ground(r.x, r.z), ...corners(r).map((p) => ground(p.x, p.z)));
  const arcs = ARC_SITES.filter((site) => {
    const p = project(...site.at);
    return byKey.has(`${Math.floor(p.x / TILE_SIZE)}_${Math.floor(p.z / TILE_SIZE)}`);
  }).map((site): PlanArc => {
    const a = placeArc(site, roads, houses);
    return {
      ...a,
      ground: lowest(a),
      feet: a.feet.map((f) => ({ ...f, ground: lowest(f) })),
    };
  });
  const towers: PlanTower[] = [];
  lots.forEach((l, i) => {
    if (kinds[i] !== 'tower') return;
    const rng = createRng(hash2(l.x, l.z));
    const f = facts[i] as Facts;
    const height = towerHeight(scores[i] as number, heightCap(f.heritageAt), l.area, rng.next());
    const sites = siteTowers(
      l.ring,
      l.ring.map((p, k) => 2 * widthAt(l.raw, p, l.ring[(k + 1) % l.ring.length] as P2)),
      Math.min(5, 1 + Math.floor(l.area / 5200)),
      arcs,
      inLot[i] as House[],
      rng,
    );
    if (sites.length === 0) kinds[i] = 'deck';
    sites.forEach((r, k) => {
      const h = height * (k === 0 ? 1 : rng.range(0.42, 0.8));
      towers.push({
        ...r,
        name: '',
        block: i,
        seed: rng.int(1, 1e9),
        ground: lowest(r),
        height: Math.max(70, Math.min(h, Math.min(r.w, r.d) * 16)),
      });
    });
  });
  const land = (x: number, z: number): number[] =>
    index.at(x, z).filter((i) => kinds[i] !== 'green');
  const front: PlanTower[] = [];
  lots.forEach((l, i) => {
    const f = facts[i] as Facts;
    const open = kinds[i] === 'old' || kinds[i] === 'deck';
    if (!open || l.area < 1100 || f.campus > 0.6 || f.rail > 0.4 || isHanokQuarter(f)) return;
    if (shore.points.length === 0 || !isFront(shore, l.ring, i, land)) return;
    const rng = createRng(hash2(l.x, l.z));
    const widths = l.ring.map(
      (p, k) => 2 * widthAt(l.raw, p, l.ring[(k + 1) % l.ring.length] as P2),
    );
    const sites = siteTowers(l.ring, widths, 9, arcs, inLot[i] as House[], rng);
    const free = thin(sites, shore, [...towers, ...front]);
    if (free.length > 0) kinds[i] = 'tower';
    for (const r of free) {
      const height = Math.min(
        rng.range(RIVER_TOWER.low, RIVER_TOWER.high),
        Math.min(r.w, r.d) * 13,
      );
      front.push({ ...r, name: '', block: i, seed: rng.int(1, 1e9), ground: lowest(r), height });
    }
  });
  towers.push(...front);
  nameTowers(towers, streets);
  const high = lots.filter((_, i) => kinds[i] === 'tower');
  lots.forEach((l, i) => {
    if (kinds[i] !== 'deck') return;
    const near = high.some(
      (t) =>
        Math.hypot(t.x - l.x, t.z - l.z) < 100 + Math.sqrt(t.area) + Math.sqrt(l.area) &&
        lotGap(t.ring, l.ring) < DECK_REACH,
    );
    if (!near) kinds[i] = 'old';
  });
  const blocks = lots.map((l, i): PlanBlock => {
    const kind = kinds[i] as BlockKind;
    const levels = l.ring.map((p) => ground(p.x, p.z));
    const top = Math.max(...levels);
    const lifted = kind === 'deck' || kind === 'tower';
    return {
      id: i,
      kind,
      seed: hash2(l.x, l.z),
      ring: l.ring,
      low: Math.min(...levels),
      high: top,
      height: Math.max(0, ...towers.filter((t) => t.block === i).map((t) => t.height)),
      deckY: lifted ? Math.ceil((top + DECK_LIFT) / DECK_STEP) * DECK_STEP : 0,
      front: 2 * Math.max(...l.raw.half),
    };
  });

  const roles = tiles.map((t) => new Uint8Array(t.buildings.count));
  const tops = tiles.map(() => new Map<number, number>());
  const cleared = [...towers, ...arcs.flatMap((a) => a.feet)];
  for (const h of houses) {
    const b = blocks[blockOf.get(h) ?? -1];
    const mine = roles[h.tile] as Uint8Array;
    const hit = cleared.some(
      (r) => Math.hypot(r.x - h.x, r.z - h.z) < r.w + r.d + 200 && ringHitsRect(h.ring, r),
    );
    if (h.keep || b?.kind === 'keep') mine[h.index] = Role.keep;
    else if (hit) mine[h.index] = Role.gone;
    else if (!b || h.named) mine[h.index] = Role.old;
    else if (b.kind === 'tower' || b.kind === 'deck') {
      mine[h.index] = Role.deck;
      const limit = b.deckY - DECK_BELLY;
      const base = ((tiles[h.tile] as WorldTile).buildings.base[h.index] as number) * UNIT;
      tops[h.tile]?.set(h.index, base + h.height < limit ? limit : -1);
    }
  }
  const solid = [...towers, ...arcs.flatMap((a) => a.feet)];
  const widths = lots.map((l) =>
    l.ring.map((p, k) => 2 * widthAt(l.raw, p, l.ring[(k + 1) % l.ring.length] as P2)),
  );
  const standing = inLot.map((list) =>
    list.filter((h) => (roles[h.tile] as Uint8Array)[h.index] !== Role.gone),
  );
  const kept = houses.filter((h) => h.keep);
  const decks = planDecks(blocks, widths, standing, kept, solid);
  const links = planDeckLinks(decks, solid);
  const field = new RoadField(tiles);
  const lanes = links.map((l): Rect => {
    const [dx, dz] = [l.b[0] - l.a[0], l.b[2] - l.a[2]];
    const [x, z] = [(l.a[0] + l.b[0]) / 2, (l.a[2] + l.b[2]) / 2];
    return { x, z, w: Math.hypot(dx, dz), d: l.w, rot: Math.atan2(-dz, dx) };
  });
  const obstacles = { rects: [...solid, ...decks, ...lanes], rings: standing.flat() };
  const stood = arcs.map((a) =>
    a.form === 'spine'
      ? { ...a, feet: planSpineFeet(a, field).map((f) => ({ ...f, ground: lowest(f) })) }
      : a,
  );
  const sky = skyOver(
    byKey,
    ground,
    field,
    standing.flat(),
    lots.filter((_, k) => kinds[k] === 'keep').map((l) => l.ring),
    [
      ...towers,
      ...arcs.flatMap((a) => (a.form === 'terrace' ? [a] : a.form === 'spine' ? [] : a.feet)),
    ],
  );
  const lines = planLines(subway, sky);
  const tubes = lines.map(({ tube }) => ({ ...tube, posts: planPosts(tube, field, obstacles) }));
  const stations = planStations(lines, sky).map((s) => ({
    ...s,
    lifts: planLifts(s, field, obstacles),
  }));
  return {
    version: PLAN_VERSION,
    hashes: {},
    tiles: Object.fromEntries(
      tiles.map((t, k) => [
        `${t.tx}_${t.tz}`,
        {
          roles: (roles[k] as Uint8Array).join(''),
          tops: [...(tops[k] as Map<number, number>)].sort((p, q) => p[0] - q[0]).map((e) => e[1]),
        },
      ]),
    ),
    blocks,
    towers,
    arcs: stood,
    decks,
    links,
    tubes,
    stations,
    piers: planPiers(shore, ground),
  };
}
