import type { WorldSubway } from '../format/subway';
import type { P2 } from './blocks';
import type { PlanStation, PlanTube } from './plan';
import type { Rect } from './siting';
import { HUE, type Hue } from './skin';

// 자기부상 튜브는 실제 지하철 노선을 따라 땅 위로 올라온 선이다. 선로에서 옆으로 조금씩 비켜 길 위를 지난다
export interface LineWorld {
  covers(p: P2): boolean; // 타일이 있는 곳
  ground(x: number, z: number): number;
  street(p: P2): boolean; // 넓은 길 위
  blocked(r: Rect, y: number): boolean; // 해발 y의 튜브가 지날 수 없는 곳
}

export interface PlacedLine {
  tube: PlanTube;
  stops: { name: string; x: number; z: number }[];
}

export const LEVELS = [50, 64, 78, 92] as const; // m, 길에서 튜브 축까지. 다른 노선을 만나는 자리에서만 위층으로 넘어간다
const HUES: Readonly<Record<string, Hue>> = {
  '1호선': HUE.cyan,
  '2호선': HUE.teal,
  '3호선': HUE.amber,
  '4호선': HUE.cyan,
  '5호선': HUE.violet,
  '6호선': HUE.amber,
  '7호선': HUE.teal,
  '8호선': HUE.magenta,
  '9호선': HUE.amber,
  신분당선: HUE.red,
  신림선: HUE.cyan,
  우이신설선: HUE.teal,
};
const STEP = 24; // m, 점 사이
const SIDE = 6; // m, 옆으로 비켜서는 한 칸
const REACH = 8; // 칸
const MIN_RUN = 14; // 점
const CROSS = 30; // m, 이보다 가까운 두 노선은 높이를 달리한다
const CLEAR = 12.5; // m, 겹치는 튜브의 축 사이
const RAMP = 5; // 점, 넘어가는 비탈의 절반
export const STATION = { w: 104, d: 30 }; // m
const STOP_REACH = 110; // m, 선로의 역에서 새 역까지
const STOP_GAP = 170; // m, 역끼리

const gap = (a: P2, b: P2): number => Math.hypot(a.x - b.x, a.z - b.z);

export function resample(pts: readonly P2[], step: number): P2[] {
  const total = pts.slice(1).reduce((n, p, i) => n + gap(pts[i] as P2, p), 0);
  const n = Math.max(1, Math.round(total / step));
  const out: P2[] = [];
  let i = 0;
  let done = 0;
  for (let k = 0; k <= n; k++) {
    const at = (total * k) / n;
    while (i < pts.length - 2 && done + gap(pts[i] as P2, pts[i + 1] as P2) < at)
      done += gap(pts[i] as P2, pts[++i] as P2);
    const [a, b] = [pts[i] as P2, pts[i + 1] as P2];
    const t = Math.min(1, (at - done) / (gap(a, b) || 1));
    out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
  }
  return out;
}

const soften = (pts: readonly P2[], times: number): P2[] => {
  let out = [...pts];
  for (let k = 0; k < times; k++)
    out = out.map((p, i) => {
      const [a, b] = [out[i - 1], out[i + 1]];
      return a && b ? { x: (a.x + 2 * p.x + b.x) / 4, z: (a.z + 2 * p.z + b.z) / 4 } : p;
    });
  return out;
};

const boxAt = (pts: readonly P2[], i: number): Rect => {
  const [a, b] = [pts[Math.max(0, i - 1)] as P2, pts[Math.min(pts.length - 1, i + 1)] as P2];
  return { ...(pts[i] as P2), w: STEP, d: 12, rot: Math.atan2(-(b.z - a.z), b.x - a.x) };
};

// 점마다 옆으로 비켜설 칸을 고른다. 막힌 곳을 피하고, 길 위를 좋아하고, 급히 꺾지 않는다
function settle(track: readonly P2[], y: (p: P2) => number, w: LineWorld): P2[] {
  const n = 2 * REACH + 1;
  const spots = track.map((p, i) => {
    const box = boxAt(track, i);
    const side = { x: Math.sin(box.rot), z: Math.cos(box.rot) };
    return Array.from({ length: n }, (_, k) => {
      const off = (k - REACH) * SIDE;
      const q = { x: p.x + side.x * off, z: p.z + side.z * off };
      const cost = w.blocked({ ...box, ...q }, y(q)) ? 60 : w.street(q) ? 0 : 0.8;
      return { q, cost: cost + Math.abs(off) * 0.012 };
    });
  });
  let sum = (spots[0] ?? []).map((s) => s.cost);
  const from: number[][] = [];
  for (const row of spots.slice(1)) {
    const back: number[] = [];
    sum = row.map((s, k) => {
      let best = Infinity;
      for (let j = Math.max(0, k - 2); j <= Math.min(n - 1, k + 2); j++) {
        const c = (sum[j] as number) + (k - j) ** 2 * 0.35;
        if (c < best) [best, back[k]] = [c, j];
      }
      return best + s.cost;
    });
    from.push(back);
  }
  let k = sum.indexOf(Math.min(...sum));
  const out: P2[] = [];
  for (let i = spots.length - 1; i >= 0; i--) {
    out.push((spots[i]?.[k] as { q: P2 }).q);
    k = from[i - 1]?.[k] ?? k;
  }
  return soften(out.reverse(), 2);
}

// 타일이 있는 동안 이어지는 토막
function insideRuns(pts: readonly P2[], covers: (p: P2) => boolean): P2[][] {
  const out: P2[][] = [[]];
  for (const p of pts) {
    if (covers(p)) out[out.length - 1]?.push(p);
    else if (out[out.length - 1]?.length) out.push([]);
  }
  return out.filter((r) => r.length >= MIN_RUN);
}

export function planLines(subway: WorldSubway, w: LineWorld): PlacedLine[] {
  const out: PlacedLine[] = [];
  for (const line of subway.lines) {
    const hue = HUES[line.name];
    if (hue === undefined) continue;
    for (const route of line.routes) {
      const path: P2[] = [];
      for (let i = 0; i + 1 < route.path.length; i += 2)
        path.push({ x: route.path[i] as number, z: route.path[i + 1] as number });
      if (path.length < 2) continue;
      if (route.loop) path.push(path[0] as P2);
      const stops = route.stops.flatMap(([s]) => subway.stations[s] ?? []);
      for (const run of insideRuns(resample(path, STEP), (p) => w.covers(p))) {
        const track = soften(run, 3);
        const base = (p: P2): number => w.ground(p.x, p.z) + LEVELS[0];
        const pts = settle(track, base, w);
        const lifts = climb(pts, out, w);
        const lift = Math.max(...lifts);
        const floor = pts.map((p) => w.ground(p.x, p.z));
        const ys = floor.map((v, i) => Math.max(v, mean(floor, i, 6)) + (lifts[i] as number));
        let part: number[] = [];
        const flush = (): void => {
          if (part.length / 3 >= MIN_RUN)
            out.push({ tube: { name: line.name, hue, lift, pts: part, posts: [] }, stops });
          part = [];
        };
        pts.forEach((p, i) => {
          if (w.blocked(boxAt(pts, i), ys[i] as number)) flush();
          else part.push(p.x, ys[i] as number, p.z);
        });
        flush();
      }
    }
  }
  return out;
}

const mean = (v: readonly number[], i: number, half: number): number => {
  const part = v.slice(Math.max(0, i - half), i + half + 1);
  return part.reduce((q, u) => q + u, 0) / part.length;
};

// 먼저 놓은 튜브와 만나는 점을 위층으로 올리고 앞뒤를 비탈로 잇는다
function climb(pts: readonly P2[], placed: readonly PlacedLine[], w: LineWorld): number[] {
  const need = pts.map((p) => {
    const ys: number[] = [];
    for (const { tube } of placed)
      for (let i = 0; i < tube.pts.length; i += 3)
        if (gap(p, { x: tube.pts[i] as number, z: tube.pts[i + 2] as number }) < CROSS)
          ys.push(tube.pts[i + 1] as number);
    const base = w.ground(p.x, p.z);
    const open = LEVELS.find((l) => ys.every((y) => Math.abs(base + l - y) >= CLEAR));
    return open ?? LEVELS[LEVELS.length - 1] ?? 0;
  });
  const wide = need.map((_, i) => Math.max(...need.slice(Math.max(0, i - RAMP), i + RAMP + 1)));
  return wide.map((_, i) => mean(wide, i, RAMP));
}

export function planStations(lines: readonly PlacedLine[], w: LineWorld): PlanStation[] {
  const out: PlanStation[] = [];
  for (const { tube, stops } of lines) {
    const pts: P2[] = [];
    for (let i = 0; i < tube.pts.length; i += 3)
      pts.push({ x: tube.pts[i] as number, z: tube.pts[i + 2] as number });
    for (const stop of stops) {
      let best: { cost: number; q: PlanStation } | null = null;
      for (let i = 3; i + 3 < pts.length; i++) {
        const p = pts[i] as P2;
        const d = gap(p, stop);
        if (d > STOP_REACH) continue;
        const y = tube.pts[i * 3 + 1] as number;
        const [a, b] = [pts[i - 2] as P2, pts[i + 2] as P2];
        const rot = Math.atan2(-(b.z - a.z), b.x - a.x);
        const bend = Math.abs(gap(a, p) + gap(p, b) - gap(a, b)); // 곧은 곳에 세운다
        const hit = w.blocked({ ...p, ...STATION, rot }, y);
        const cost = d + bend * 30;
        if (hit || (best && cost >= best.cost)) continue;
        const { name, hue, lift } = tube;
        best = { cost, q: { name: stop.name, line: name, hue, lift, ...p, y, rot, lifts: [] } };
      }
      const q = best?.q;
      if (q && !out.some((o) => gap(o, q) < STOP_GAP || o.name === q.name)) out.push(q);
    }
  }
  return out;
}
