import type { Road } from '../city/types';
import { pathLoop, type Path, type Vehicle } from './lanes';

export interface CrossingWindow {
  period: number; // s, 경로의 차들이 한 바퀴 도는 시간. 0이면 차가 없어 늘 열려 있다
  open: readonly [t0: number, t1: number]; // s, uTime 기준. (uTime - t0) mod period < t1 - t0이면 차가 없다
}

export interface Crossing {
  path: number;
  s: number; // m, 경로 시작점(road.a)에서
  need: number; // s, 건너는 데 드는 시간
}

export const CROSSING_CLEAR_M = 9; // 횡단보도 중심에서 차 중심까지: 버스 반 길이 5.5 + 보행자가 서는 폭 3 + 여유
export const CROSSING_WALK_MS = 1.2; // 보행자 속도 1.1~1.5 m/s의 아래쪽
const PLATOON_GAP_M = 14; // 무리 안 같은 차선 차 사이의 최소
const HEADWAY_S = 2; // 무리 안 차간 시간. 간격은 속도에 비례한다
const GOLDEN = 0.618; // 차로마다 무리 안 자리를 어긋나게 하는 비율
const OFFSETS = 32;
const MAX_GROUPS = 6; // 경로 한 바퀴에 둘 무리 수 상한(신호 주기처럼 여러 번 지나감)

function countBy(cars: readonly Vehicle[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const v of cars) m.set(`${v.dir}:${v.lane}`, (m.get(`${v.dir}:${v.lane}`) ?? 0) + 1);
  return m;
}

function indexByPath(vehicles: readonly Vehicle[]): Map<number, number[]> {
  const m = new Map<number, number[]>();
  vehicles.forEach((v, k) => {
    const g = m.get(v.path);
    if (g) g.push(k);
    else m.set(v.path, [k]);
  });
  return m;
}

const ALWAYS: CrossingWindow = { period: 0, open: [0, 0] };

interface Spans {
  period: number;
  busy: [number, number][]; // s, 한 바퀴 [0, period) 안에서 차가 횡단 반경 안에 있는 구간
}

// 지상 경로의 차는 경로마다 속도가 같아(lanes.ts의 vehicleStreams) 빈틈이 period마다 같은 자리로 돌아온다
function busySpans(
  path: Path,
  cars: readonly Vehicle[],
  s: number,
  clear: number,
): Spans | undefined {
  const L = Math.max(path.length, 1e-6);
  const first = cars.find((v) => v.speed > 0);
  if (!first) return undefined;
  const period = 1 / first.speed;
  const loop = pathLoop(path);
  const lo = (s - clear) / L;
  const hi = (s + clear) / L;
  const busy: [number, number][] = [];
  for (const v of cars) {
    if (v.speed <= 0) continue;
    const [a, b] = (v.dir > 0 ? [lo, hi] : [1 - hi, 1 - lo]).map((x) => x / loop) as [
      number,
      number,
    ];
    const t0 = ((((a - v.u0) % 1) + 1) % 1) * period;
    const t1 = t0 + (b - a) * period;
    if (t1 >= period * 2) return { period, busy: [[0, period]] };
    if (t1 > period) busy.push([t0, period], [0, t1 - period]);
    else busy.push([t0, t1]);
  }
  return { period, busy };
}

function widestGap(period: number, busy: [number, number][]): CrossingWindow {
  busy.sort((p, q) => p[0] - q[0]);
  const start = (busy[0] as [number, number])[0];
  let best: [number, number] = [0, 0];
  let end = start;
  for (const [b0, b1] of busy) {
    if (b0 - end > best[1] - best[0]) best = [end, b0];
    end = Math.max(end, b1);
  }
  if (start + period - end > best[1] - best[0]) best = [end, start + period]; // 마지막 차 뒤에서 다음 바퀴 첫 차까지
  return { period, open: best };
}

export function crossingSchedule(
  path: Path,
  cars: readonly Vehicle[],
  s: number,
  clear = CROSSING_CLEAR_M,
): CrossingWindow {
  const sp = busySpans(path, cars, s, clear);
  return sp ? widestGap(sp.period, sp.busy) : ALWAYS;
}

// 한 바퀴를 m 토막으로 접어 토막마다 같은 자리에 열리는 창. 무리가 한 바퀴에 여럿인 대로는 period / m마다 빈틈이 돌아온다
function foldedWindow(sp: Spans, m: number): CrossingWindow {
  const busy = foldedSpans(sp, m);
  return busy ? widestGap(sp.period / m, busy) : { period: sp.period / m, open: [0, 0] };
}

function foldedSpans(sp: Spans, m: number, merge = false): [number, number][] | undefined {
  const sub = sp.period / m;
  const busy: [number, number][] = [];
  for (const [a, b] of sp.busy) {
    if (b - a >= sub) return undefined;
    const f = a % sub;
    if (f + b - a > sub) busy.push([f, sub], [0, f + b - a - sub]);
    else busy.push([f, f + b - a]);
  }
  if (!merge) return busy;
  busy.sort((p, q) => p[0] - q[0]);
  const out: [number, number][] = []; // 무리 안 차들의 구간을 하나로 합쳐 짝 비교를 줄인다
  for (const [a, b] of busy) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

// 두 길이 만나는 자리: r 위 비율 t, o 위 비율 u. 평행이면 없다
function meet(r: Road, o: Road): [t: number, u: number] | undefined {
  const rx = r.b.x - r.a.x;
  const rz = r.b.z - r.a.z;
  const sx = o.b.x - o.a.x;
  const sz = o.b.z - o.a.z;
  const den = rx * sz - rz * sx;
  if (Math.abs(den) < 1e-9) return undefined;
  return [
    ((o.a.x - r.a.x) * sz - (o.a.z - r.a.z) * sx) / den,
    ((o.a.x - r.a.x) * rz - (o.a.z - r.a.z) * rx) / den,
  ];
}

export function crossingOpenAt(w: CrossingWindow, t: number): boolean {
  if (w.period <= 0) return true;
  const x = (((t - w.open[0]) % w.period) + w.period) % w.period;
  return x < w.open[1] - w.open[0];
}

const gapOf = (w: CrossingWindow): number => (w.period > 0 ? w.open[1] - w.open[0] : Infinity);

// 지상 경로가 다른 도로와 만나는 교차로 양쪽의 횡단보도(walkers.ts가 보행자를 세우는 자리)
export function roadCrossings(
  roads: readonly Road[],
  paths: readonly Path[],
  halfAt: (r: Road, o: Road) => number,
): Crossing[] {
  const index = new Map(paths.map((p, i) => [p.id, i]));
  const live = roads.filter((r) => r.kind === 'arterial' || r.kind === 'street');
  const out: Crossing[] = [];
  const box = new Float64Array(roads.length * 4); // 교차를 찾기 전에 겹치지 않는 쌍을 거른다
  roads.forEach((r, i) => {
    const pad = 0.03 * Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z); // t, u의 ±0.02 여유를 덮는다
    box.set(
      [
        Math.min(r.a.x, r.b.x) - pad,
        Math.max(r.a.x, r.b.x) + pad,
        Math.min(r.a.z, r.b.z) - pad,
        Math.max(r.a.z, r.b.z) + pad,
      ],
      i * 4,
    );
  });
  const slot = new Map(roads.map((r, i) => [r, i * 4]));
  for (const r of live) {
    const pi = index.get(`road-${r.id}`);
    if (pi === undefined) continue;
    const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
    const k = slot.get(r) as number;
    const x0 = box[k] as number;
    const x1 = box[k + 1] as number;
    const z0 = box[k + 2] as number;
    const z1 = box[k + 3] as number;
    for (let j = 0; j < roads.length; j++) {
      const o = roads[j] as Road;
      if (o === r || o.kind === 'stair') continue;
      const q = j * 4;
      if ((box[q] as number) > x1 || (box[q + 1] as number) < x0) continue;
      if ((box[q + 2] as number) > z1 || (box[q + 3] as number) < z0) continue;
      const tu = meet(r, o);
      if (!tu) continue;
      const [t, u] = tu;
      if (t < -0.02 || t > 1.02 || u < -0.02 || u > 1.02) continue;
      const h = halfAt(r, o);
      const need = (r.width + 2) / CROSSING_WALK_MS;
      for (const s of [t * len - h, t * len + h])
        if (s > 0 && s < len) out.push({ path: pi, s, need });
    }
  }
  return out;
}

// 빈틈이 모자란 지상 경로만 방향마다 차를 무리로 모은다. 두 방향 무리가 길 가운데서 엇갈리는 배치를 먼저 쓰고, 횡단 여유가 모자라면 역방향 위상을 최소 여유가 가장 큰 값으로 고른다
export function platoonCrossings(
  paths: readonly Path[],
  vehicles: readonly Vehicle[],
  crossings: readonly Crossing[],
): { paths: Path[]; vehicles: Vehicle[] } {
  const byPath = new Map<number, number[]>();
  vehicles.forEach((v, i) => {
    if (paths[v.path]?.kind !== 'ground') return;
    const g = byPath.get(v.path);
    if (g) g.push(i);
    else byPath.set(v.path, [i]);
  });
  const atPath = new Map<number, Crossing[]>();
  for (const c of crossings) {
    const g = atPath.get(c.path);
    if (g) g.push(c);
    else atPath.set(c.path, [c]);
  }
  const out = vehicles.slice();
  const outPaths = paths.slice();
  for (const [pi, idx] of byPath) {
    const orig = paths[pi] as Path;
    const cs = atPath.get(pi);
    if (!cs) continue;
    const slackOn = (path: Path, list: readonly Vehicle[]): number =>
      Math.min(...cs.map((c) => gapOf(crossingSchedule(path, list, c.s)) / c.need));
    const raw = idx.map((i) => vehicles[i] as Vehicle);
    const rawSlack = slackOn(orig, raw);
    if (rawSlack >= 1) continue;
    const vel = (raw[0] as Vehicle).speed * orig.length * pathLoop(orig); // m/s
    const needMax = Math.max(...cs.map((c) => c.need));
    const gapM = Math.max(PLATOON_GAP_M, vel * HEADWAY_S);
    const perLane = Math.max(...[...countBy(raw).values()]);
    // 한 바퀴를 늘려 두 방향 무리가 길 가운데서 엇갈려도 가장 먼 횡단보도에 need가 남게 한다. 늘린 몫은 끝 뒤에 숨어 달린다(보이는 속도는 그대로)
    const busy = (perLane * gapM + 2 * CROSSING_CLEAR_M) / vel; // s, 한 방향 무리가 한 횡단보도를 막는 시간
    const lapMeet = (needMax + busy + orig.length / vel) * 1.1 * vel;
    const lapMin = Math.max((needMax + (2 * CROSSING_CLEAR_M) / vel) * 2.2 * vel, lapMeet);
    const hidden = Math.max(orig.hidden ?? 0, lapMin - orig.length);
    const path: Path = hidden > 0 ? { ...orig, hidden } : orig;
    const loopLen = path.length * pathLoop(path);
    const cars = raw.map((v) => ({ ...v, speed: vel / loopLen }));
    const slack = (list: readonly Vehicle[]): number => slackOn(path, list);
    const step = gapM / Math.max(loopLen, 1);
    const base = (cars[0] as Vehicle).u0;
    const laneRank = new Map<string, number>();
    for (const dir of [1, -1])
      [...new Set(cars.filter((v) => v.dir === dir).map((v) => v.lane))]
        .sort((a, b) => a - b)
        .forEach((lane, j) => laneRank.set(`${dir}:${lane}`, j));
    // 차선마다 k번째 차는 무리 k % groups의 floor(k / groups)번째 자리. 무리는 한 바퀴에 고르게, 차로마다 조금씩 어긋나고, 역방향만 off만큼 민다.
    // off가 0이면 같은 번호의 두 방향 무리가 길 가운데서 엇갈린다
    const placed = (groups: number, off: number): Vehicle[] => {
      const rank = new Map<string, number>();
      return cars.map((v) => {
        const key = `${v.dir}:${v.lane}`;
        const k = rank.get(key) ?? 0;
        rank.set(key, k + 1);
        const stagger = (((laneRank.get(key) ?? 0) * GOLDEN) % 1) * step;
        const u =
          base +
          (v.dir > 0 ? 0 : off) +
          (k % groups) / groups +
          Math.floor(k / groups) * step +
          stagger;
        return { ...v, u0: ((u % 1) + 1) % 1 };
      });
    };
    let best = cars;
    let bestSlack = -Infinity;
    for (let groups = Math.min(MAX_GROUPS, perLane); groups >= 1 && bestSlack < 1; groups--) {
      const cand = placed(groups, 0);
      const sl = slack(cand);
      if (sl > bestSlack) {
        best = cand;
        bestSlack = sl;
      }
    }
    for (let groups = Math.min(MAX_GROUPS, perLane); groups >= 1 && bestSlack < 1; groups--) {
      for (let k = 1; k < OFFSETS && bestSlack < 1.5; k++) {
        const cand = placed(groups, k / OFFSETS / groups);
        const sl = slack(cand);
        if (sl > bestSlack) {
          best = cand;
          bestSlack = sl;
        }
      }
    }
    if (bestSlack <= rawSlack) continue;
    outPaths[pi] = path;
    idx.forEach((i, k) => (out[i] = best[k] as Vehicle));
  }
  return { paths: outPaths, vehicles: out };
}

// 보행자는 횡단보도마다 한 번 불러 창을 받아 두고 셰이더에서 주기로 판단한다
export function crossingTable(
  paths: readonly Path[],
  vehicles: readonly Vehicle[],
): (roadId: number, s: number) => CrossingWindow {
  const index = new Map(paths.map((p, i) => [p.id, i]));
  const byPath = new Map<number, Vehicle[]>();
  for (const v of vehicles) {
    const g = byPath.get(v.path);
    if (g) g.push(v);
    else byPath.set(v.path, [v]);
  }
  return (roadId, s) => {
    const pi = index.get(`road-${roadId}`);
    const path = pi === undefined ? undefined : paths[pi];
    if (pi === undefined || !path) return ALWAYS;
    return crossingSchedule(path, byPath.get(pi) ?? [], s);
  };
}

interface Hit {
  wi: number; // 대로 경로
  sw: number; // m, 대로 위 교차 지점
  sx: number; // m, 가로 길 위 교차 지점
  width: number; // m, 대로 폭
}

// 대로(차로 수가 있는 지상 경로)를 가로지르는 길의 차가 대로 교차로를 대로의 빈틈 창 안에서만 지나게 한다.
// 두 길의 한 바퀴가 다르면 창이 맞지 않으므로 가로 길의 한 바퀴를 대로 빈틈 주기(한 바퀴 또는 그 1/m)의 정수배로 늘린다(숨은 구간, 보이는 속도는 그대로).
// 맞추면 자기 횡단보도 빈틈이 모자라는 길은 그대로 둔다. 맞춘 길과 대로의 짝을 aligned에 돌려준다
export function alignCrossStreets(
  roads: readonly Road[],
  paths: readonly Path[],
  vehicles: readonly Vehicle[],
  crossings: readonly Crossing[],
): { paths: Path[]; vehicles: Vehicle[]; aligned: [cross: number, wide: number][] } {
  const index = new Map(paths.map((p, i) => [p.id, i]));
  const aligned: [number, number][] = [];
  const outPaths = paths.slice();
  const out = vehicles.slice();
  const groups = indexByPath(vehicles);
  const carsOf = (i: number): number[] => groups.get(i) ?? [];
  const wide = roads.flatMap((w) => {
    const wi = index.get(`road-${w.id}`) ?? -1;
    const n = paths[wi]?.lanes ? carsOf(wi) : [];
    return n.length ? [{ w, wi, n }] : [];
  });
  for (const x of roads) {
    const xi = index.get(`road-${x.id}`) ?? -1;
    const X = paths[xi];
    const xc = carsOf(xi);
    if (!X || X.kind !== 'ground' || X.lanes || !xc.length) continue;
    let hit: (Hit & { n: number[] }) | undefined; // 한 바퀴는 대로 하나에만 맞출 수 있어 차가 가장 많은 대로를 고른다
    for (const { w, wi, n } of wide) {
      const [t, u] = meet(w, x) ?? [NaN, NaN];
      if (!(t >= 0 && t <= 1 && u > -0.02 && u < 1.02) || (hit && hit.n.length >= n.length))
        continue;
      hit = {
        wi,
        n,
        sw: t * Math.hypot(w.b.x - w.a.x, w.b.z - w.a.z),
        sx: Math.min(1, Math.max(0, u)) * X.length,
        width: w.width,
      };
    }
    const own = xc.map((i) => vehicles[i] as Vehicle);
    const first = own[0];
    if (!hit || !first || first.speed <= 0) continue;
    const spans = busySpans(
      paths[hit.wi] as Path,
      hit.n.map((i) => vehicles[i] as Vehicle),
      hit.sw,
      x.width / 2 + CROSSING_CLEAR_M,
    );
    if (!spans) continue;
    const vel = first.speed * X.length * pathLoop(X); // m/s
    const pass = (hit.width / 2 + CROSSING_CLEAR_M) / vel; // s, 가로 차가 대로 차도를 막는 시간의 반
    const travel = (X.length + (X.hidden ?? 0)) / vel; // s, 맞추기 전 한 바퀴
    let pick: { path: Path; placed: Vehicle[]; lap: number } | undefined;
    // 대로 빈틈이 period / m마다 돌아오면 가로 길의 한 바퀴도 그 정수배면 된다. 숨은 구간이 짧을수록 길에 차가 오래 보인다
    for (let m = 1; m <= MAX_GROUPS; m++) {
      const win = foldedWindow(spans, m);
      const room = win.open[1] - win.open[0] - 2 * pass;
      if (room <= 0) continue;
      const lap = win.period * Math.max(1, Math.ceil(travel / win.period));
      if (pick && lap >= pick.lap - 1e-6) continue;
      const turns = Math.round(lap / win.period); // 한 바퀴에 지나는 창 수. 차로마다 차를 창마다 나눠 무리를 여럿 둔다
      const perWin = Math.max(...[...countBy(own).values()].map((c) => Math.ceil(c / turns)));
      if ((room / perWin) * vel < Math.max(PLATOON_GAP_M, vel * HEADWAY_S)) continue;
      const path: Path = { ...X, hidden: vel * lap - X.length };
      const speed = 1 / lap;
      const at = hit.sx / X.length / pathLoop(path);
      const rank = new Map<string, number>();
      const placed = own.map((v) => {
        const key = `${v.dir}:${v.lane}`;
        const r = rank.get(key) ?? 0;
        rank.set(key, r + 1);
        const tau =
          win.open[0] +
          pass +
          (r % turns) * win.period +
          ((Math.floor(r / turns) + 0.5) / perWin) * room; // s, 교차로에 닿는 시각
        const u0 = (v.dir > 0 ? at : 1 / pathLoop(path) - at) - tau * speed;
        return { ...v, speed, u0: ((u0 % 1) + 1) % 1 };
      });
      if (
        crossings.some((c) => c.path === xi && gapOf(crossingSchedule(path, placed, c.s)) < c.need)
      )
        continue;
      pick = { path, placed, lap };
    }
    if (!pick) continue;
    const { path, placed } = pick;
    outPaths[xi] = path;
    xc.forEach((i, k) => (out[i] = placed[k] as Vehicle));
    aligned.push([xi, hit.wi]);
  }
  return { paths: outPaths, vehicles: out, aligned };
}

const SHIFT_MARGIN_S = 0.5; // s, 두 대로 무리가 교차로에서 비켜 가는 시차의 최소

// 대로끼리 만나는 교차로에서 두 무리가 번갈아 지나게 한다. 차가 많은 대로부터 고정하고, 다음 대로는 이미 고정한 대로 중 차가 가장 많은 것에 맞춘다.
// 맞추는 대로는 u0를 그대로 둔 채 한 바퀴만 늘리고(무리 사이가 벌어질 뿐 빈틈은 줄지 않는다) 통째로 시간을 민다
export function alignWideCrossings(
  roads: readonly Road[],
  paths: readonly Path[],
  vehicles: readonly Vehicle[],
): { paths: Path[]; vehicles: Vehicle[]; aligned: [minor: number, major: number][] } {
  const index = new Map(paths.map((p, i) => [p.id, i]));
  const outPaths = paths.slice();
  const out = vehicles.slice();
  const aligned: [number, number][] = [];
  const groups = indexByPath(vehicles);
  const carsOf = (i: number): Vehicle[] => (groups.get(i) ?? []).map((k) => out[k] as Vehicle);
  const wide = roads
    .flatMap((r) => {
      const pi = index.get(`road-${r.id}`) ?? -1;
      const n = paths[pi]?.lanes ? (groups.get(pi)?.length ?? 0) : 0;
      return n && (carsOf(pi)[0]?.speed ?? 0) > 0 ? [{ r, pi, n }] : [];
    })
    .sort((a, b) => b.n - a.n || a.r.id - b.r.id);
  const fixed: typeof wide = [];
  for (const cur of wide) {
    let hit: { major: (typeof wide)[number]; sMajor: number; sMinor: number } | undefined;
    for (const f of fixed) {
      const [t, u] = meet(f.r, cur.r) ?? [NaN, NaN];
      if (t < 0 || t > 1 || u < 0 || u > 1 || (hit && hit.major.n >= f.n)) continue;
      const M = outPaths[f.pi] as Path;
      hit = { major: f, sMajor: t * M.length, sMinor: u * (paths[cur.pi] as Path).length };
    }
    fixed.push(cur);
    if (!hit) continue;
    const W = outPaths[cur.pi] as Path;
    const own = carsOf(cur.pi);
    const vel = (own[0] as Vehicle).speed * W.length * pathLoop(W); // m/s
    const major = busySpans(
      outPaths[hit.major.pi] as Path,
      carsOf(hit.major.pi),
      hit.sMajor,
      cur.r.width / 2 + CROSSING_CLEAR_M,
    );
    if (!major) continue;
    const lap0 = 1 / (own[0] as Vehicle).speed;
    let pick: { path: Path; cars: Vehicle[]; lap: number } | undefined;
    for (let m = 1; m <= MAX_GROUPS; m++) {
      const sub = major.period / m;
      const lap = sub * Math.ceil(lap0 / sub - 1e-9);
      if (pick && lap >= pick.lap - 1e-6) continue;
      const path: Path = { ...W, hidden: vel * lap - W.length };
      const cars = own.map((v) => ({ ...v, speed: 1 / lap }));
      const mine = busySpans(path, cars, hit.sMinor, hit.major.r.width / 2 + CROSSING_CLEAR_M);
      if (!mine) continue;
      const a = foldedSpans(major, m, true);
      const b = foldedSpans(mine, Math.round(lap / sub), true);
      if (!a || !b) continue;
      const banned: [number, number][] = []; // 내 무리를 delta만큼 늦출 때 겹치는 delta
      let full = false;
      for (const [a0, a1] of a)
        for (const [b0, b1] of b) {
          const lo = (((a0 - b1 - SHIFT_MARGIN_S) % sub) + sub) % sub;
          const len = a1 - a0 + b1 - b0 + 2 * SHIFT_MARGIN_S;
          if (len >= sub) full = true;
          else if (lo + len > sub) banned.push([lo, sub], [0, lo + len - sub]);
          else banned.push([lo, lo + len]);
        }
      const free = banned.length ? widestGap(sub, banned).open : [0, 0];
      if (full || (banned.length && free[1] - free[0] <= 0)) continue;
      const delta = (free[0] + free[1]) / 2;
      pick = {
        path,
        cars: cars.map((v) => ({ ...v, u0: (((v.u0 - delta / lap) % 1) + 1) % 1 })),
        lap,
      };
    }
    if (!pick) continue;
    outPaths[cur.pi] = pick.path;
    (groups.get(cur.pi) ?? []).forEach((k, j) => (out[k] = pick.cars[j] as Vehicle));
    aligned.push([cur.pi, hit.major.pi]);
  }
  return { paths: outPaths, vehicles: out, aligned };
}
