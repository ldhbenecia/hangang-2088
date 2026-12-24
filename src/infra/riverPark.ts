import {
  EMBANK_SLOPE,
  HALF_X,
  RIVER,
  isNorthOfRiver,
  onBridge,
  parkWidthAt,
  riverCenterDistance,
  riverFrame,
  riverWidthAt,
  surfaceHeight,
  zoneById,
  type Layout,
} from '../city/layout';
import { bankPoint } from '../city/river';
import { createRng } from '../core/random';
import type { InfraColors } from './colors';
import { add, scale, sub, type MeshData, type RGB, type V3 } from './mesh';
import type { InfraParts } from './parts';
import { riverSites } from './riverworks';

type ParkItemKind = 'mat' | 'tent' | 'kiosk' | 'gym' | 'lamp';

export interface ParkItem {
  kind: ParkItemKind;
  at: number; // 강 중심선의 x 매개변수(월드 x와 다르다)
  side: -1 | 1;
  p: V3; // 바닥 중심, y는 둔치
  along: V3; // 강 방향 수평 단위 벡터
  out: V3; // 물 쪽 수평 단위 벡터
  size: number;
  tone: number; // 0..1, 색 고르기용
}

export type GreenKind = 'tree' | 'shade' | 'stand' | 'rack';

// 멀리서도 공원으로 읽히게 하는 큰 것들. 산책로를 기준으로 놓는다
export interface ParkGreen {
  kind: GreenKind;
  p: V3;
  along: V3;
  out: V3;
  size: number;
  tone: number;
}

interface ParkPath {
  kind: 'bike' | 'walk';
  pts: V3[]; // 둔치 위 중심선, 끊긴 곳에서 새 경로
  width: number;
}

interface ParkPlan {
  paths: ParkPath[];
  levees: V3[][]; // 제방 위 길의 중심선, y = 0. 둔치 계단이 여기에 닿는다
  items: ParkItem[];
  greens: ParkGreen[];
}

export const PARK_HUBS = ['yeouido', 'apt-banpo', 'seongsu', 'apt-jamsil'] as const; // 여의도·반포·뚝섬·잠실 한강공원
const HUB_SPAN = 260; // m, 중심에서 이 거리까지 붐빔이 줄어든다
const STEP = 8; // m, 강 방향 샘플 간격
const LAMP_EVERY = 4; // 샘플, 32 m
const BIKE_AT = 0.42; // 둔치 폭 비율, 제방 쪽에서
const WALK_AT = 0.72;
const BIKE_W = 3.2;
const WALK_W = 2.2;
export const LEVEE = { back: 2.2, w: 2.4 } as const; // m, 제방 끝에서 길 중심까지와 폭
const PARK = RIVER.parkY;
const STALL_HALF = 4.3; // m, 둔치 가운데 선 포장마차의 의자 끝에서 자전거 도로 중심까지
const STALL_CLEAR = 5; // m, 포장마차 중심에서 돗자리와 텐트까지
const KIOSK_FRONT = 5; // m, 매점 중심에서 물 쪽 마당 끝까지
const YARD_GAP = 14; // m, 매점과 운동 기구 사이

// 제방에서 자전거 도로 중심까지. 포장마차(slots.ts)는 둔치 폭의 절반에 서므로 그 앞을 지나가게 한다
const bikeAt = (pw: number): number =>
  Math.min(pw * BIKE_AT + EMBANK_SLOPE * 0.5, pw * 0.5 - STALL_HALF);

interface Hub {
  x: number;
  side: -1 | 1;
}

function hubs(): Hub[] {
  return PARK_HUBS.map((id) => {
    const z = zoneById(id);
    const n = z.polygon.length;
    const x = z.polygon.reduce((acc, p) => acc + p.x, 0) / n;
    const cz = z.polygon.reduce((acc, p) => acc + p.z, 0) / n;
    return { x, side: isNorthOfRiver(x, cz) ? -1 : 1 };
  });
}

export function parkBusy(x: number, side: -1 | 1, hs: readonly Hub[] = hubs()): number {
  let w = 0;
  for (const h of hs) {
    if (h.side !== side) continue;
    w = Math.max(w, 1 - Math.abs(x - h.x) / HUB_SPAN);
  }
  return Math.max(0, w);
}

// 제방에서 q m 안쪽 둔치 점
function inward(x: number, side: -1 | 1, q: number): V3 {
  const f = riverFrame(x);
  const k = side * (riverWidthAt(x) / 2 - q);
  return [f.p.x + f.south.x * k, PARK, f.p.z + f.south.z * k];
}

const isLeisure = (i: ParkItem): boolean => i.kind === 'mat' || i.kind === 'tent';

// o를 중심으로 강 방향 a, 물 방향 d 안에 드는지
function within(o: Pick<ParkItem, 'p' | 'along' | 'out'>, p: V3, a: number, d: number): boolean {
  const v = sub(p, o.p);
  return Math.abs(dotH(v, o.along)) < a && Math.abs(dotH(v, o.out)) < d;
}

const FOOT: Record<GreenKind, readonly [number, number]> = {
  tree: [0.3, 0.3],
  shade: [2.7, 1.8],
  stand: [7, 1.5],
  rack: [2.1, 0.4],
}; // m, 강 방향과 물 방향으로 바닥을 차지하는 절반

// 나무, 그늘막, 앉음 계단, 거치대에서 r m 안인지. 사람과 로봇이 비켜 서는 데 쓴다
export const onGreen = (greens: readonly ParkGreen[], p: V3, r: number): boolean =>
  greens.some((g) => within(g, p, FOOT[g.kind][0] + r, FOOT[g.kind][1] + r));

// 매점의 물 쪽 간판을 가리는 자리
const inFront = (k: ParkItem, p: V3, r: number): boolean =>
  dotH(sub(p, k.p), k.out) > 0 && within(k, p, 5 + r, 17);

const isYard = (k: ParkItemKind): boolean => k === 'kiosk' || k === 'gym';

const flat = (p: V3): boolean => Math.abs(surfaceHeight(p[0], p[2]) - PARK) < 0.01;

const planCache = new WeakMap<object, ParkPlan>();

// infra와 neon(역 간판)이 같이 부르므로 layout마다 한 번만 계산한다. 결과를 고치지 않는다
export function planRiverPark(L: Pick<Layout, 'bridges' | 'landmarks' | 'slots'>): ParkPlan {
  let plan = planCache.get(L);
  if (!plan) planCache.set(L, (plan = computeRiverPark(L)));
  return plan;
}

function computeRiverPark(L: Pick<Layout, 'bridges' | 'landmarks' | 'slots'>): ParkPlan {
  const rng = createRng(0x9a2c);
  const hs = hubs();
  const piers = riverSites(L as Layout).map((s) => s.edge);
  const paths: ParkPath[] = [];
  const levees: V3[][] = [];
  const items: ParkItem[] = [];
  const nearPier = (p: V3): boolean => piers.some((e) => Math.hypot(e[0] - p[0], e[2] - p[2]) < 24);
  const clear = (p: V3): boolean =>
    flat(p) && !onBridge(L.bridges, { x: p[0], z: p[2] }, 4) && !nearPier(p);

  for (const side of [-1, 1] as const) {
    let bike: V3[] = [];
    let walk: V3[] = [];
    const close = (): void => {
      if (bike.length > 1) paths.push({ kind: 'bike', pts: bike, width: BIKE_W });
      if (walk.length > 1) paths.push({ kind: 'walk', pts: walk, width: WALK_W });
      bike = [];
      walk = [];
    };
    let top: V3[] = [];
    for (let x = -HALF_X + 40; x <= HALF_X - 40; x += STEP) {
      const [px, , pz] = inward(x, side, -LEVEE.back);
      const ok =
        Math.abs(surfaceHeight(px, pz)) < 0.05 && !onBridge(L.bridges, { x: px, z: pz }, 3);
      if (ok) top.push([px, 0, pz]);
      if (ok && x + STEP <= HALF_X - 40) continue;
      if (top.length > 1) levees.push(top);
      top = [];
    }
    let i = 0;
    let lastKiosk = -1e9;
    const served = new Set<Hub>(); // 거점마다 편의점 하나, 막히면 다음 샘플에서 다시
    for (let x = -HALF_X + 40; x <= HALF_X - 40; x += STEP, i++) {
      const pw = parkWidthAt(x);
      const bank = bankPoint(x, side, -bikeAt(pw)); // 포장마차와 같은 기준선이라야 굽이에서도 간격이 맞는다
      const b: V3 = [bank.x, PARK, bank.z];
      const w = inward(x, side, pw * WALK_AT + EMBANK_SLOPE * 0.5);
      const edge = inward(x, side, EMBANK_SLOPE + 1);
      const shore = inward(x, side, pw - 1);
      if (!flat(b) || !flat(w) || !flat(edge) || !flat(shore)) {
        close();
        continue;
      }
      bike.push(b);
      walk.push(w);

      const f = riverFrame(x);
      const along: V3 = [f.along.x, 0, f.along.z];
      const out: V3 = [-f.south.x * side, 0, -f.south.z * side];
      const put = (kind: ParkItemKind, q: number, a: number, size: number): boolean => {
        const base = inward(x, side, q);
        const p = add(base, scale(along, a));
        if (!clear(p)) return false;
        const tone = rng.next(); // 버리는 자리에서도 뽑아 뒤 소품의 난수가 밀리지 않게 한다
        const apart = (o: ParkItem): boolean => Math.hypot(o.p[0] - p[0], o.p[2] - p[2]) > YARD_GAP;
        if (isYard(kind) && !items.filter((o) => isYard(o.kind)).every(apart)) return false;
        items.push({ kind, at: x, side, p, along, out, size, tone });
        return true;
      };
      const busy = parkBusy(x, side, hs);

      if (i % LAMP_EVERY === 0)
        put('lamp', pw * WALK_AT + EMBANK_SLOPE * 0.5 - WALK_W / 2 - 0.6, 0, 1);

      const lawn = (lo: number, hi: number): number => rng.range(pw * lo + EMBANK_SLOPE, pw * hi);
      if (rng.next() < 0.04 + busy * 0.9) {
        const n = 1 + Math.floor(rng.range(0, 1 + busy * 3));
        const q0 =
          rng.next() < 0.65 ? lawn(WALK_AT + 0.08, 0.95) : lawn(BIKE_AT + 0.08, WALK_AT - 0.08);
        for (let k = 0; k < n; k++)
          put('mat', q0 + rng.range(-2, 2), rng.range(-3, 3), rng.range(1.6, 2.4));
        if (rng.next() < 0.15 + busy * 0.45)
          put('tent', q0 + rng.range(-2.5, 2.5), rng.range(-3.5, 3.5), rng.range(1.6, 2.4));
      }

      const yard = (): number => rng.range(EMBANK_SLOPE + 2, bikeAt(pw) - BIKE_W / 2 - KIOSK_FRONT);
      const hub = hs.find((h) => h.side === side && !served.has(h) && x >= h.x - STEP / 2);
      if (hub || (x - lastKiosk > 700 && rng.next() < 0.02)) {
        if (put('kiosk', yard(), 0, 1)) {
          lastKiosk = x;
          if (hub) served.add(hub);
        }
      }
      if (rng.next() < 0.004 + busy * 0.05) put('gym', yard(), 0, 1);
    }
    close();
  }
  const stalls = L.slots.filter((s) => s.kind === 'pojangmacha');
  const onStall = (i: ParkItem): boolean =>
    isLeisure(i) && stalls.some((s) => Math.hypot(s.x - i.p[0], s.z - i.p[2]) < STALL_CLEAR);
  const kept = items.filter((i) => !onStall(i));
  for (const path of paths) if (path.kind === 'bike') kept.push(...bikeLamps(path, kept, clear));
  const greens = planGreens(paths, kept, stalls, clear, hs);
  const stands = greens.filter((g) => g.kind === 'stand');
  const underStand = (i: ParkItem): boolean =>
    isLeisure(i) && stands.some((g) => within(g, i.p, REACH.stand + 1.4, 3.4));
  return { paths, levees, items: kept.filter((i) => !underStand(i)), greens };
}

const ROW_BACK = { walk: 4.6, bike: 3.9 } as const; // m, 길 중심에서 제방 쪽 가로수 줄까지. 산책로는 벤치(2 m) 뒤
const ROW_EVERY = { walk: [14, 6], bike: [6, 2] } as const; // 길의 점(8 m), 한적한 곳과 거점
const HUB = 0.15; // parkBusy가 이보다 크면 거점으로 보고 촘촘히 채운다
const STAIR_AT = 6; // buildings/riverPlan.ts의 제방 계단 통로: 14점마다 여섯째 점
const REACH: Record<GreenKind, number> = { tree: 0.4, shade: 3.4, stand: 7.5, rack: 2.2 }; // m, 바닥을 차지하는 반경
const ITEM_R: Record<ParkItemKind, number> = { lamp: 2.2, mat: 1.4, tent: 2, kiosk: 6.5, gym: 5 };

// 길의 점마다 강 방향과 물 쪽
function heading(path: ParkPath, i: number): { along: V3; water: V3 } {
  const p = path.pts[i] as V3;
  const [a, b] = i + 1 < path.pts.length ? [p, path.pts[i + 1] as V3] : [path.pts[i - 1] as V3, p];
  const l = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1;
  const along: V3 = [(b[0] - a[0]) / l, 0, (b[2] - a[2]) / l];
  const n: V3 = [-along[2], 0, along[0]];
  const far = (k: number): number =>
    Math.abs(riverCenterDistance(p[0] + n[0] * k, p[2] + n[2] * k));
  return { along, water: far(1) < far(-1) ? n : scale(n, -1) };
}

// 자전거 도로의 제방 쪽 가로등, 64 m마다
function bikeLamps(
  path: ParkPath,
  items: readonly ParkItem[],
  clear: (p: V3) => boolean,
): ParkItem[] {
  return path.pts.flatMap((q, i): ParkItem[] => {
    if (i % 8 !== 3) return [];
    const { along, water } = heading(path, i);
    const p = add(q, scale(water, -BIKE_W / 2 - 0.7));
    const near = (o: ParkItem): boolean =>
      Math.hypot(o.p[0] - p[0], o.p[2] - p[2]) < ITEM_R[o.kind] + 0.5;
    if (!clear(p) || items.some(near)) return [];
    const side = isNorthOfRiver(p[0], p[2]) ? -1 : 1;
    return [{ kind: 'lamp', at: p[0], side, p, along, out: water, size: 1, tone: 0.5 }];
  });
}

function planGreens(
  paths: readonly ParkPath[],
  items: readonly ParkItem[],
  stalls: readonly { x: number; z: number }[],
  clear: (p: V3) => boolean,
  hs: readonly Hub[],
): ParkGreen[] {
  const rng = createRng(0x71e5);
  const out: ParkGreen[] = [];
  const gap = (p: V3, x: number, z: number): number => Math.hypot(p[0] - x, p[2] - z);
  const put = (g: ParkGreen): void => {
    const r = REACH[g.kind];
    const ends = [-r, r].map((a) => add(g.p, scale(g.along, a)));
    if (![g.p, ...ends].every(clear)) return;
    const soft = (i: ParkItem): boolean => g.kind === 'stand' && isLeisure(i); // 겹친 돗자리는 나중에 치운다
    if (items.some((i) => !soft(i) && gap(g.p, i.p[0], i.p[2]) < r + ITEM_R[i.kind])) return;
    if (items.some((i) => i.kind === 'kiosk' && inFront(i, g.p, r))) return;
    if (stalls.some((s) => gap(g.p, s.x, s.z) < r + STALL_HALF)) return;
    const room = g.kind === 'tree' ? 3 : 1.5; // 나무끼리는 수관이 겹치지 않게
    if (out.some((o) => gap(g.p, o.p[0], o.p[2]) < r + REACH[o.kind] + room)) return;
    out.push(g);
  };
  for (const path of paths) {
    path.pts.forEach((p, i) => {
      const { along, water } = heading(path, i);
      const busy = parkBusy(p[0], isNorthOfRiver(p[0], p[2]) ? -1 : 1, hs);
      const hub = busy > HUB;
      const at = (d: number, a = 0): V3 => add(add(p, scale(water, d)), scale(along, a));
      const make = (kind: GreenKind, where: V3, size = 1): void =>
        put({ kind, p: where, along, out: water, size, tone: rng.next() });
      const crowd = (d: number, n: number): void => {
        for (let k = 0; k < n; k++)
          make('tree', at(d + rng.range(-2, 2), k * 4.4 - 6), rng.range(0.7, 1.35));
      };
      const stairs = Math.abs((i % 14) - STAIR_AT) < 2;
      if (path.kind === 'walk') {
        if (i % 64 === 9 || (hub && i % 8 === 1)) make('stand', at(9));
        if (i % 40 === 13 || (hub && i % 8 === 5)) make('shade', at(5.2));
      } else {
        if (i % 48 === 13) make('rack', at(-3.2));
        if (!stairs && (i % 40 === 9 || (hub && i % 6 === 3))) make('shade', at(-7.4));
        if (!stairs && rng.next() < (hub ? 0.16 : 0.01)) crowd(-rng.range(9, 13), 4);
      }
      if (i % ROW_EVERY[path.kind][hub ? 1 : 0] === 0 && i % 14 !== STAIR_AT)
        make('tree', at(-ROW_BACK[path.kind], rng.range(-1, 1)), rng.range(0.85, 1.2));
    });
  }
  return out;
}

const BEND = 0.06; // m, 길이 곧은 구간은 이만큼 어긋날 때까지 한 띠로 합친다

export function thin(pts: readonly V3[]): V3[] {
  const out = pts.slice(0, 1);
  let from = 0;
  for (let i = 2; i < pts.length; i++) {
    const [a, b] = [pts[from] as V3, pts[i] as V3];
    const [dx, dz] = [b[0] - a[0], b[2] - a[2]];
    const off = (q: V3): number => {
      const t = ((q[0] - a[0]) * dx + (q[2] - a[2]) * dz) / (dx * dx + dz * dz || 1);
      const k = Math.min(1, Math.max(0, t)); // 안쪽 굽이에서는 점이 되돌아가기도 한다
      return Math.hypot(q[0] - a[0] - dx * k, q[2] - a[2] - dz * k);
    };
    if (pts.slice(from + 1, i).every((q) => off(q) < BEND)) continue;
    out.push(pts[i - 1] as V3);
    from = i - 1;
  }
  if (pts.length > 1) out.push(pts.at(-1) as V3);
  return out;
}

function ribbon(m: MeshData, pts: readonly V3[], off: number, w: number, y: number, c: RGB): void {
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i] as V3;
    const b = pts[i + 1] as V3;
    const dx = b[0] - a[0];
    const dz = b[2] - a[2];
    const l = Math.hypot(dx, dz) || 1;
    const s: V3 = [-dz / l, 0, dx / l];
    const p0 = add(a, scale(s, off - w / 2));
    const p1 = add(a, scale(s, off + w / 2));
    const p2 = add(b, scale(s, off + w / 2));
    const p3 = add(b, scale(s, off - w / 2));
    const lift = (p: V3): V3 => [p[0], y, p[2]];
    facing(m, lift(p0), lift(p3), lift(p2), lift(p1), c, UP);
  }
}

const UP: V3 = [0, 1, 0];

// 면 법선이 want 쪽을 보게 꼭짓점 순서를 고른다(뒷면은 컬링된다)
function facing(m: MeshData, a: V3, b: V3, c: V3, d: V3, col: RGB, want: V3): void {
  const u = sub(b, a);
  const v = sub(d, a);
  const n: V3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  if (n[0] * want[0] + n[1] * want[1] + n[2] * want[2] >= 0) m.quad(a, b, c, d, col);
  else m.quad(d, c, b, a, col);
}

function dashes(m: MeshData, pts: readonly V3[], y: number, c: RGB): void {
  for (let i = 0; i + 1 < pts.length; i += 2)
    ribbon(m, [pts[i] as V3, pts[i + 1] as V3], 0, 0.12, y, c);
}

class Spot {
  constructor(readonly it: Pick<ParkItem, 'p' | 'along' | 'out' | 'size' | 'tone'>) {}
  p(a: number, d: number, y: number): V3 {
    const { p, along, out } = this.it;
    return add(add([p[0], PARK + y, p[2]], scale(along, a)), scale(out, d));
  }
  box(
    m: MeshData,
    a: number,
    d: number,
    la: number,
    ld: number,
    y0: number,
    y1: number,
    c: RGB,
  ): void {
    m.beam(
      this.p(a - la / 2, d, (y0 + y1) / 2),
      this.p(a + la / 2, d, (y0 + y1) / 2),
      ld,
      y1 - y0,
      c,
      this.it.out,
    );
  }
  post(m: MeshData, a: number, d: number, y0: number, y1: number, w: number, c: RGB): void {
    strut(m, this.p(a, d, y0), this.p(a, d, y1), w, this.it.along, c);
  }
}

// 가는 기둥. 삼각기둥이라 beam의 절반만 쓴다
function strut(m: MeshData, a: V3, b: V3, w: number, side: V3, col: RGB): void {
  const d = sub(b, a);
  const l = Math.hypot(d[0], d[1], d[2]) || 1;
  const u = scale(d, 1 / l);
  const v: V3 = [
    u[1] * side[2] - u[2] * side[1],
    u[2] * side[0] - u[0] * side[2],
    u[0] * side[1] - u[1] * side[0],
  ];
  const dir = (k: number): V3 => {
    const t = (k * Math.PI * 2) / 3;
    return add(scale(side, Math.cos(t)), scale(v, Math.sin(t)));
  };
  const rad = w * 0.6;
  for (let k = 0; k < 3; k++) {
    const [p, q] = [scale(dir(k), rad), scale(dir(k + 1), rad)];
    facing(m, add(a, p), add(a, q), add(b, q), add(b, p), col, dir(k + 0.5));
  }
}

const pick = <T>(xs: readonly T[], t: number): T =>
  xs[Math.min(xs.length - 1, Math.floor(t * xs.length))] as T;

function mat(S: Spot, P: InfraParts, c: InfraColors): void {
  const h = S.it.size / 2;
  const col = pick(c.parkMat, S.it.tone);
  facing(
    P.markings,
    S.p(-h, -h * 0.8, 0.03),
    S.p(-h, h * 0.8, 0.03),
    S.p(h, h * 0.8, 0.03),
    S.p(h, -h * 0.8, 0.03),
    col,
    UP,
  );
}

function tent(S: Spot, P: InfraParts, c: InfraColors): void {
  const r = S.it.size / 2;
  const top = S.p(0, 0, S.it.size * 0.75);
  const col = pick(c.parkTent, S.it.tone);
  const ring = [S.p(-r, -r, 0), S.p(r, -r, 0), S.p(r, r, 0), S.p(-r, r, 0)];
  for (let k = 0; k < 4; k++) {
    let a = ring[k] as V3;
    let b = ring[(k + 1) % 4] as V3;
    const mid = sub(scale(add(a, b), 0.5), S.p(0, 0, 0));
    if (dotH(normalOf(a, b, top), mid) < 0) [a, b] = [b, a];
    const i = P.concrete.vertexCount;
    const n = normalOf(a, b, top);
    P.concrete.vertex(a, n, col);
    P.concrete.vertex(b, n, col);
    P.concrete.vertex(top, n, col);
    P.concrete.tri(i, i + 1, i + 2);
  }
  if (S.it.tone > 0.5)
    P.glow.beam(
      S.p(0, -r - 0.05, 0.35),
      S.p(0, -r - 0.05, 0.55),
      0.3,
      0.3,
      c.parkLantern,
      S.it.along,
    );
}

const dotH = (u: V3, v: V3): number => u[0] * v[0] + u[2] * v[2];

function normalOf(a: V3, b: V3, c: V3): V3 {
  const u: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const v: V3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n: V3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const l = Math.hypot(n[0], n[1], n[2]) || 1;
  return [n[0] / l, n[1] / l, n[2] / l];
}

// 편의점 컨테이너: 6 × 2.6 m, 물 쪽 면에 진열대가 비치는 유리창과 간판 띠
function kiosk(S: Spot, P: InfraParts, c: InfraColors): void {
  S.box(P.concrete, 0, 0, 6, 2.6, 0, 2.7, c.kioskBody);
  S.box(P.steel, 0, 0.2, 6.6, 3.4, 2.7, 2.85, c.canopyDark);
  const pane = (x0: number, x1: number, y0: number, y1: number, d: number, col: RGB): void =>
    facing(P.glow, S.p(x0, d, y0), S.p(x1, d, y0), S.p(x1, d, y1), S.p(x0, d, y1), col, S.it.out);
  pane(-2.6, 1.4, 0.5, 1.95, 1.32, c.kioskWindow);
  pane(-2.6, 1.4, 0.5, 0.72, 1.326, c.kioskShelf); // 계산대
  for (const y of [0.98, 1.38, 1.78]) {
    let x = -2.5;
    for (let k = 0; x < 1.25; k++) {
      const w = 0.12 + ((k * 7 + y * 10) % 5) * 0.04; // 상품 상자 폭과 높이를 고정 순서로 섞는다
      const h = 0.14 + ((k * 3 + y * 20) % 4) * 0.035;
      pane(
        x,
        Math.min(x + w, 1.3),
        y + 0.02,
        y + 0.02 + h,
        1.323,
        c.kioskGoods[(k + Math.round(y * 10)) % c.kioskGoods.length] as RGB,
      );
      x += w + 0.05;
    }
    pane(-2.6, 1.4, y - 0.03, y + 0.02, 1.326, c.kioskShelf);
  }
  for (const x of [-2.6, -1.25, 0.1, 1.36]) pane(x, x + 0.05, 0.72, 1.95, 1.326, c.kioskShelf);
  pane(-3, 3, 2.02, 2.62, 1.33, c.kioskSign);
  for (const a of [-2, 0, 2]) {
    S.post(P.steel, a, 3.4, 0, 0.72, 0.08, c.steel);
    S.box(P.concrete, a, 3.4, 1.4, 0.8, 0.72, 0.78, c.kioskTable);
  }
}

// 야외 운동기구: 철봉, 평행봉, 허리 돌리기
function gym(S: Spot, P: InfraParts, c: InfraColors): void {
  const col = c.gymFrame;
  for (const a of [-3, -1.6]) S.post(P.steel, a, 0, 0, 2.3, 0.1, col);
  P.steel.beam(S.p(-3, 0, 2.2), S.p(-1.6, 0, 2.2), 0.06, 0.06, col, S.it.out);
  for (const d of [-0.3, 0.3]) {
    for (const a of [0, 1.6]) S.post(P.steel, a, d, 0, 1.2, 0.08, col);
    P.steel.beam(S.p(0, d, 1.15), S.p(1.6, d, 1.15), 0.06, 0.06, col, S.it.out);
  }
  S.post(P.steel, 3, 0, 0, 1.1, 0.12, col);
  S.box(P.steel, 3, 0, 0.7, 0.7, 0.2, 0.3, c.gymAccent);
}

function lamp(S: Spot, P: InfraParts, c: InfraColors): void {
  strut(P.steel, S.p(0, 0, 0), S.p(0, 0, 4.2), 0.12, S.it.along, c.steel);
  const arm = [S.p(0, 0, 4.12), S.p(0, 0.7, 4.12), S.p(0, 0.7, 4.22), S.p(0, 0, 4.22)] as const;
  for (const s of [1, -1]) facing(P.steel, ...arm, c.steel, scale(S.it.along, s)); // 가는 팔은 판 두 장이면 된다
  strut(P.glow, S.p(0, 0.5, 4.04), S.p(0, 1, 4.04), 0.24, S.it.along, c.parkLamp);
}

const CROWN = 5; // 각수
const RINGS = [
  [2.4, 0.9],
  [3.8, 0.85],
] as const; // [높이 m, 반지름 비율]

function tree(S: Spot, P: InfraParts, c: InfraColors): void {
  const { size: k, tone } = S.it;
  strut(P.concrete, S.p(0, 0, 0), S.p(0, 0, 2.2 * k), 0.26 * k, S.it.along, c.parkTrunk);
  const m = P.concrete;
  const col = pick(c.parkLeaf, tone);
  const r = 1.75 * k;
  const at = (j: number, y: number, rad: number): V3 => {
    const a = ((j + tone) / CROWN) * Math.PI * 2;
    return S.p(Math.cos(a) * rad, Math.sin(a) * rad, y * k);
  };
  const mid = S.p(0, 0, 3 * k);
  const v = (q: V3): number => {
    const d = sub(q, mid);
    const l = Math.hypot(d[0], d[1], d[2]) || 1;
    return m.vertex(q, scale(d, 1 / l), col); // 둥글게 이어 칠한다
  };
  const rings = RINGS.map(([y, w], n) =>
    Array.from({ length: CROWN }, (_, j) => v(at(j + n * 0.5, y, r * w))),
  );
  const top = v(S.p(0, 0, 4.9 * k));
  const low = v(S.p(0, 0, 1.6 * k));
  // along × out이 아래를 보는 둔치에서는 감는 방향이 뒤집힌다
  const { along, out } = S.it;
  const flip = along[2] * out[0] - along[0] * out[2] > 0;
  const tri = (a: number, b: number, d: number): void => (flip ? m.tri(a, d, b) : m.tri(a, b, d));
  for (let n = 0; n < rings.length; n++) {
    const lo = rings[n] as number[];
    const hi = rings[n + 1];
    for (let j = 0; j < CROWN; j++) {
      const a = lo[j] as number;
      const b = lo[(j + 1) % CROWN] as number;
      if (n === 0) tri(low, a, b);
      if (!hi) tri(a, top, b);
      else {
        tri(a, hi[j] as number, b);
        tri(b, hi[j] as number, hi[(j + 1) % CROWN] as number);
      }
    }
  }
}

// 그늘막: 물 쪽으로 들린 천과 네 기둥
function shade(S: Spot, P: InfraParts, c: InfraColors): void {
  for (const a of [-2.6, 2.6])
    for (const [d, h] of [
      [-1.7, 2.5],
      [1.7, 3],
    ] as const)
      strut(P.steel, S.p(a, d, 0), S.p(a, d, h), 0.1, S.it.along, c.steel);
  const col = pick(c.parkTent, S.it.tone);
  const q = [
    S.p(-3, -2.1, 2.45),
    S.p(3, -2.1, 2.45),
    S.p(3, 2.1, 3.06),
    S.p(-3, 2.1, 3.06),
  ] as const;
  facing(P.concrete, ...q, col, UP);
  facing(P.concrete, ...q, col, [0, -1, 0]);
}

// 강을 보고 앉는 세 단 계단. 밑면과 단 사이의 뒷면은 보이지 않아 그리지 않는다
function stand(S: Spot, P: InfraParts, c: InfraColors): void {
  const col = c.kioskTable;
  const [w, run, rise] = [7, 0.9, 0.42];
  const back = 1.45 - 3 * run;
  for (let k = 0; k < 3; k++) {
    const [d, y0, y] = [1.45 - k * run, k * rise, (k + 1) * rise];
    const e = d - run;
    facing(P.concrete, S.p(-w, d, y0), S.p(w, d, y0), S.p(w, d, y), S.p(-w, d, y), col, S.it.out);
    facing(P.concrete, S.p(-w, d, y), S.p(w, d, y), S.p(w, e, y), S.p(-w, e, y), col, UP);
    for (const a of [-1, 1])
      facing(
        P.concrete,
        S.p(a * w, d, y0),
        S.p(a * w, back, y0),
        S.p(a * w, back, y),
        S.p(a * w, d, y),
        col,
        scale(S.it.along, a),
      );
  }
  const top = 3 * rise;
  const rear = [S.p(-w, back, 0), S.p(w, back, 0), S.p(w, back, top), S.p(-w, back, top)] as const;
  facing(P.concrete, ...rear, col, scale(S.it.out, -1));
}

function rack(S: Spot, P: InfraParts, c: InfraColors): void {
  strut(P.steel, S.p(-2, 0, 0.05), S.p(2, 0, 0.05), 0.08, S.it.out, c.steel);
  for (let k = 0; k < 6; k++) {
    const a = -1.9 + k * 0.76;
    const hoop = [
      S.p(a, -0.3, 0),
      S.p(a, 0.3, 0),
      S.p(a, 0.22, 0.75),
      S.p(a, -0.22, 0.75),
    ] as const;
    facing(P.steel, ...hoop, c.gymFrame, S.it.along);
    facing(P.steel, ...hoop, c.gymFrame, scale(S.it.along, -1));
  }
}

const GREEN = { tree, shade, stand, rack } as const;

export function buildRiverPark(
  L: Layout,
  P: InfraParts,
  c: InfraColors,
  plan: ParkPlan = planRiverPark(L),
): ParkPlan {
  for (const path of plan.paths) {
    const y = PARK + 0.02;
    const line = thin(path.pts);
    if (path.kind === 'bike') {
      ribbon(P.markings, line, 0, path.width, y, c.bikePath);
      dashes(P.markings, path.pts, y + 0.01, c.bikeCenter);
      for (const s of [-1, 1])
        ribbon(P.glow, line, (s * path.width) / 2, 0.08, y + 0.01, c.bikeEdge);
    } else ribbon(P.markings, line, 0, path.width, y, c.walkPath);
  }
  for (const pts of plan.levees) ribbon(P.markings, thin(pts), 0, LEVEE.w, 0.04, c.walkPath);
  for (const it of plan.items) {
    const S = new Spot(it);
    if (it.kind === 'mat') mat(S, P, c);
    else if (it.kind === 'tent') tent(S, P, c);
    else if (it.kind === 'kiosk') kiosk(S, P, c);
    else if (it.kind === 'gym') gym(S, P, c);
    else lamp(S, P, c);
  }
  for (const g of plan.greens) GREEN[g.kind](new Spot(g), P, c);
  return plan;
}
