import { NEON } from '../core/palette';
import type { BuildingSpec, Side } from '../city/types';
import { ALL_SIDES, type Bld, type StreetTest } from './bld';
import type { GeoBuilder, Style, V3 } from './builder';
import { frontFrame } from './lowRise';
import { FACADE, scaleHex, seeded01, type BaseSpec } from './params';
import { glow, plain, style, type P2 } from './shapes';

// 1층 상가 전면. 첫 프레임 뒤 skyworks가 불러와 근경 청크에 붙인다
export const SHOP = {
  // 셰이더(facadeGlsl.ts)가 aWin.z로 읽는 진열창 종류
  glass: 1,
  shutter: 2, // 낮에는 열고 밤에 내린 셔터
  kiosk: 3, // 무인 매장
  sash: 4, // 타일 턱과 미닫이문이 남은 낡은 상가
  lobby: 5,
  market: 6,
} as const;
export type ShopKind = (typeof SHOP)[keyof typeof SHOP];
export type AwningKind = 'none' | 'flat' | 'slope' | 'round' | 'tent' | 'canopy';

export interface Shop {
  kind: ShopKind;
  awning: AwningKind;
  u0: number; // m, 면 왼쪽 끝부터
  u1: number;
  color: number;
  striped: boolean;
  depth: number;
  terrace: boolean;
  seed: number; // 0..1
}

const FABRIC = [0x5e221e, 0x1e463c, 0x6a5226, 0x223650, 0x56534c, 0x683a24, 0x2c3034, 0x44283c];
const TARP = [0x8a4a22, 0x24486e, 0x285c44, 0x7a766a, 0x76302a]; // 시장 천막
const METAL = [0x1a1c1e, 0x4c5052, 0x3a2c22, 0x24342f, 0x4a2622];
const BAY = 5.5; // m, 가게 한 칸 너비 목표
const FOOT = 0.15; // m, 진열창이 인도에서 뜨는 높이
export const AWNING_DROP = 1.7; // m, 1층 천장에서 차양 끝까지. 층별 안내판(neon wallSigns AWNING_CLEAR)이 이 밑에 붙는다

type Weights = readonly (readonly [ShopKind, number])[];
const OLD: Weights = [
  [SHOP.glass, 0.32],
  [SHOP.shutter, 0.17],
  [SHOP.kiosk, 0.13],
  [SHOP.sash, 0.38],
];
const MODERN: Weights = [
  [SHOP.glass, 0.6],
  [SHOP.shutter, 0.1],
  [SHOP.kiosk, 0.22],
  [SHOP.sash, 0.08],
];
const MARKET: Weights = [
  [SHOP.market, 0.5],
  [SHOP.sash, 0.25],
  [SHOP.shutter, 0.15],
  [SHOP.glass, 0.1],
];
const MARKET_ZONES = new Set(['jongno', 'dongdaemun']);
const MODERN_ZONES = new Set([
  'gangnam',
  'seocho',
  'cheongdam',
  'yeouido',
  'yongsan',
  'jamsil',
  'mapo',
  'magok',
  'sangam',
  'seongsu',
]);
const AWNINGS: Record<ShopKind, readonly (readonly [AwningKind, number])[]> = {
  [SHOP.glass]: [
    ['flat', 0.35],
    ['round', 0.2],
    ['slope', 0.2],
    ['none', 0.25],
  ],
  [SHOP.shutter]: [
    ['slope', 0.4],
    ['none', 0.6],
  ],
  [SHOP.kiosk]: [
    ['flat', 0.6],
    ['none', 0.4],
  ],
  [SHOP.sash]: [
    ['slope', 0.55],
    ['flat', 0.15],
    ['none', 0.3],
  ],
  [SHOP.lobby]: [['canopy', 1]],
  [SHOP.market]: [['tent', 1]],
};

function pick<T>(list: readonly (readonly [T, number])[], r: number): T {
  let k = r;
  for (const [v, p] of list) if ((k -= p) < 0) return v;
  return (list[list.length - 1] as readonly [T, number])[0];
}
const at = (list: readonly number[], r: number): number =>
  list[Math.floor(r * list.length)] ?? (list[0] as number);

const isLobby = (s: BuildingSpec): boolean =>
  !['sangga', 'hillHouse', 'hanokRow', 'brickWarehouse', 'pavilion', 'gosiwon'].includes(
    s.archetype,
  );

export function planShops(s: BaseSpec, side: Side, width: number): Shop[] {
  const base = s.seed * 31 + ALL_SIDES.indexOf(side) * 7919;
  const r = (i: number, n: number): number => seeded01(base + i * 104729 + n * 1009);
  if (isLobby(s))
    return [
      {
        kind: SHOP.lobby,
        awning: s.archetype === 'showroomBox' ? 'none' : 'canopy',
        u0: 0,
        u1: width,
        color: at(METAL, r(0, 1)),
        striped: false,
        depth: 2.6,
        terrace: false,
        seed: r(0, 0),
      },
    ];
  const weights = MARKET_ZONES.has(s.zoneId) ? MARKET : MODERN_ZONES.has(s.zoneId) ? MODERN : OLD;
  const n = Math.max(1, Math.round(width / BAY));
  const cut = (i: number): number =>
    i <= 0 ? 0 : i >= n ? width : (width * (i + (r(i, 9) - 0.5) * 0.5)) / n;
  return Array.from({ length: n }, (_, i): Shop => {
    const kind = pick(weights, r(i, 1));
    const awning = s.archetype === 'hanokRow' ? 'none' : pick(AWNINGS[kind], r(i, 2)); // 한옥은 처마가 차양이다
    const fabric = awning === 'slope' || awning === 'round';
    return {
      kind,
      awning,
      u0: cut(i),
      u1: cut(i + 1),
      color: at(awning === 'tent' ? TARP : fabric ? FABRIC : METAL, r(i, 3)),
      striped: fabric && r(i, 4) < 0.2,
      depth: awning === 'tent' ? 2.2 + 0.6 * r(i, 5) : 1.1 + 0.9 * r(i, 5),
      terrace: (kind === SHOP.glass || kind === SHOP.sash) && r(i, 6) < 0.3,
      seed: r(i, 0),
    };
  });
}

interface Front {
  at: (u: number, y: number, out: number) => V3;
  out: P2;
  yaw: number;
  y0: number;
  top: number; // 1층 천장
}

// 앞면이 바깥이나 위를 보는 띠: (out, y) 꺾은선을 가게 너비만큼 민다
function sweep(g: GeoBuilder, f: Front, a: number, b: number, line: readonly P2[], s: Style): void {
  for (let i = 0; i + 1 < line.length; i++) {
    const p = line[i] as P2; // x = 벽에서 거리, z = 높이. 벽 쪽에서 바깥 순서
    const q = line[i + 1] as P2;
    const len = Math.hypot(q.x - p.x, q.z - p.z) || 1;
    const h = (p.z - q.z) / len;
    const n: V3 = [f.out.x * h, (q.x - p.x) / len, f.out.z * h];
    g.quad(
      f.at(a, q.z, q.x),
      f.at(b, q.z, q.x),
      f.at(b, p.z, p.x),
      f.at(a, p.z, p.x),
      n,
      [a, b, b, a],
      s,
    );
  }
}

function awning(g: GeoBuilder, f: Front, k: Shop): void {
  if (k.awning === 'none') return;
  const D = k.depth;
  const a = k.u0 + 0.12;
  const b = k.u1 - 0.12;
  const y = f.top - 0.75;
  const low = f.top - AWNING_DROP;
  const fabric = k.striped ? style(FACADE.awning, k.color) : plain(k.color, 0.75);
  let edge = low + 0.3;
  switch (k.awning) {
    case 'flat':
      edge = y;
      sweep(
        g,
        f,
        a,
        b,
        [
          { x: 0, z: y + 0.22 },
          { x: D, z: y + 0.22 },
          { x: D, z: y },
        ],
        fabric,
      );
      break;
    case 'slope':
      sweep(
        g,
        f,
        a,
        b,
        [
          { x: 0, z: y + 0.2 },
          { x: D, z: edge },
          { x: D, z: low + 0.02 },
        ],
        fabric,
      );
      break;
    case 'round':
      sweep(
        g,
        f,
        a,
        b,
        [0, 1, 2, 3].map((i) => ({
          x: D * Math.sin((i * Math.PI) / 6),
          z: low + 0.1 + (y + 0.2 - low - 0.1) * Math.cos((i * Math.PI) / 6),
        })),
        fabric,
      );
      edge = low + 0.1;
      break;
    case 'tent': {
      sweep(
        g,
        f,
        a,
        b,
        [
          { x: 0, z: y + 0.3 },
          { x: D * 0.55, z: y - 0.32 },
          { x: D, z: edge },
          { x: D, z: edge - 0.25 },
        ],
        fabric,
      );
      const pole = plain(0x4a4e50, 0.5);
      for (const u of [k.u0 + 0.3, k.u1 - 0.3]) {
        const p = f.at(u, f.y0, D - 0.1);
        g.beam(p, [p[0], edge, p[2]], 0.06, 0.06, [f.out.x, 0, f.out.z], pole);
      }
      break;
    }
    case 'canopy':
      return;
  }
  const warm = glow(k.kind === SHOP.kiosk ? NEON.windowCool.hex : NEON.windowWarm.hex, 0.5);
  g.quad(
    f.at(a, y - 0.05, 0.05),
    f.at(b, y - 0.05, 0.05),
    f.at(b, edge - 0.03, D - 0.03),
    f.at(a, edge - 0.03, D - 0.03),
    [0, -1, 0],
    [0, 0, 0, 0],
    warm,
  );
}

// 출입문 위 얇은 캐노피와 밑면 조명, 가는 기둥 둘
function lobbyCanopy(g: GeoBuilder, f: Front, k: Shop): void {
  const w = Math.min(9, (k.u1 - k.u0) * 0.5);
  const c = (k.u0 + k.u1) / 2;
  const y = f.top - 1.15;
  const mid = f.at(c, y, k.depth / 2);
  g.box(mid[0], y, mid[2], w, 0.28, k.depth, f.yaw, plain(k.color, 0.4));
  const u0 = c - w / 2;
  const u1 = c + w / 2;
  g.quad(
    f.at(u0, y - 0.01, 0),
    f.at(u1, y - 0.01, 0),
    f.at(u1, y - 0.01, k.depth),
    f.at(u0, y - 0.01, k.depth),
    [0, -1, 0],
    [0, 0, 0, 0],
    glow(NEON.windowWarm.hex, 0.8),
  );
  for (const u of [u0 + 0.2, u1 - 0.2]) {
    const p = f.at(u, f.y0, k.depth - 0.2);
    g.beam(p, [p[0], y, p[2]], 0.12, 0.12, [f.out.x, 0, f.out.z], plain(0x5c6062, 0.4));
  }
}

const PIER = 0.2; // m, 기둥과 간판 띠가 유리에서 나오는 깊이

// 기둥과 간판 띠. 유리면이 그만큼 물러나 보이고, 벽 셰이더의 먼 상가 불빛도 가린다
function surround(
  g: GeoBuilder,
  f: Front,
  shops: readonly Shop[],
  margin: number,
  wall: number,
): void {
  const end = shops[shops.length - 1]?.u1 ?? 0;
  const s = plain(wall, 0.8);
  const y = f.top - 1;
  const post = (u0: number, u1: number): void => {
    const line = [f.at(u0, 0, 0), f.at(u0, 0, PIER), f.at(u1, 0, PIER), f.at(u1, 0, 0)] as const;
    for (const [a, b] of [
      [line[0], line[1]],
      [line[1], line[2]],
      [line[2], line[3]],
    ] as const)
      g.wall(a[0], a[2], b[0], b[2], f.y0, y, 0, s);
  };
  post(-margin, 0.1);
  post(end - 0.1, end + margin);
  shops.forEach((k, i) => {
    if (i > 0) post(k.u0 - 0.14, k.u0 + 0.14);
    const a = i === 0 ? -margin : k.u0;
    const b = i === shops.length - 1 ? end + margin : k.u1;
    const c = plain(
      ['slope', 'round', 'tent'].includes(k.awning) ? scaleHex(k.color, 0.6) : k.color,
      0.5,
    );
    const line: P2[] = [
      { x: 0, z: f.top },
      { x: PIER + 0.06, z: f.top },
      { x: PIER + 0.06, z: y },
      { x: 0, z: y },
    ];
    sweep(g, f, a, b, line, k.kind === SHOP.lobby ? s : c);
  });
}

const PRODUCE = [0x7a2a18, 0x8a5a1a, 0x3a5a22, 0x6a6a2a, 0x5a3a24, 0x8a8272];
const CRATE = [0x5a4630, 0x24405a, 0x4a4e4c];

// 시장 좌판: 앞이 낮은 두 단 상자와 그 위 물건
function stall(g: GeoBuilder, f: Front, k: Shop): void {
  const n = Math.max(2, Math.round((k.u1 - k.u0 - 0.8) / 1.1));
  const w = (k.u1 - k.u0 - 0.6) / n;
  for (let i = 0; i < n; i++) {
    const r = (j: number): number => seeded01(Math.floor(k.seed * 1e6) + i * 31 + j);
    if (r(0) < 0.15) continue; // 드나드는 틈
    const crate = plain(at(CRATE, r(1)), 0.8);
    for (const row of [0, 1]) {
      const h = row === 0 ? 0.85 + 0.12 * r(2) : 0.5 + 0.12 * r(3);
      const o = 0.45 + row * 0.5;
      const p = f.at(k.u0 + 0.3 + w * (i + 0.5), f.y0 + FOOT, o);
      g.box(p[0], p[1], p[2], w - 0.08, h, 0.48, f.yaw, crate);
      g.box(
        p[0],
        p[1] + h,
        p[2],
        w - 0.22,
        0.1 + 0.1 * r(4 + row),
        0.36,
        f.yaw,
        plain(at(PRODUCE, r(6 + row)), 0.9),
      );
    }
  }
}

const TABLE_OUT = 0.75; // m, 벽에서 식탁 중심까지
export const TERRACE_REACH = 1.2; // m, 이 밖은 보행자 몫

function terrace(g: GeoBuilder, f: Front, k: Shop): void {
  const n = Math.min(2, Math.floor((k.u1 - k.u0 - 1.6) / 1.9));
  const wood = plain(0x6a4a30, 0.7);
  const seat = plain(k.color, 0.6);
  for (let i = 0; i < n; i++) {
    const u = (k.u0 + k.u1) / 2 + (i - (n - 1) / 2) * 1.9;
    const p = f.at(u, f.y0 + FOOT, TABLE_OUT);
    g.box(p[0], p[1] + 0.68, p[2], 0.7, 0.05, 0.6, f.yaw, wood);
    g.beam(p, [p[0], p[1] + 0.68, p[2]], 0.08, 0.08, [f.out.x, 0, f.out.z], seat);
    for (const d of [-0.6, 0.6]) {
      const c = f.at(u + d, f.y0 + FOOT, TABLE_OUT);
      g.box(c[0], c[1], c[2], 0.36, 0.44, 0.36, f.yaw, seat);
    }
  }
}

export function storefront(g: GeoBuilder, bld: Bld, side: Side, onStreet: StreetTest): void {
  const { spec } = bld;
  const t = spec.tiers[0];
  if (!t || t.shape === 'cylinder') return;
  const face = frontFrame(spec, t, side);
  const margin = 0.5 + (t.shape === 'chamfer' ? t.chamfer : 0);
  const w = face.width - 2 * margin;
  if (w < 2) return;
  const f: Front = {
    at: (u, y, o) => [
      face.mid.x + face.along.x * (u - w / 2) + face.out.x * (o + 0.06),
      y,
      face.mid.z + face.along.z * (u - w / 2) + face.out.z * (o + 0.06),
    ],
    out: face.out,
    yaw: Math.atan2(face.out.x, face.out.z),
    y0: t.y0,
    top: t.y0 + spec.groundFloorH,
  };
  const shops = planShops(spec, side, w);
  surround(g, f, shops, margin - (t.shape === 'chamfer' ? t.chamfer : 0), scaleHex(bld.wall, 1.15));
  for (const k of shops) {
    pane(g, f, k);
    if (k.awning === 'canopy') lobbyCanopy(g, f, k);
    else awning(g, f, k);
    if (k.kind === SHOP.market) stall(g, f, k);
    if (!k.terrace) continue;
    const p = f.at((k.u0 + k.u1) / 2, 0, TERRACE_REACH);
    if (!onStreet(p[0], p[2])) terrace(g, f, k);
  }
}

const NO_DOOR = 1; // 로비 유리의 seed에 더하면 셰이더가 문을 그리지 않는다(facadeGlsl.ts)

function pane(g: GeoBuilder, f: Front, k: Shop, door = true): void {
  const y0 = f.y0 + FOOT;
  const y1 = f.top - 1;
  const cool = k.kind === SHOP.kiosk || (k.kind === SHOP.glass && k.seed < 0.35);
  const warm = k.seed < 0.7 ? NEON.windowWarm.hex : NEON.windowAmber.hex;
  const s = glow(cool ? NEON.windowCool.hex : warm, 0.6, true);
  s.seed = k.seed + (door ? 0 : NO_DOOR);
  s.windowY = y0;
  s.cellW = k.u1 - k.u0;
  s.cellH = y1 - y0;
  s.winW = k.kind;
  const a = f.at(k.u0, y0, 0);
  const b = f.at(k.u1, y0, 0);
  g.wall(a[0], a[2], b[0], b[2], y0, y1, 0, s);
}

// 원통 건물의 1층: 둘레를 여러 칸의 유리 로비로 두르고, 정면과 뒤쪽 칸에만 문과 캐노피를 둔다
export function roundLobby(g: GeoBuilder, bld: Bld): void {
  const { spec } = bld;
  const t = spec.tiers[0];
  if (t?.shape !== 'cylinder') return;
  const R = t.w / 2 + 0.12; // 칸 가운데가 원통 벽 바로 앞에 온다
  const n = Math.min(14, Math.max(8, 2 * Math.round((Math.PI * R) / 9)));
  const w = 2 * R * Math.tan(Math.PI / n);
  const front = frontFrame(spec, t, spec.front).out;
  const a0 = Math.atan2(front.z, front.x);
  const shop = planShops({ ...spec, archetype: 'cylinderTower' }, spec.front, w)[0];
  if (!shop) return;
  const top = t.y0 + spec.groundFloorH;
  const wall = scaleHex(bld.wall, 1.15);
  const corners: P2[] = [];
  for (let i = 0; i < n; i++) {
    const a = a0 + (i / n) * Math.PI * 2;
    const out = { x: Math.cos(a), z: Math.sin(a) };
    const f: Front = {
      at: (u, y, o) => [
        t.x + out.x * (R + o) + out.z * (u - w / 2),
        y,
        t.z + out.z * (R + o) - out.x * (u - w / 2),
      ],
      out,
      yaw: Math.atan2(out.x, out.z),
      y0: t.y0,
      top,
    };
    const door = i === 0 || i === n / 2;
    surround(g, f, [shop], (PIER + 0.06) * Math.tan(Math.PI / n), wall);
    pane(g, f, shop, door);
    if (door) lobbyCanopy(g, f, shop);
    const c = f.at(0, top, 0);
    corners.unshift({ x: c[0], z: c[2] });
  }
  g.cap(corners, top, plain(wall, 0.8));
}

const NO_FRONT = new Set(['hillHouse', 'skeleton']);

// 전면을 붙일 면. 언덕집과 랜드마크는 자체 형태라 뺀다
export const shopSidesOf = (b: Bld): ReadonlySet<Side> =>
  b.spec.tags.landmark || NO_FRONT.has(b.spec.archetype) ? new Set() : b.shopSides;
