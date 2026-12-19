import * as THREE from 'three';
import { NEON } from '../core/palette';
import { createRng } from '../core/random';
import { buildingsInAabb, zoneAt, type Layout, type Road } from '../city/layout';
import { closestSegmentT } from '../city/math';
import { GridHash, segmentBounds } from '../city/spatial';
import type { GeoBuilder, Style } from './builder';
import { PROP_STREET as C } from './colors';
import { FACADE } from './params';

// 첫 프레임 뒤에 불러오는 번화가 손수레 노점 줄.
// streetProps, shapes, roads, builder는 main 청크에만 있어서 여기서 부르면 초기 청크가 갈라져 커진다:
// 필요한 것만 따로 두고 GeoBuilder와 기존 소품 자리는 index.ts가 넘긴다

export interface Circle {
  x: number;
  z: number;
  r: number;
}

const SIDEWALK_LIFT = 0.15; // m, roads.ts의 SIDEWALK_H와 같다(테스트가 확인)

export interface VendorRow {
  x: number;
  y: number;
  z: number;
  yaw: number; // 로컬 +x가 도로 방향, 로컬 -z가 차도 쪽(streetProps와 같다)
  carts: number;
  seed: number;
}

export const VENDOR_ZONES: ReadonlySet<string> = new Set([
  'hongdae',
  'jongno',
  'dongdaemun',
  'seodaemun',
  'itaewon',
]);
const ROW_W = 9; // m, 수레 4대 길이
const ROW_D = 2.6;
const CART_GAP = 2.25;
const BACK = 0.8; // m, 가로등 줄에서 보도 안쪽으로
const GAP = 40; // m, 줄 사이 최소 거리
const CHANCE = 0.5;
const STALL_CLEAR = 7; // m, 네온 포장마차 천막과 떨어뜨림
const MIN_ROWS: ReadonlyMap<string, number> = new Map([
  ['hongdae', 3],
  ['jongno', 3],
  ['dongdaemun', 3],
]); // 추첨이 모자라면 채우는 구역별 최소 줄 수(슬롯 seed는 도로가 바뀌면 지도 전체에서 다시 섞인다)

function placer(L: Layout) {
  const roads = L.roads.filter((r) => r.kind !== 'stair');
  const grid = new GridHash(32);
  roads.forEach((r, id) => grid.insert(id, segmentBounds(r.a, r.b, r.width / 2 + 8)));
  const taken = new GridHash(16);
  const boxes: Circle[] = [];
  const dist = (r: Road, x: number, z: number, t: number): number =>
    Math.hypot(x - (r.a.x + (r.b.x - r.a.x) * t), z - (r.a.z + (r.b.z - r.a.z) * t));
  const free = (x: number, z: number, r: number): boolean =>
    taken.query({ minX: x - r, minZ: z - r, maxX: x + r, maxZ: z + r }).every((id) => {
      const o = boxes[id];
      return !o || Math.hypot(o.x - x, o.z - z) >= o.r + r;
    });
  const claim = (x: number, z: number, r: number): void => {
    taken.insert(boxes.length, { minX: x - r, minZ: z - r, maxX: x + r, maxZ: z + r });
    boxes.push({ x, z, r });
  };
  const nearest = (x: number, z: number): { r: Road; t: number } | null => {
    let best: { r: Road; t: number; d: number } | null = null;
    for (const id of grid.query({ minX: x, minZ: z, maxX: x, maxZ: z })) {
      const r = roads[id];
      if (!r) continue;
      const t = closestSegmentT({ x, z }, r.a, r.b);
      const d = dist(r, x, z, t);
      if (!best || d < best.d) best = { r, t, d };
    }
    return best;
  };
  const offRoads = (x: number, z: number, pad: number): boolean =>
    grid.query({ minX: x, minZ: z, maxX: x, maxZ: z }).every((id) => {
      const r = roads[id];
      return !r || dist(r, x, z, closestSegmentT({ x, z }, r.a, r.b)) > r.width / 2 + pad;
    });
  return { nearest, offRoads, free, claim };
}

// taken: 이미 선 거리 소품(planStreetProps)의 원. 그 자리를 먼저 차지한 뒤 놓는다
export function planVendors(L: Layout, taken: readonly Circle[]): VendorRow[] {
  const { nearest, offRoads, free, claim } = placer(L);
  for (const s of L.slots) claim(s.x, s.z, s.kind === 'busStop' ? 2.6 : 0.7);
  for (const c of taken) claim(c.x, c.z, c.r);
  const stalls = L.slots.filter((s) => s.kind === 'pojangmacha');
  const out: VendorRow[] = [];
  const place = (s: Layout['slots'][number], rng: ReturnType<typeof createRng>): boolean => {
    if (out.some((q) => Math.hypot(q.x - s.x, q.z - s.z) < GAP)) return false;
    if (stalls.some((q) => Math.hypot(q.x - s.x, q.z - s.z) < STALL_CLEAR + ROW_W / 2))
      return false;
    const near = nearest(s.x, s.z);
    if (!near || near.r.kind === 'stair') return false;
    const { r } = near;
    const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
    if (len < 1) return false;
    const ax = (r.b.x - r.a.x) / len;
    const az = (r.b.z - r.a.z) / len;
    const cx = r.a.x + (r.b.x - r.a.x) * near.t;
    const cz = r.a.z + (r.b.z - r.a.z) * near.t;
    let nx = s.x - cx;
    let nz = s.z - cz;
    const nl = Math.hypot(nx, nz);
    if (nl < 0.5) return false;
    nx /= nl;
    nz /= nl;
    const along = (rng.chance(0.5) ? 1 : -1) * rng.range(ROW_W / 2 + 1.6, ROW_W / 2 + 6);
    const off = nl + BACK + ROW_D / 2;
    const px = cx + ax * along + nx * off;
    const pz = cz + az * along + nz * off;
    const ends = [-1, 0, 1].map((k) => ({
      x: px + (ax * k * ROW_W) / 2,
      z: pz + (az * k * ROW_W) / 2,
    }));
    if (!VENDOR_ZONES.has(zoneAt(px, pz).id)) return false; // 구역 경계의 슬롯에서 줄이 옆 구역으로 넘어가지 않게
    if (!ends.every((q) => offRoads(q.x, q.z, ROW_D / 2))) return false;
    // 긴 줄은 회전한 사각형의 AABB와 원 세 개로 본다(정사각 반경이면 뒤 건물에 걸린다)
    const hx = (Math.abs(ax) * ROW_W + Math.abs(nx) * ROW_D) / 2;
    const hz = (Math.abs(az) * ROW_W + Math.abs(nz) * ROW_D) / 2;
    if (buildingsInAabb(L, px - hx, pz - hz, px + hx, pz + hz).length > 0) return false;
    const r0 = ROW_D / 2 - 0.1;
    const spots = [-1, 0, 1].map((k) => ({
      x: px + (ax * k * ROW_W) / 3,
      z: pz + (az * k * ROW_W) / 3,
    }));
    if (!spots.every((q) => free(q.x, q.z, r0))) return false;
    for (const q of spots) claim(q.x, q.z, r0);
    out.push({
      x: px,
      y: s.y + SIDEWALK_LIFT,
      z: pz,
      yaw: Math.atan2(nx, nz),
      carts: rng.int(3, 4),
      seed: rng.int(0, 1e9),
    });
    return true;
  };
  const poles = L.slots.filter(
    (s) =>
      (s.kind === 'streetLight' || s.kind === 'signPole') && VENDOR_ZONES.has(zoneAt(s.x, s.z).id),
  );
  for (const s of poles) {
    const rng = createRng(s.seed ^ 0x1f3a9c55);
    if (rng.chance(CHANCE)) place(s, rng);
  }
  for (const [id, min] of MIN_ROWS) {
    let n = out.filter((q) => zoneAt(q.x, q.z).id === id).length;
    const spare = poles
      .filter((s) => zoneAt(s.x, s.z).id === id)
      .sort((p, q) => p.x - q.x || p.z - q.z);
    for (const s of spare) {
      if (n >= min) break;
      const rng = createRng(s.seed ^ 0x1f3a9c55);
      rng.chance(CHANCE);
      if (place(s, rng)) n++;
    }
  }
  return out;
}

export function emitVendorRow(g: GeoBuilder, row: VendorRow): void {
  const c = Math.cos(row.yaw);
  const sn = Math.sin(row.yaw);
  const box = (lx: number, ly: number, lz: number, w: number, h: number, d: number, st: Style) =>
    g.box(row.x + c * lx + sn * lz, row.y + ly, row.z - sn * lx + c * lz, w, h, d, row.yaw, st);
  const rng = createRng(row.seed);
  const metal = plain(C.metal, 0.4);
  const bodies = [C.cartSteel, C.cartRed, C.cartBlue];
  const tarps = [C.tarpOrange, C.tarpOrange, C.tarpRed, C.tarpBlue];
  const n = row.carts;
  for (let k = 0; k < n; k++) {
    const x = (k - (n - 1) / 2) * CART_GAP;
    const body = plain(bodies[rng.int(0, bodies.length - 1)] ?? C.cartSteel, 0.5);
    const tarp = tarps[rng.int(0, tarps.length - 1)] ?? C.tarpOrange;
    box(x, 0.12, -0.2, 1.9, 0.86, 1.1, body);
    box(x, 0.98, -0.2, 1.95, 0.05, 1.15, metal);
    box(x, 1.03, -0.25, 1.5, 0.05, 0.8, glow(NEON.neonOrange.hex, 0.45)); // 철판, 떡볶이 판
    box(x, 0.62, 0.36, 1.6, 0.3, 0.02, glow(NEON.neonAmber.hex, 1.1, true)); // 손님 쪽 진열 불빛
    for (const sx of [-0.9, 0.9]) {
      for (const sz of [-0.7, 0.55]) box(x + sx, 1.0, sz, 0.05, 1.32, 0.05, metal);
    }
    box(x, 2.32, -0.08, 2.2, 0.06, 1.7, plain(tarp, 0.7));
    box(x, 2.0, -0.92, 2.2, 0.32, 0.02, glow(tarp, 0.5)); // 차도 쪽 가림막: 안의 불빛이 비친다
    box(x, 2.17, -0.1, 0.16, 0.12, 0.16, glow(NEON.neonAmber.hex, 2.2)); // 백열 전구
    for (const sx of [-0.45, 0.45]) {
      if (rng.chance(0.6)) box(x + sx, 0, 0.85, 0.3, 0.42, 0.3, plain(C.stool, 0.6));
    }
    lightCart(g, row, x, k);
  }
}

// 천막 아래 전구 빛, 앞 전구 줄, 김 나는 솥, 차도 쪽 메뉴판. 위 수레 rng 흐름을 밀지 않게 따로 뽑는다
function lightCart(g: GeoBuilder, row: VendorRow, x: number, k: number): void {
  const c = Math.cos(row.yaw);
  const sn = Math.sin(row.yaw);
  const wx = (lx: number, lz: number): number => row.x + c * lx + sn * lz;
  const wz = (lx: number, lz: number): number => row.z - sn * lx + c * lz;
  const box = (
    lx: number,
    ly: number,
    lz: number,
    w: number,
    h: number,
    d: number,
    st: Style,
    yaw = 0,
  ) => g.box(wx(lx, lz), row.y + ly, wz(lx, lz), w, h, d, row.yaw + yaw, st);
  const rng = createRng((row.seed ^ Math.imul(k + 1, 0x2c1b3c6d)) >>> 0);
  const under = [
    [x - 1.05, -0.9],
    [x - 1.05, 0.75],
    [x + 1.05, 0.75],
    [x + 1.05, -0.9],
  ].map(([lx, lz]) => ({ x: wx(lx ?? 0, lz ?? 0), z: wz(lx ?? 0, lz ?? 0) }));
  g.cap(under, row.y + 2.31, glow(NEON.windowWarm.hex, 1.4), true); // 천막 안쪽이 전구에 밝다
  for (const bx of [-0.75, 0, 0.75])
    box(x + bx, 2.18, -0.86, 0.09, 0.09, 0.09, glow(NEON.neonAmber.hex, 2.6));
  if (rng.chance(0.7)) {
    const pot = plain(C.metal, 0.35);
    for (const yaw of [0, Math.PI / 4]) box(x - 0.5, 1.08, -0.25, 0.4, 0.3, 0.4, pot, yaw);
    const steam = glow(0xd8d2c8, 0.35);
    [0.2, 0.28, 0.34].forEach((sz, i) =>
      box(x - 0.5 + (i - 1) * 0.06, 1.48 + i * 0.26, -0.25, sz, sz * 0.8, sz, steam, i * 0.6),
    );
  }
  const word = MENU_RECTS[rng.int(0, MENU_RECTS.length - 1)] ?? [];
  const ink = glow(rng.chance(0.5) ? NEON.neonAmber.hex : NEON.neonWhite.hex, 1.6);
  const bh = 10 * DOT;
  box(x, 2.36, -0.9, MENU_W + 0.2, bh, 0.04, plain(0x1a1410, 0.6)); // 메뉴판 바탕
  const z = -0.93;
  const y1 = 2.36 + bh - DOT;
  for (const [col, r, w, h] of word) {
    const l0 = x + MENU_W / 2 - col * DOT; // 차도에서 보면 로컬 +x가 왼쪽이라 글자는 -x로 읽힌다
    const l1 = l0 - w * DOT;
    // wall의 바깥 법선이 차도 쪽(-z)을 보도록 l0(로컬 +x 쪽)에서 l1로 잇는다
    g.wall(
      wx(l0, z),
      wz(l0, z),
      wx(l1, z),
      wz(l1, z),
      row.y + y1 - (r + h) * DOT,
      row.y + y1 - r * DOT,
      0,
      ink,
    );
  }
}

const style = (type: Style['type'], hex: number, param: number, storefront = false): Style => ({
  type,
  color: new THREE.Color(hex),
  cellW: 3,
  cellH: 3,
  winW: 0,
  winH: 0,
  windowY: 0,
  seed: 0,
  lit: 1,
  param,
  storefront,
});
const plain = (hex: number, rough: number): Style => style(FACADE.plain, hex, rough);
const glow = (hex: number, hdr: number, shop = false): Style =>
  style(FACADE.emissive, hex, hdr, shop);

// 메뉴판 한글: 7×8 점 글자를 가로 줄로 합친 사각형(열, 행, 너비, 높이). 텍스처 없이 같은 재질로 그린다
export const GLYPH: Readonly<Record<string, readonly string[]>> = {
  어: ['.##...#', '#..#..#', '#..####', '#..#..#', '.##...#', '......#', '......#', '......#'],
  묵: ['.#####.', '.#...#.', '.#####.', '.......', '#######', '...#...', '######.', '.....#.'],
  순: ['...#...', '..#.#..', '.#...#.', '#######', '...#...', '.......', '#......', '#######'],
  대: ['###.#.#', '#...#.#', '#...###', '#...#.#', '###.#.#', '....#.#', '....#.#', '....#.#'],
  김: ['####..#', '...#..#', '...#..#', '......#', '.#####.', '.#...#.', '.#...#.', '.#####.'],
  밥: ['#..#.#.', '####.##', '#..#.#.', '####.#.', '.#...#.', '.#####.', '.#...#.', '.#####.'],
};
export const MENUS = ['어묵', '순대', '김밥'] as const;
type Rect4 = readonly [col: number, row: number, w: number, h: number];

export function glyphRects(rows: readonly string[]): Rect4[] {
  const out: [number, number, number, number][] = [];
  rows.forEach((line, r) => {
    for (const m of line.matchAll(/#+/g)) {
      const c = m.index;
      const w = m[0].length;
      const up = out.find((q) => q[0] === c && q[2] === w && q[1] + q[3] === r);
      if (up) up[3]++;
      else out.push([c, r, w, 1]);
    }
  });
  return out;
}
const MENU_RECTS = MENUS.map((word) =>
  Array.from(word).flatMap((ch, i) =>
    glyphRects(GLYPH[ch] ?? []).map(([c, r, w, h]): Rect4 => [c + i * 9, r, w, h]),
  ),
);
const DOT = 0.075; // m, 점 하나
const MENU_W = 16 * DOT; // 두 글자와 사이 칸

const CELL = 200; // m

export interface StreetVendors {
  update(camera: THREE.Vector3, maxDistance: number): void;
  dispose(): void;
}

export function createStreetVendors(
  L: Layout,
  taken: readonly Circle[],
  parent: THREE.Group,
  material: THREE.Material,
  Builder: typeof GeoBuilder,
): StreetVendors {
  const cells = new Map<string, { x: number; z: number; rows: VendorRow[] }>();
  for (const row of planVendors(L, taken)) {
    const i = Math.floor(row.x / CELL);
    const k = Math.floor(row.z / CELL);
    const key = `${i},${k}`;
    const c = cells.get(key) ?? { x: (i + 0.5) * CELL, z: (k + 0.5) * CELL, rows: [] };
    c.rows.push(row);
    cells.set(key, c);
  }
  const meshes: THREE.Mesh[] = [];
  for (const [key, c] of cells) {
    const g = new Builder(c.x, c.z);
    for (const row of c.rows) emitVendorRow(g, row);
    const geo = g.build();
    if (!geo) continue;
    const mesh = new THREE.Mesh(geo, material);
    mesh.name = `street-vendors ${key}`;
    mesh.position.set(c.x, 0, c.z);
    mesh.receiveShadow = true;
    mesh.visible = false;
    parent.add(mesh);
    meshes.push(mesh);
  }
  const reach = CELL * Math.SQRT1_2;
  return {
    update(cam, maxDistance) {
      for (const m of meshes) {
        const d = Math.hypot(m.position.x - cam.x, m.position.z - cam.z);
        m.visible = maxDistance > 0 && d < maxDistance + reach; // 품질의 LOD0 거리, low는 0이라 숨김
      }
    },
    dispose() {
      for (const m of meshes) {
        parent.remove(m);
        m.geometry.dispose();
      }
    },
  };
}
