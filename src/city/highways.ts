import { CatmullRomCurve3, Vector3 } from 'three';
import { pointSegmentDistance } from './math';
import { GridHash } from './spatial';
import {
  HALF_X,
  HALF_Z,
  riverFrame,
  riverNearest,
  riverOffset,
  bankPoint,
  riverSignedDistance,
  riverWidthAt,
  riverZ,
} from './river';
import type {
  Bridge,
  BridgeKind,
  BridgeMotif,
  Highway,
  HighwayKind,
  IslandId,
  Vec2,
  Vec3,
} from './types';

const CORRIDOR_MARGIN = 6; // m, 고가 상판 둘레의 건축 금지 여유

export const GANGBYEON_OFFSET = 30;
export const GANGBYEON_Y = 21; // m, 북쪽 대교 진입로(최고 약 13.3 m) 위로 MIN_ROAD_CLEARANCE를 지킨다
export const OLYMPIC_OFFSET = 30; // m, 남쪽 제방 밖. 지면 도로이고 남쪽 진입로가 그 위로 지난다
const OLYMPIC_Y = 0.3;
const OLYMPIC_WIDTH = 28;
const NAEBU_Y = 26;
const GANGBYEON_WIDTH = 26;
const RAMP_WIDTH = 10;

interface BridgeDef {
  id: string;
  name: string;
  kind: BridgeKind;
  motif: BridgeMotif;
  spans: number;
  x: number;
  deckY: number;
  lowerDeckY?: number;
  width: number;
  lanes: number;
  structureH: number;
  rail?: boolean;
  island?: IslandId;
  normalX?: number; // 이 x의 법선으로 건넌다(한강철교를 한강대교와 나란히)
}

const BRIDGE_DEFS: BridgeDef[] = [
  {
    id: 'br-seongsan',
    name: '성산대교',
    kind: 'deckArch',
    motif: 'cyanRib',
    spans: 5,
    x: -1453,
    deckY: 14,
    width: 28,
    lanes: 6,
    structureH: 12,
  },
  {
    id: 'br-yanghwa',
    name: '양화대교',
    kind: 'tiedArch',
    motif: 'whiteArch',
    spans: 6,
    x: -1279,
    deckY: 12,
    width: 32,
    lanes: 6,
    structureH: 14,
    island: 'seonyu',
  },
  {
    id: 'br-seogang',
    name: '서강대교',
    kind: 'tiedArch',
    motif: 'redArch',
    spans: 3,
    x: -925,
    deckY: 14,
    width: 26,
    lanes: 6,
    structureH: 55,
    island: 'bamseom',
  },
  {
    id: 'br-mapo',
    name: '마포대교',
    kind: 'girder',
    motif: 'textRail',
    spans: 6,
    x: -788,
    deckY: 12,
    width: 30,
    lanes: 8,
    structureH: 0,
  },
  {
    id: 'br-hangang-rail',
    name: '한강철교',
    kind: 'truss',
    motif: 'railTruss',
    spans: 7,
    x: -551,
    deckY: 12,
    width: 48,
    lanes: 4,
    structureH: 12,
    rail: true,
    normalX: -480,
    island: 'nodeul',
  },
  {
    id: 'br-hangang',
    name: '한강대교',
    kind: 'tiedArch',
    motif: 'whiteArch',
    spans: 6,
    x: -480,
    deckY: 12,
    width: 30,
    lanes: 6,
    structureH: 14,
    island: 'nodeul',
  },
  {
    id: 'br-banpo',
    name: '반포대교·잠수교',
    kind: 'doubleDeck',
    motif: 'fountain',
    spans: 8,
    x: 96,
    deckY: 16,
    lowerDeckY: 1,
    width: 30,
    lanes: 6,
    structureH: 6,
  },
  {
    id: 'br-dongho',
    name: '동호대교',
    kind: 'truss',
    motif: 'subwayDeck',
    spans: 5,
    x: 468,
    deckY: 12,
    width: 30,
    lanes: 6,
    structureH: 12,
    rail: true,
    normalX: 600, // 468의 법선은 강이 꺾여 남동으로 누워 성수대교 남단 진입로와 평면에서 겹친다
  },
  {
    id: 'br-seongsu',
    name: '성수대교',
    kind: 'truss',
    motif: 'orangeChord',
    spans: 4,
    x: 662,
    deckY: 12,
    width: 26,
    lanes: 4,
    structureH: 16,
  },
  {
    id: 'br-cheongdam',
    name: '청담대교',
    kind: 'doubleDeck',
    motif: 'subwayDeck',
    spans: 6,
    x: 1087,
    deckY: 14,
    lowerDeckY: 6,
    width: 28,
    lanes: 4,
    structureH: 6,
    rail: true,
  },
  {
    id: 'br-olympic',
    name: '올림픽대교',
    kind: 'cableStayed',
    motif: 'ringPylon',
    spans: 5,
    x: 1670,
    deckY: 14,
    width: 30,
    lanes: 6,
    structureH: 88,
  },
];

export const BRIDGE_RAMP_NORTH = 100; // m, 제방 밖 북쪽 진입로 길이(강변북로 너머까지)
export const BRIDGE_RAMP_SOUTH_MIN = 180; // m, 올림픽대로 위 클리어런스가 모자라면 southRamp가 더 늘린다
export const MAX_DECK_THICKNESS = 1.5; // m, 클리어런스 보장이 가정하는 상판 두께. infra 상판은 이보다 두꺼우면 안 된다
export const MIN_ROAD_CLEARANCE = 5; // m, 상판 아래와 그 밑 도로·상판 사이

export function bridgeDeckY(br: Bridge, x: number, z: number, margin = 0): number | null {
  const p = { x, z };
  if (pointSegmentDistance(p, br.landA, br.landB) > br.width / 2 + margin) return null;
  const ux = br.b.x - br.a.x;
  const uz = br.b.z - br.a.z;
  const span = Math.hypot(ux, uz);
  const s = ((x - br.a.x) * ux + (z - br.a.z) * uz) / span;
  if (s >= 0 && s <= span) return br.deckY;
  const rampA = Math.hypot(br.a.x - br.landA.x, br.a.z - br.landA.z);
  const rampB = Math.hypot(br.b.x - br.landB.x, br.b.z - br.landB.z);
  const over = s < 0 ? -s / rampA : (s - span) / rampB;
  if (over > 1 + 1e-9) return null; // 진입로 끝에서 반올림으로 1 + 1e-16이 나와도 상판으로 친다
  return Math.max(0, br.deckY * (1 - Math.min(1, over)));
}

let olympicCache: Vec3[] | null = null;
function olympicPoints(): Vec3[] {
  olympicCache ??= bankPoints(1, OLYMPIC_OFFSET, OLYMPIC_Y);
  return olympicCache;
}

let olympicSampleCache: Vec3[] | null = null;
function olympicSamples(): Vec3[] {
  olympicSampleCache ??= highwaySamples({ points: olympicPoints(), closed: false }, 4);
  return olympicSampleCache;
}

let olympicGrid: GridHash | null = null;

// 지면 도로가 올림픽대로(지면 고속도로) 차도와 방호벽 위로 지나는지. margin은 지면 도로 반폭(m)
export function onAtGradeHighway(x: number, z: number, margin: number): boolean {
  const pts = olympicSamples();
  if (!olympicGrid) {
    olympicGrid = new GridHash(32);
    pts.forEach((p, i) => olympicGrid?.insert(i, { minX: p.x, minZ: p.z, maxX: p.x, maxZ: p.z }));
  }
  const r = OLYMPIC_WIDTH / 2 + margin;
  for (const i of olympicGrid.query({
    minX: x - r - 4,
    minZ: z - r - 4,
    maxX: x + r + 4,
    maxZ: z + r + 4,
  })) {
    const a = pts[i] as Vec3;
    const b = pts[i + 1];
    if (b ? pointSegmentDistance({ x, z }, a, b) < r : Math.hypot(a.x - x, a.z - z) < r)
      return true;
  }
  return false;
}

function southRamp(c: Vec2, south: Vec2, half: number, width: number, deckY: number): number {
  const road = olympicSamples();
  const roadHalf = OLYMPIC_WIDTH / 2;
  let far = 0;
  for (const p of road) {
    const dx = p.x - c.x;
    const dz = p.z - c.z;
    const along = dx * south.x + dz * south.z - half;
    const lateral = Math.abs(-dx * south.z + dz * south.x);
    if (along > 0 && along < 600 && lateral < width / 2 + roadHalf) far = Math.max(far, along);
  }
  const keep = 1 - (MIN_ROAD_CLEARANCE + MAX_DECK_THICKNESS + OLYMPIC_Y) / deckY;
  return Math.max(BRIDGE_RAMP_SOUTH_MIN, Math.ceil((far + roadHalf) / keep) + 5);
}

function bankCrossing(c: Vec2, dir: Vec2): number {
  let lo = 0;
  let hi = 600;
  for (let i = 0; i < 40; i++) {
    const k = (lo + hi) / 2;
    if (riverSignedDistance(c.x + dir.x * k, c.z + dir.z * k) < 0) lo = k;
    else hi = k;
  }
  return (lo + hi) / 2;
}

export function makeBridges(): Bridge[] {
  return BRIDGE_DEFS.map((d) => {
    const c = riverOffset(d.x, 0);
    const { south } = riverFrame(d.normalX ?? d.x);
    const at = (k: number): Vec2 => ({ x: c.x + south.x * k, z: c.z + south.z * k });
    const kA = bankCrossing(c, { x: -south.x, z: -south.z });
    const kB = bankCrossing(c, south);
    const b: Bridge = {
      id: d.id,
      name: d.name,
      kind: d.kind,
      a: at(-kA),
      b: at(kB),
      landA: at(-kA - BRIDGE_RAMP_NORTH),
      landB: at(kB + southRamp(c, south, kB, d.width, d.deckY)),
      deckY: d.deckY,
      width: d.width,
      lanes: d.lanes,
      structureH: d.structureH,
      spans: d.spans,
      rail: d.rail ?? false,
      motif: d.motif,
    };
    if (d.lowerDeckY !== undefined) b.lowerDeckY = d.lowerDeckY;
    if (d.island) b.island = d.island;
    return b;
  });
}

function bankPoints(side: -1 | 1, outside: number, y: number): Vec3[] {
  let pts: Vec2[] = [];
  for (let x = -HALF_X - 150; x <= HALF_X + 150 + 1e-6; x += 25)
    pts.push(bankPoint(x, side, outside));
  for (let iter = 0; iter < 160; iter++) {
    const next = pts.map((p, i) => {
      if (i === 0 || i === pts.length - 1) return p;
      const a = pts[i - 1] as Vec2;
      const b = pts[i + 1] as Vec2;
      return { x: (a.x + 2 * p.x + b.x) / 4, z: (a.z + 2 * p.z + b.z) / 4 };
    });
    pts = next.map((p) => {
      const n = riverNearest(p.x, p.z);
      const want = riverWidthAt(n.cx) / 2 + outside;
      if (n.d >= want) return p;
      const c = { x: n.cx, z: riverZ(n.cx) };
      const len = Math.hypot(p.x - c.x, p.z - c.z) || 1;
      return { x: c.x + ((p.x - c.x) / len) * want, z: c.z + ((p.z - c.z) / len) * want };
    });
  }
  return pts
    .filter((_, i) => i % 4 === 0 || i === pts.length - 1)
    .map((p) => ({ x: p.x, y, z: p.z }));
}

function bezierPoints(p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, n = 12): Vec3[] {
  return Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1);
    const u = 1 - t;
    const w0 = u * u * u;
    const w1 = 3 * u * u * t;
    const w2 = 3 * u * t * t;
    const w3 = t * t * t;
    return {
      x: w0 * p0.x + w1 * p1.x + w2 * p2.x + w3 * p3.x,
      y: p0.y + (p3.y - p0.y) * t,
      z: w0 * p0.z + w1 * p1.z + w2 * p2.z + w3 * p3.z,
    };
  });
}

const v3 = (x: number, z: number, y = NAEBU_Y): Vec3 => ({ x, y, z });

const NAEBU_W: Vec3[] = [
  v3(-1480, -880),
  v3(-1390, -990),
  v3(-1270, -1080),
  v3(-1120, -1160),
  v3(-990, -1240),
  v3(-910, -1360),
];

const NAEBU_E: Vec3[] = [
  v3(250, -1360),
  v3(330, -1150),
  v3(430, -970),
  v3(620, -720),
  v3(780, -540),
  v3(900, -410),
];

function parentAt(parent: readonly Vec3[], x: number): { p: Vec3; dir: Vec2 } {
  let k = 0;
  for (let i = 1; i < parent.length - 1; i++) {
    if (Math.abs((parent[i] as Vec3).x - x) < Math.abs((parent[k] as Vec3).x - x)) k = i;
  }
  const p = parent[k] as Vec3;
  const n = parent[k + 1] as Vec3;
  const len = Math.hypot(n.x - p.x, n.z - p.z);
  return { p, dir: { x: (n.x - p.x) / len, z: (n.z - p.z) / len } };
}

function tangentRamp(
  a: Vec3,
  da: Vec2,
  outA: number,
  b: Vec3,
  db: Vec2,
  outB: number,
  reach: number,
): Vec3[] {
  const left = (d: Vec2): Vec2 => ({ x: d.z, z: -d.x });
  const la = left(da);
  const lb = left(db);
  return bezierPoints(
    a,
    { x: a.x + da.x * reach + la.x * outA, y: 0, z: a.z + da.z * reach + la.z * outA },
    { x: b.x - db.x * reach + lb.x * outB, y: 0, z: b.z - db.z * reach + lb.z * outB },
    b,
    16,
  );
}

// 본선 상판 안에 든 진입로 구간은 본선 높이에 두고, 본선을 완전히 벗어난 뒤부터 길이에 비례해 오르내린다(진입로 링은 본선 안에서 그리지 않는다)
function holdOnParent(pts: Vec3[], parent: readonly Vec3[], clear: number): Vec3[] {
  const on = pts.map((p) => {
    let d = Infinity;
    for (let i = 1; i < parent.length; i++)
      d = Math.min(d, pointSegmentDistance(p, parent[i - 1] as Vec3, parent[i] as Vec3));
    return d < clear;
  });
  const fromStart = on[0] === true;
  const order = fromStart ? pts.map((_, i) => i) : pts.map((_, i) => pts.length - 1 - i);
  let k = 0;
  while (k + 1 < order.length && on[order[k + 1] as number]) k++;
  const first = pts[order[0] as number] as Vec3;
  const last = pts[order[order.length - 1] as number] as Vec3;
  const dist = [0];
  for (let j = 1; j < order.length; j++) {
    const a = pts[order[j - 1] as number] as Vec3;
    const b = pts[order[j] as number] as Vec3;
    dist.push((dist[j - 1] as number) + Math.hypot(b.x - a.x, b.z - a.z));
  }
  const d0 = dist[k] as number;
  const d1 = dist[order.length - 1] as number;
  const out = pts.map((p) => ({ ...p }));
  order.forEach((i, j) => {
    const t = j <= k || d1 <= d0 ? 0 : ((dist[j] as number) - d0) / (d1 - d0);
    (out[i] as Vec3).y = first.y + (last.y - first.y) * t;
  });
  return out;
}

const RAMP_CLEAR = (GANGBYEON_WIDTH + RAMP_WIDTH) / 2;

let gangbyeonCache: Vec3[] | null = null;
function gangbyeonPoints(): Vec3[] {
  gangbyeonCache ??= bankPoints(-1, GANGBYEON_OFFSET, GANGBYEON_Y);
  return gangbyeonCache;
}

function rampWest(): Vec3[] {
  const { p, dir } = parentAt(gangbyeonPoints(), -1800);
  const end = NAEBU_W[0] as Vec3;
  const nx = (NAEBU_W[1] as Vec3).x - end.x;
  const nz = (NAEBU_W[1] as Vec3).z - end.z;
  const nl = Math.hypot(nx, nz);
  const pts = tangentRamp(p, dir, 80, end, { x: nx / nl, z: nz / nl }, 0, 110);
  return holdOnParent(pts, gangbyeonPoints(), RAMP_CLEAR);
}

function rampEast(): Vec3[] {
  const start = NAEBU_E[NAEBU_E.length - 1] as Vec3;
  const prev = NAEBU_E[NAEBU_E.length - 2] as Vec3;
  const sl = Math.hypot(start.x - prev.x, start.z - prev.z);
  const { p, dir } = parentAt(gangbyeonPoints(), 1250);
  const pts = tangentRamp(
    start,
    { x: (start.x - prev.x) / sl, z: (start.z - prev.z) / sl },
    0,
    p,
    dir,
    80,
    110,
  );
  return holdOnParent(pts, gangbyeonPoints(), RAMP_CLEAR);
}

interface HwDef {
  id: string;
  name: string;
  kind: HighwayKind;
  points: Vec3[];
  closed: boolean;
  width: number;
  lanes: number;
  pillarSpacing: number;
}

function hwDefs(): HwDef[] {
  return [
    {
      id: 'hw-river-north',
      name: '강변북로',
      kind: 'elevated',
      points: gangbyeonPoints(),
      closed: false,
      width: GANGBYEON_WIDTH,
      lanes: 6,
      pillarSpacing: 36,
    },
    {
      id: 'hw-south',
      name: '올림픽대로',
      kind: 'atGrade',
      points: olympicPoints(),
      closed: false,
      width: OLYMPIC_WIDTH,
      lanes: 8,
      pillarSpacing: 0,
    },
    {
      id: 'hw-naebu-w',
      name: '내부순환로',
      kind: 'elevated',
      points: NAEBU_W,
      closed: false,
      width: 22,
      lanes: 4,
      pillarSpacing: 34,
    },
    {
      id: 'hw-naebu-e',
      name: '내부순환로',
      kind: 'elevated',
      points: NAEBU_E,
      closed: false,
      width: 22,
      lanes: 4,
      pillarSpacing: 34,
    },
    {
      id: 'hw-naebu-w-ramp',
      name: '내부순환로 진입로',
      kind: 'ramp',
      points: rampWest(),
      closed: false,
      width: RAMP_WIDTH,
      lanes: 2,
      pillarSpacing: 28,
    },
    {
      id: 'hw-naebu-e-ramp',
      name: '내부순환로 진출로',
      kind: 'ramp',
      points: rampEast(),
      closed: false,
      width: RAMP_WIDTH,
      lanes: 2,
      pillarSpacing: 28,
    },
  ];
}

export function highwayCurve(hw: Pick<Highway, 'points' | 'closed'>): CatmullRomCurve3 {
  return new CatmullRomCurve3(
    hw.points.map((p) => new Vector3(p.x, p.y, p.z)),
    hw.closed,
    'centripetal',
  );
}

export function highwaySamples(hw: Pick<Highway, 'points' | 'closed'>, step = 8): Vec3[] {
  const curve = highwayCurve(hw);
  const n = Math.max(2, Math.ceil(curve.getLength() / step));
  return curve.getSpacedPoints(n).map((v) => ({ x: v.x, y: v.y, z: v.z }));
}

export function onBridge(bridges: readonly Bridge[], p: Vec2, margin = 0): boolean {
  return bridges.some((b) => pointSegmentDistance(p, b.landA, b.landB) < b.width / 2 + margin);
}

export function makeHighways(bridges: readonly Bridge[]): Highway[] {
  return hwDefs().map((d) => {
    const pillars: Vec3[] = [];
    if (d.pillarSpacing > 0) {
      const curve = highwayCurve(d);
      const len = curve.getLength();
      const n = Math.floor(len / d.pillarSpacing);
      const pts = curve.getSpacedPoints(d.closed ? n : Math.max(1, n));
      const skipEnds = d.kind === 'ramp' ? 1 : 0;
      for (let i = skipEnds; i < pts.length - skipEnds; i++) {
        if (d.closed && i === pts.length - 1) break;
        const v = pts[i] as Vector3;
        if (Math.abs(v.x) > HALF_X || Math.abs(v.z) > HALF_Z) continue;
        if (onBridge(bridges, { x: v.x, z: v.z }, 4)) continue;
        pillars.push({ x: v.x, y: v.y, z: v.z });
      }
    }
    return { ...d, pillars, corridorHalf: (d.width + CORRIDOR_MARGIN) / 2 };
  });
}
