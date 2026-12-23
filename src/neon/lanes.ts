import * as THREE from 'three';
import {
  bridgeDeckY,
  type Bridge,
  type Highway,
  type Road,
  type SkyLane,
  type Vec3,
} from '../city/layout';
import { bridgeLanes } from '../infra/bridges';
import { BANK_PACK } from './glsl';
import { smoothstep } from '../city/math';
import { GridHash, segmentBounds } from '../city/spatial';
import {
  roadLanes,
  roadMeshOf,
  tJunction,
  type RoadMesh,
  type TJunction,
} from '../buildings/roads';
import { laneSplit } from '../buildings/laneSplit';
import { createRng } from '../core/random';
import { isDivided, laneOffsets } from '../infra/profile';

export interface Path {
  id: string;
  points: Vec3[];
  length: number;
  closed: boolean;
  kind: 'ground' | 'bridge' | 'highway' | 'flying' | 'rail';
  oneWay?: 1 | -1;
  fade: number;
  altitude?: readonly [number, number];
  arterial?: boolean; // 차량 상한에서도 간선은 유지
  lanes?: number; // 지상 대로의 한 방향 차로 수(폭 WIDE_ROAD_M 이상)
  hidden?: number; // m, 열린 경로 끝 뒤에 차가 보이지 않게 달리는 길이(짧은 길의 횡단 빈틈, crossing.ts)
  laneOffs?: readonly number[]; // m, 대교 상판 차선(진행 방향 오른쪽 +), 두 방향이 거울상
  bank?: readonly number[]; // m/m, points마다 a → b 오른쪽으로 오르는 노면 가로 기울기
  width?: number; // m, 지상 도로 폭
}

export interface Vehicle {
  path: number;
  u0: number;
  speed: number; // 한 바퀴 / s. 궤적 차(sched)는 방향지시등 자리: 부호는 도는 쪽(+ 오른쪽), 크기는 호 가운데(경로 비율), 직진은 0
  dir: 1 | -1;
  lane: number;
  lift: number;
  seed: number;
  sched?: { base: number; phase: number; back: number }; // 신호 궤적: 텍셀 번호, s, 앞차 뒤로 물러선 거리(경로 길이 비율)
}

export const LANE_W = 3.3;
export const CURB_GAP = 0.25; // m, 차 옆과 연석 사이
const CAR_HALF_LEN = 2.7; // m, 버스를 뺀 차의 반길이
export const WIDE_ROAD_M = 30; // 테헤란로, 세종대로, 강남대로 같은 대로
export const WIDE_CAP = 1600; // 대로 차량 상한, GROUND_CAP과 따로
const WIDE_DENSITY = 10; // 대/km/차로
const GROUND_DENSITY = 2.2;

// 한쪽 차로가 셋 이상인 간선의 맨 바깥 차로는 차를 비우고 청소·수거 로봇이 쓴다. 버스 정류장이 있는 쪽은 버스가 쓴다(signals.ts). 가운데선에서 m
export function serviceLane(r: Pick<Road, 'width' | 'kind'>): number | undefined {
  const arterial = r.kind === 'arterial';
  return laneSplit(roadLanes(r.width, arterial), arterial).service;
}

export const groundDensity = (p: Pick<Path, 'lanes'>): number =>
  p.lanes ? WIDE_DENSITY : GROUND_DENSITY;

export function resample(pts: readonly Vec3[], n: number): { points: Vec3[]; length: number } {
  const cum: number[] = [0];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1] as Vec3;
    const b = pts[i] as Vec3;
    cum.push((cum[i - 1] ?? 0) + Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z));
  }
  const length = cum[cum.length - 1] ?? 0;
  const out: Vec3[] = [];
  let j = 0;
  for (let k = 0; k < n; k++) {
    const s = n > 1 ? (length * k) / (n - 1) : 0;
    while (j < pts.length - 2 && (cum[j + 1] ?? 0) < s) j++;
    const a = pts[j] as Vec3;
    const b = pts[j + 1] ?? a;
    const span = (cum[j + 1] ?? 0) - (cum[j] ?? 0);
    const t = span > 0 ? (s - (cum[j] ?? 0)) / span : 0;
    out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t });
  }
  return { points: out, length };
}

export function endFade(u: number, path: Pick<Path, 'closed' | 'fade' | 'length'>): number {
  if (path.closed || path.fade <= 0) return 1;
  const f = Math.min(0.45, path.fade / Math.max(path.length, 1e-6));
  return smoothstep(0, f, u) * smoothstep(1, 1 - f, u);
}

export const ROAD_SAMPLE_M = 3;
const ROAD_FLAT_TOL = 0.005;

const OVERLAP_STEP = 1.5; // m, 교차로에서 다른 도로 메시와 비교하는 가로 간격

type RoadY = (x: number, z: number, road: Road) => number;

const PITCH_ITERS = 2;
const BANK_PITCH = 0.45; // 가로 기울기 변화로 바깥 차로가 묻히는 만큼의 몫. 다 올리면 안쪽 차로가 FLOAT_TOL보다 뜬다

// 차는 앞뒤로 곧은 판이라 세로로 꺾이는 곳에서 앞뒤 끝(±CAR_HALF_LEN)이 면 밑으로 들어간다: 셰이더처럼 이웃 두 점의 기울기로 끝 높이를 놓고 모자란 만큼 올린다
function pitchLift(
  pts: Vec3[],
  top: readonly number[],
  bank: readonly number[],
  ds: number,
  edge: number, // m, 가장 바깥 차 옆
): void {
  const n = pts.length - 1;
  const lerp = (arr: readonly number[], s: number): number => {
    const f = Math.min(Math.max(s / ds, 0), n);
    const i = Math.min(Math.floor(f), n - 1);
    const a = arr[i] as number;
    return a + ((arr[i + 1] ?? a) - a) * (f - i);
  };
  for (let it = 0; it < PITCH_ITERS; it++) {
    const add = pts.map((p, i) => {
      const lo = pts[Math.max(0, i - 1)] as Vec3;
      const hi = pts[Math.min(n, i + 1)] as Vec3;
      const m = (hi.y - lo.y) / ((Math.min(n, i + 1) - Math.max(0, i - 1)) * ds || 1);
      const b = bank[i] as number;
      let need = 0;
      for (const e of [CAR_HALF_LEN, -CAR_HALF_LEN]) {
        const s = i * ds + e;
        if (s < 0 || s > n * ds) continue;
        const db = lerp(bank, s) - b; // 가로 기울기가 바뀌면 바깥 차로의 세로 기울기가 가운데와 다르다
        need = Math.max(need, lerp(top, s) + Math.abs(db) * edge * BANK_PITCH - (p.y + m * e));
      }
      return need;
    });
    pts.forEach((p, i) => (p.y += add[i] as number));
  }
}

// 다음 차례까지 기다린다. setTimeout(0)은 이어지면 브라우저가 매번 4 ms를 쉬게 한다
const turn = (): Promise<void> =>
  new Promise((done) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      done();
    };
    port2.postMessage(0);
  });

// 생성기를 한 번에 sliceMs씩 돌려 프레임을 막지 않는다
export async function later<T>(steps: Generator<void, T>, sliceMs = 6): Promise<T> {
  for (;;) {
    const t0 = performance.now();
    let r = steps.next();
    while (!r.done && performance.now() - t0 < sliceMs) r = steps.next();
    if (r.done) return r.value;
    await turn();
  }
}

export function groundPaths(roads: readonly Road[], roadY: RoadY): Path[] {
  const steps = groundPathSteps(roads, roadY);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

interface RoadFace {
  len: number;
  ux: number;
  uz: number;
  mesh: RoadMesh; // buildRoads가 그린 차도 면(roadY로 잰 꼭짓점)
  level: number | undefined; // 면 전체가 한 높이면 그 높이
}

export function* groundPathSteps(roads: readonly Road[], roadY: RoadY): Generator<void, Path[]> {
  const out: Path[] = [];
  const drawn = roads.filter(
    (r) => r.kind !== 'stair' && Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z) >= 0.5,
  );
  const grid = new GridHash();
  drawn.forEach((r, i) => grid.insert(i, segmentBounds(r.a, r.b, r.width / 2)));
  const faces = new Map<Road, RoadFace>();
  const faceOf = (o: Road): RoadFace => {
    let f = faces.get(o);
    if (!f) {
      const len = Math.hypot(o.b.x - o.a.x, o.b.z - o.a.z);
      const mesh = roadMeshOf(o, roadY);
      const level = mesh.y(0, 0);
      const even = mesh.s.every((s) =>
        [-o.width / 2, o.width / 2].every((l) => mesh.y(s, l) === level),
      );
      f = {
        len,
        ux: (o.b.x - o.a.x) / len,
        uz: (o.b.z - o.a.z) / len,
        mesh,
        level: even ? level : undefined,
      };
      faces.set(o, f);
    }
    return f;
  };
  const roadMeshY = (o: Road, s: number, l: number): number => {
    const f = faceOf(o);
    return f.level ?? f.mesh.y(s, l);
  };
  const meshY = (o: Road, x: number, z: number): number | null => {
    const { len, ux, uz, mesh, level } = faceOf(o);
    const s = (x - o.a.x) * ux + (z - o.a.z) * uz;
    const l = -(x - o.a.x) * uz + (z - o.a.z) * ux;
    if (s < 0 || s > len || Math.abs(l) > o.width / 2) return null;
    return level ?? mesh.y(s, l);
  };
  for (const r of roads) {
    if (r.kind !== 'arterial' && r.kind !== 'street') continue;
    const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
    if (len < 40) continue;
    yield;
    const add = (points: Vec3[], bank?: number[]): void => {
      out.push({
        id: `road-${r.id}`,
        points,
        ...(bank ? { bank } : {}),
        length: len,
        closed: false,
        kind: 'ground',
        fade: 10,
        arterial: r.kind === 'arterial',
        width: r.width,
        ...(r.width >= WIDE_ROAD_M
          ? { lanes: roadLanes(r.width, r.kind === 'arterial').length }
          : {}),
      });
    };
    const around = grid
      .query(segmentBounds(r.a, r.b, r.width))
      .map((q) => drawn[q] as Road)
      .filter((o) => o !== r);
    const { level } = faceOf(r);
    if (level !== undefined && around.every((o) => faceOf(o).level === level)) {
      add([r.a, r.b].map((e) => ({ x: e.x, y: level, z: e.z }))); // 이 길도 닿는 길도 평평하면 잴 것이 없다
      continue;
    }
    const n = Math.max(1, Math.ceil(len / ROAD_SAMPLE_M));
    const hw = r.width / 2;
    const ux = (r.b.x - r.a.x) / len;
    const uz = (r.b.z - r.a.z) / len;
    const base: number[] = [];
    const bank: number[] = [];
    const lifts: number[] = [];
    const e = Math.max(0, hw - CURB_GAP);
    const k = Math.max(1, Math.ceil((2 * e) / OVERLAP_STEP));
    const tees: TJunction[] = []; // 끝이 큰길 차도 안에서 멈추는 T자: 연석선 너머는 자기 면을 그리지 않아 큰길 면을 탄다
    for (const end of [r.a, r.b])
      for (const q of grid.query({
        minX: end.x - 1,
        maxX: end.x + 1,
        minZ: end.z - 1,
        maxZ: end.z + 1,
      })) {
        const t = tJunction(r, drawn[q] as Road);
        if (t && !tees.some((u) => u.end === t.end)) tees.push(t);
      }
    const cutBy = (s: number, l: number): Road | undefined =>
      tees.find((t) => {
        const at = t.sl + ((t.sr - t.sl) * (l + hw)) / (2 * hw); // 연석선은 비스듬해 가장자리마다 자르는 거리가 다르다
        return t.end === 'b' ? s > at : s < at;
      })?.r;
    for (let i = 0; i <= n; i++) {
      const s = (len * i) / n;
      const x = r.a.x + ux * s;
      const z = r.a.z + uz * s;
      // 차는 가로로 곧은 판이라 차도 면(roadMeshY)에 최소제곱 직선을 맞추고, 그보다 높은 면(교차로의 다른 도로 포함)만큼 올린다
      const ls: number[] = [];
      const hs: number[] = [];
      for (let j = 0; j <= k; j++) {
        const l = -e + (2 * e * j) / k;
        const cut = cutBy(s, l);
        ls.push(l);
        hs.push((cut && meshY(cut, x - uz * l, z + ux * l)) ?? roadMeshY(r, s, l));
      }
      const lm = ls.reduce((p, q) => p + q, 0) / ls.length;
      const hm = hs.reduce((p, q) => p + q, 0) / hs.length;
      let num = 0;
      let den = 0;
      ls.forEach((l, j) => {
        num += (l - lm) * ((hs[j] as number) - hm);
        den += (l - lm) * (l - lm);
      });
      const b = den > 0 ? num / den : 0;
      const y = hm - b * lm;
      let lift = 0;
      const others = grid
        .query({ minX: x - e, maxX: x + e, minZ: z - e, maxZ: z + e })
        .map((q) => drawn[q] as Road)
        .filter((o) => o !== r);
      ls.forEach((l, j) => {
        lift = Math.max(lift, (hs[j] as number) - (y + b * l));
        for (const o of others) {
          const h = meshY(o, x - uz * l, z + ux * l);
          if (h !== null) lift = Math.max(lift, h - (y + b * l));
        }
      });
      base.push(y);
      bank.push(b);
      lifts.push(lift);
    }
    const reach = Math.ceil(CAR_HALF_LEN / (len / n)); // 차 앞뒤가 먼저 교차로에 들어간다
    const pts: Vec3[] = base.map((y, i) => {
      let lift = 0;
      for (let j = Math.max(0, i - reach); j <= Math.min(n, i + reach); j++)
        lift = Math.max(lift, lifts[j] as number);
      const s = (len * i) / n;
      return { x: r.a.x + ux * s, y: y + lift, z: r.a.z + uz * s };
    });
    pitchLift(
      pts,
      base.map((y, i) => y + (lifts[i] as number)),
      bank,
      len / n,
      e,
    );
    const first = pts[0];
    const last = pts[n];
    if (!first || !last) continue;
    const y0 = first.y;
    const y1 = last.y;
    const b0 = bank[0] as number;
    const b1 = bank[n] as number;
    const straight = pts.every(
      (p, i) =>
        Math.abs(p.y - (y0 + ((y1 - y0) * i) / n)) < ROAD_FLAT_TOL &&
        Math.abs((bank[i] as number) - (b0 + ((b1 - b0) * i) / n)) * hw < ROAD_FLAT_TOL,
    );
    const flat = bank.every((b) => b === 0);
    add(straight ? [first, last] : pts, flat ? undefined : straight ? [b0, b1] : bank);
  }
  return out;
}

const BRIDGE_STEP = 2; // m
const BRIDGE_MAX_SAMPLES = 512; // 경로 텍스처 폭, 넘으면 packPaths가 다시 뽑아 보정이 깨진다
const BRIDGE_SUB = 8;

// 대교 위층의 차로: 상판 높이는 그 다리의 bridgeDeckY만 쓴다(deckHeightAt은 위를 지나는 고가까지 잡는다)
export function bridgePaths(bridges: readonly Bridge[]): Path[] {
  const out: Path[] = [];
  for (const br of bridges) {
    const laneOffs = bridgeLanes(br).filter((o) => o > 0);
    if (laneOffs.length === 0) continue; // 철도 전용교
    const len = Math.hypot(br.landB.x - br.landA.x, br.landB.z - br.landA.z);
    const n = Math.min(BRIDGE_MAX_SAMPLES, Math.ceil(len / BRIDGE_STEP) + 1);
    const xz = (t: number): [number, number] => [
      br.landA.x + (br.landB.x - br.landA.x) * t,
      br.landA.z + (br.landB.z - br.landA.z) * t,
    ];
    const deck = (t: number): number => {
      const [x, z] = xz(t);
      return Math.max(0, bridgeDeckY(br, x, z) ?? 0);
    };
    const ys = Array.from({ length: n }, (_, i) => deck(i / (n - 1)));
    const lift = new Array<number>(n).fill(0);
    for (let i = 0; i + 1 < n; i++) {
      let worst = 0; // 교대에서 꺾이는 볼록한 곳은 현이 상판 밑으로 들어가 두 끝을 올린다
      for (let k = 1; k < BRIDGE_SUB; k++) {
        const f = k / BRIDGE_SUB;
        const chord = (ys[i] as number) * (1 - f) + (ys[i + 1] as number) * f;
        worst = Math.max(worst, deck((i + f) / (n - 1)) - chord);
      }
      lift[i] = Math.max(lift[i] as number, worst);
      lift[i + 1] = Math.max(lift[i + 1] as number, worst);
    }
    const points = ys.map((y, i) => {
      const [x, z] = xz(i / (n - 1));
      return { x, y: y + (lift[i] as number), z };
    });
    out.push({
      id: br.id,
      points,
      length: len,
      closed: false,
      kind: 'bridge',
      fade: 12,
      laneOffs,
    });
  }
  return out;
}

const RAIL_MAX_SAMPLES = 512;

export function railPaths(
  tracks: ReadonlyMap<string, readonly { points: readonly Vec3[] }[]>,
): Path[] {
  const out: Path[] = [];
  for (const [id, list] of tracks) {
    list.forEach((t, i) => {
      if (t.points.length < 2) return;
      let len = 0; // 경로 셰이더는 등간격을 가정
      t.points.forEach((q, k) => {
        const p = t.points[k - 1];
        if (p) len += Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z);
      });
      if (len < 2) return;
      const r = resample([...t.points], Math.min(RAIL_MAX_SAMPLES, Math.ceil(len / 2) + 1));
      out.push({
        id: `rail-${id}-${i}`,
        points: r.points,
        length: r.length,
        closed: false,
        kind: 'rail',
        fade: 40,
        oneWay: i % 2 === 0 ? 1 : -1,
      });
    });
  }
  return out;
}

const SKY_SAMPLES_PER_100M = 4;

// 드론 경로 y는 0, altitude는 절대 높이 범위
export function skyPaths(lanes: readonly SkyLane[]): Path[] {
  const out: Path[] = [];
  for (const lane of lanes) {
    if (lane.points.length < 2) throw new Error(`sky lane ${lane.id} has fewer than 2 points`); // 조용히 사라지지 않게
    let pts: Vec3[]; // clearance를 잰 그 표본
    if (lane.samples && lane.samples.length >= 2) {
      pts = lane.samples.map((p) => ({ x: p.x, y: 0, z: p.z }));
    } else {
      const curve = new THREE.CatmullRomCurve3(
        lane.points.map((p) => new THREE.Vector3(p.x, 0, p.z)),
        lane.closed,
        'centripetal',
      );
      const n = Math.max(8, Math.round((curve.getLength() / 100) * SKY_SAMPLES_PER_100M));
      pts = curve.getSpacedPoints(n).map((v) => ({ x: v.x, y: 0, z: v.z }));
    }
    const r = resample(pts, pts.length); // 셰이더가 fract로 감음
    out.push({
      id: lane.id,
      points: r.points,
      length: r.length,
      closed: lane.closed,
      kind: 'flying',
      fade: lane.closed ? 0 : 30,
      altitude: lane.altitude,
    });
  }
  return out;
}

export function highwayPath(
  id: string,
  samples: readonly Vec3[],
  closed: boolean,
  kind: Path['kind'] = 'highway',
): Path {
  const r = resample(samples, Math.max(2, samples.length));
  return { id, points: r.points, length: r.length, closed, kind, fade: closed ? 0 : 30 };
}

export interface StreamOptions {
  seed?: number;
  density?: Partial<Record<Path['kind'], number>>;
  groundCap?: number;
  fleet?: Fleet; // 주면 좁은 고가·대교 차로의 안쪽에 넓은 차를 두지 않고, 군집 주행과 화물 포드 열차를 만든다
}

export interface Fleet {
  wid: (seed: number) => number; // m
  len: (seed: number) => number; // m
  widest: number;
  seedOf: (model: 'pod' | 'taxi' | 'cargo', q: number) => number; // 그 차종이 되는 시드, q는 0 이상 정수
}

const GOLDEN = 0.618;
const PLATOON_SHARE = 0.3; // 고가·대교 차로 가운데 자율주행 군집이 달리는 몫
const TRAIN_SHARE = 0.15; // 무인 화물 포드 열차가 달리는 몫
const PLATOON_GAP_M = 2.2; // 군집 안 앞뒤 차 사이
const TRAIN_GAP_M = 1.4; // 화물 포드 열차의 칸 사이

// laneOffsets: +는 진행 방향 오른쪽, 역방향은 거울상
export function laneSlots(
  p: Path,
  hw: ReadonlyMap<string, Highway>,
): { dir: 1 | -1; lane: number }[] {
  const both = (offs: number[]): { dir: 1 | -1; lane: number }[] =>
    ([1, -1] as const).flatMap((dir) => offs.map((lane) => ({ dir, lane })));
  if (p.kind === 'flying') return both([0]);
  if (p.kind === 'rail') return [{ dir: p.oneWay ?? 1, lane: 0 }];
  if (p.kind === 'ground' && p.oneWay) return [{ dir: p.oneWay, lane: 0 }]; // 도는 차의 경로는 차로 가운데를 바로 지난다
  if (p.kind === 'ground') {
    const { cars, service } = laneSplit(
      roadLanes(p.width ?? 2 * LANE_W, !!p.arterial),
      !!p.arterial,
    );
    return both(service === undefined ? cars : [...cars, service]); // 칠한 차선 가운데
  }
  if (p.kind === 'bridge') return both([...(p.laneOffs ?? [LANE_W * 0.5, LANE_W * 1.5])]);
  const h = hw.get(p.id);
  if (!h) return both([LANE_W * 0.5]);
  const offs = laneOffsets(h);
  if (!isDivided(h)) return offs.map((lane) => ({ dir: 1 as const, lane }));
  return both(offs.filter((o) => o > 0));
}

const SPEED_KMH: Readonly<Record<Path['kind'], readonly [number, number]>> = {
  ground: [30, 50],
  flying: [110, 160],
  rail: [55, 75],
  bridge: [65, 100],
  highway: [65, 100],
};

export const GROUND_CAP = 1200; // ART_DIRECTION 6.2
const MIN_HEADWAY_M = 14; // 버스 길이 11 + 여유
export const SIDE_GAP_M = 0.6; // 같은 방향 옆 차로 차 사이

// 고가와 대교의 좁은 차로: 넓은 차(버스, 2층 버스)는 바깥 차로만 달려 옆 차와 SIDE_GAP_M을 지킨다. 안쪽 차로에 허용하는 폭
function innerWidth(
  slots: readonly { dir: 1 | -1; lane: number }[],
  dir: 1 | -1,
  widest: number,
): number {
  const offs = slots
    .filter((q) => q.dir === dir)
    .map((q) => q.lane)
    .sort((a, b) => a - b);
  let s = Infinity;
  for (let i = 1; i < offs.length; i++)
    s = Math.min(s, (offs[i] as number) - (offs[i - 1] as number));
  return 2 * (s - SIDE_GAP_M) - widest;
}

export function vehicleStreams(
  paths: readonly Path[],
  highways: readonly Highway[],
  opts: StreamOptions = {},
): Vehicle[] {
  const rng = createRng(opts.seed ?? 6060);
  const hw = new Map(highways.map((h) => [h.id, h]));
  const density = {
    ground: GROUND_DENSITY,
    bridge: 11,
    highway: 14,
    flying: 3,
    rail: 1.2,
    ...opts.density,
  };
  const perKm = (p: Path): number =>
    p.kind === 'ground' && p.lanes ? WIDE_DENSITY : density[p.kind];
  const perLane = (p: Path): number => Math.max(1, Math.round((perKm(p) * p.length) / 1000));
  const slotCars = (list: readonly Path[]): number =>
    list.reduce((n, p) => n + perLane(p) * laneSlots(p, hw).length, 0);
  // 상한 초과 시 이면도로부터 줄이고 간선은 혼자 넘칠 때만. 대로는 따로 WIDE_CAP
  const groundCount = (art: boolean): number =>
    slotCars(paths.filter((p) => p.kind === 'ground' && !p.lanes && !!p.arterial === art));
  const wideCars = slotCars(paths.filter((p) => p.kind === 'ground' && !!p.lanes));
  const wideScale = Math.min(1, WIDE_CAP / Math.max(1, wideCars));
  const arterialCars = groundCount(true);
  const sideCars = groundCount(false);
  const cap = opts.groundCap ?? GROUND_CAP;
  let sideScale = 1;
  let mainScale = 1;
  if (arterialCars + sideCars > cap) {
    mainScale = Math.min(1, cap / Math.max(1, arterialCars));
    sideScale = sideCars > 0 ? Math.max(0, (cap - arterialCars * mainScale) / sideCars) : 1;
  }
  const out: Vehicle[] = [];
  const carry = { main: 0, side: 0, wide: 0 };
  paths.forEach((p, pi) => {
    let groundSpeed = 0;
    const flow = new Map<1 | -1, { speed: number; base: number; lanes: number }>();
    const slots = laneSlots(p, hw);
    const deck = p.kind === 'bridge' || p.kind === 'highway';
    for (const slot of slots) {
      const outer = Math.max(...slots.filter((q) => q.dir === slot.dir).map((q) => q.lane));
      const F = opts.fleet;
      const maxWid =
        F && deck && slot.lane < outer ? innerWidth(slots, slot.dir, F.widest) : Infinity;
      let count = perLane(p);
      const scale =
        p.kind !== 'ground' ? 1 : p.lanes ? wideScale : p.arterial ? mainScale : sideScale;
      if (scale < 1) {
        const key = p.lanes ? 'wide' : p.arterial ? 'main' : 'side'; // 짧은 길이 모두 0대가 되지 않게 소수를 넘김
        carry[key] += count * scale;
        count = Math.floor(carry[key]);
        carry[key] -= count;
      }
      const drawn = rng.range(...SPEED_KMH[p.kind]) / 3.6 / p.length;
      if (!groundSpeed) groundSpeed = drawn;
      const own = rng.next();
      const f = flow.get(slot.dir) ?? { speed: drawn, base: own, lanes: 0 };
      flow.set(slot.dir, f);
      const shift = (f.lanes++ * GOLDEN) % 1; // 차 간격의 몫. 고가와 대교는 한 방향이 한 속도라 차로끼리 엇갈린 채로 흐른다
      const speed = p.kind === 'ground' ? groundSpeed : deck ? f.speed : drawn; // 지상은 경로마다 한 속도: 빈틈이 주기로 돌아온다(crossing.ts)
      const base = deck ? f.base : own;
      const sway = deck ? 0.12 : 0.3;
      const [amin, amax] = p.altitude ?? [80, 260];
      const lift = p.kind === 'flying' ? rng.range(amin, amax) - (p.points[0]?.y ?? 0) : 0;
      const lane = p.kind === 'flying' ? rng.range(-6, 6) : slot.lane;
      const spacing = (p.length * pathLoop(p)) / Math.max(count, 1); // m, 같은 차로 차 사이 평균
      const jitter =
        p.kind === 'flying' ? 1 : Math.max(0, Math.min(1, (1 - MIN_HEADWAY_M / spacing) / 0.6)); // 같은 차로의 앞뒤 차가 겹치지 않게 흔들림을 줄인다
      const pickSeed = (): number => {
        let seed = rng.int(0, 1e6);
        for (let k = 0; k < 32 && F && F.wid(seed) > maxWid; k++) seed = rng.int(0, 1e6);
        return seed;
      };
      const roll = F && deck && count >= 6 ? rng.next() : 1;
      if (F && roll < PLATOON_SHARE + TRAIN_SHARE) {
        const train = roll >= PLATOON_SHARE;
        const loop = p.length * pathLoop(p);
        const sizes: number[] = [];
        for (let left = count; left > 0;) {
          const k = Math.min(left, train ? rng.int(3, 4) : rng.int(3, 5));
          sizes.push(k);
          left -= k;
        }
        sizes.forEach((k, g) => {
          let u = (base + (g + shift + rng.range(-sway, sway)) / sizes.length + 1) * loop; // m, 무리 맨 앞 차
          let prev = 0;
          for (let m = 0; m < k; m++) {
            const seed = F.seedOf(train ? 'cargo' : 'pod', rng.int(0, 9999));
            const len = F.len(seed);
            if (m > 0) u -= (prev + len) / 2 + (train ? TRAIN_GAP_M : PLATOON_GAP_M);
            prev = len;
            out.push({
              path: pi,
              u0: (((u / loop) % 1) + 1) % 1,
              speed,
              dir: slot.dir,
              lane,
              lift: 0,
              seed,
            });
          }
        });
        continue;
      }
      for (let k = 0; k < count; k++) {
        out.push({
          path: pi,
          u0: (base + (k + (deck ? shift : 0) + rng.range(-sway, sway) * jitter) / count + 1) % 1,
          speed,
          dir: slot.dir,
          lane,
          lift: p.kind === 'flying' ? lift + rng.range(-3, 3) : 0,
          seed: pickSeed(),
        });
      }
    }
  });
  return out;
}

// w = 점 수 + 0.5 + 가로 기울기: 셰이더는 floor로 점 수를, 나머지로 기울기를 읽는다
export const packW = (n: number, bank: number): number =>
  n + 0.5 + Math.max(-1, Math.min(1, bank)) * BANK_PACK; // m/m, ±1에서 자른다

export function packPaths(paths: readonly Path[], width: number): Float32Array {
  const data = new Float32Array(width * paths.length * 4);
  paths.forEach((p, row) => {
    const pts = p.points.length > width ? resample(p.points, width).points : p.points;
    const bankAt = (i: number): number => {
      const b = p.bank;
      if (!b || b.length < 2) return 0;
      const f = (i / Math.max(pts.length - 1, 1)) * (b.length - 1); // 지상 경로는 등간격이라 점 번호 비율이 곧 거리 비율
      const k = Math.min(Math.floor(f), b.length - 2);
      return (b[k] as number) + ((b[k + 1] as number) - (b[k] as number)) * (f - k);
    };
    pts.forEach((v, i) => {
      const o = (row * width + i) * 4;
      data[o] = v.x;
      data[o + 1] = v.y;
      data[o + 2] = v.z;
      data[o + 3] = packW(pts.length, bankAt(i));
    });
  });
  return data;
}

// 한 바퀴(u 0..1)가 덮는 길이 / 보이는 길이
export const pathLoop = (p: Pick<Path, 'closed' | 'hidden' | 'length'>): number =>
  p.closed || !p.hidden ? 1 : (p.length + p.hidden) / Math.max(p.length, 1e-6);

export function pathPoint(p: Path, u: number): Vec3 {
  const n = p.points.length;
  const f = Math.min(Math.max(u, 0), 1) * (n - 1);
  const i = Math.min(Math.floor(f), n - 2);
  const a = p.points[i] as Vec3;
  const b = p.points[i + 1] as Vec3;
  const t = f - i;
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
}
