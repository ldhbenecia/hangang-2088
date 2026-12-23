import * as THREE from 'three';
import { NEON } from '../core/palette';
import { createRng } from '../core/random';
import { buildingsInAabb, zoneAt, type Layout, type Road } from '../city/layout';
import { closestSegmentT } from '../city/math';
import { GridHash, segmentBounds } from '../city/spatial';
import type { GeoBuilder, Style } from './builder';
import { PROP_STREET as C } from './colors';
import { FACADE } from './params';
import { Kit, METAL, glyphRects, type Rect4 } from './streetKit';
import type { NearItem } from './streetNear';

export { glyphRects };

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
const MARKET_ZONE = 'dongdaemun'; // 시장 거리인데 설 자리가 몇 곳뿐이라 추첨하지 않고 다 쓴다
const STALL_CLEAR = 7; // m, 네온 포장마차 천막과 떨어뜨림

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
    if (rng.chance(CHANCE) || zoneAt(s.x, s.z).id === MARKET_ZONE) place(s, rng);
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
    box(x, 1.03, -0.25, 1.5, 0.05, 0.8, plain(0x24211f, 0.45)); // 철판
    box(x + 0.3, 1.075, -0.25, 0.8, 0.02, 0.66, glow(0xa8240c, 0.22)); // 떡볶이 양념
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

function cartPlan(row: VendorRow, k: number): { pot: boolean; menu: number; amber: boolean } {
  const rng = createRng((row.seed ^ Math.imul(k + 1, 0x2c1b3c6d)) >>> 0);
  return { pot: rng.chance(0.7), menu: rng.int(0, MENUS.length - 1), amber: rng.chance(0.5) };
}

// 천막 아래 전구 빛, 앞 전구 줄, 솥, 차도 쪽 메뉴판. 위 수레 rng 흐름을 밀지 않게 따로 뽑는다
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
  const { pot: hasPot, menu, amber } = cartPlan(row, k);
  const under = [
    [x - 1.05, -0.9],
    [x - 1.05, 0.75],
    [x + 1.05, 0.75],
    [x + 1.05, -0.9],
  ].map(([lx, lz]) => ({ x: wx(lx ?? 0, lz ?? 0), z: wz(lx ?? 0, lz ?? 0) }));
  g.cap(under, row.y + 2.31, glow(NEON.windowWarm.hex, 1.4), true); // 천막 안쪽이 전구에 밝다
  for (const bx of [-0.75, 0, 0.75])
    box(x + bx, 2.18, -0.86, 0.09, 0.09, 0.09, glow(NEON.neonAmber.hex, 2.6));
  if (hasPot) {
    const pot = plain(C.metal, 0.35);
    for (const yaw of [0, Math.PI / 4]) box(x - 0.5, 1.08, -0.25, 0.4, 0.3, 0.4, pot, yaw);
  }
  const word = MENU_RECTS[menu] ?? [];
  const ink = glow(amber ? NEON.neonAmber.hex : NEON.neonWhite.hex, 1.6);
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

// 메뉴마다 다른 음식. 윗판 높이 1.03 m, 차도 쪽 앞전 z -0.75
function food(K: Kit, x: number, menu: number, pot: boolean, seed: number): void {
  const rng = createRng(seed);
  for (let i = 0; i < 12; i++) {
    const [a, b] = [i % 4, Math.floor(i / 4)];
    K.box(
      x + 0.03 + a * 0.18 + rng.range(-0.03, 0.03),
      1.09,
      -0.46 + b * 0.2 + rng.range(-0.03, 0.03),
      rng.chance(0.5) ? 0.13 : 0.05,
      0.035,
      0.05,
      i % 5 === 4 ? FISH_CAKE : RICE_CAKE,
    );
  }
  const left = x - 0.5;
  if (menu === 0) {
    // 어묵: 솥이나 통에 꽂은 꼬치
    if (!pot) K.box(left, 1.08, -0.25, 0.44, 0.16, 0.56, METAL);
    const top = pot ? 1.38 : 1.24;
    for (let i = 0; i < 6; i++) {
      const sx = left - 0.12 + (i % 3) * 0.12;
      const sz = -0.36 + Math.floor(i / 3) * 0.2;
      K.box(sx, top, sz, 0.012, 0.2, 0.012, STICK);
      K.box(sx, top, sz, 0.05, 0.07, 0.03, FISH_CAKE);
    }
  } else if (menu === 1) {
    if (!pot) K.box(left, 1.08, -0.25, 0.5, 0.03, 0.6, BOARD);
    const y = pot ? 1.38 : 1.11;
    K.post(left, y, -0.25, 0.17, 0.17, 0.05, 8, SAUSAGE);
    K.post(left, y + 0.05, -0.25, 0.1, 0.1, 0.05, 6, SAUSAGE);
  } else {
    const y = pot ? 1.38 : 1.08;
    for (let i = 0; i < 6; i++) {
      const row2 = i > 3 ? 1 : 0;
      const rx = left - 0.18 + (row2 ? i - 3.5 : i) * 0.12;
      K.box(rx, y + row2 * 0.08, -0.25, 0.085, 0.08, 0.32, SEAWEED);
      K.panel(rx, y + 0.015 + row2 * 0.08, -0.412, 0.055, 0.05, RICE);
    }
  }
}

function cartNear(K: Kit, row: VendorRow, k: number): void {
  const x = (k - (row.carts - 1) / 2) * CART_GAP;
  const { pot, menu } = cartPlan(row, k);
  food(K, x, menu, pot, row.seed + k);
  K.box(x, 0.98, -0.785, 1.95, 0.03, 0.02, METAL, 'front');
  for (const px of [-0.62, 0, 0.62]) K.box(x + px, 0.18, -0.76, 0.03, 0.74, 0.02, METAL); // 몸통 판의 세로 이음
  K.panel(x - 0.31, 0.42, -0.765, 0.44, 0.34, PAPER); // 값 종이
  K.text(x - 0.16, 0.52, -0.77, 0.022, ['3000', '5000', '4000'][menu] ?? '3000', INK);
  for (const wx of [-0.7, 0.7]) {
    K.box(x + wx, 0, -0.62, 0.26, 0.12, 0.08, RUBBER);
    K.box(x + wx, 0, -0.62, 0.12, 0.2, 0.06, RUBBER);
  }
  // 종이컵, 양념통, 휴지
  K.post(x + 0.86, 1.03, -0.55, 0.035, 0.045, 0.26, 6, RICE);
  K.post(x + 0.86, 1.03, -0.36, 0.035, 0.02, 0.2, 5, plain(0xb01c14, 0.4));
  K.post(x + 0.86, 1.03, -0.24, 0.035, 0.02, 0.2, 5, plain(0xd0a018, 0.4));
  K.box(x + 0.85, 1.03, 0.02, 0.14, 0.1, 0.2, RICE);
  K.post(x - 0.86, 0, 0.62, 0.14, 0.14, 0.62, 7, plain(0x6a7276, 0.5)); // 가스통
  K.post(x - 0.86, 0.62, 0.62, 0.06, 0.05, 0.12, 5, METAL);
  for (let i = 0; i < 5; i++) K.panel(x - 0.88 + i * 0.44, 2.0, -0.935, 0.22, 0.32, STRIPE); // 가림막 줄무늬
  K.box(x, 2.27, -0.86, 2.2, 0.012, 0.012, RUBBER); // 전구 줄
}

export const vendorDetails = (rows: readonly VendorRow[]): NearItem[] =>
  rows.map((row) => ({
    ...row,
    emit: (g) => {
      const K = new Kit(g, row);
      for (let k = 0; k < row.carts; k++) cartNear(K, row, k);
    },
  }));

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

const RICE_CAKE = glow(0xe0602a, 0.3);
const FISH_CAKE = plain(0xc89a5a, 0.7);
const STICK = plain(0xb89a68, 0.8);
const SAUSAGE = plain(0x3a1c18, 0.4);
const SEAWEED = plain(0x141a14, 0.6);
const RICE = plain(0xe8e4d8, 0.8);
const BOARD = plain(0x9a7a4e, 0.8);
const PAPER = glow(0xfff0d8, 0.3);
const RUBBER = plain(0x141414, 0.9);
const INK = plain(0x8a1410, 0.8);
const STRIPE = glow(0xffe8c8, 0.4);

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
const MENU_RECTS = MENUS.map((word) =>
  Array.from(word).flatMap((ch, i) =>
    glyphRects(GLYPH[ch] ?? []).map(([c, r, w, h]): Rect4 => [c + i * 9, r, w, h]),
  ),
);
const DOT = 0.075; // m, 점 하나
const MENU_W = 16 * DOT; // 두 글자와 사이 칸

const CELL = 200; // m

export interface StreetVendors {
  details: NearItem[];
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
  const rows = planVendors(L, taken);
  for (const row of rows) {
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
    details: vendorDetails(rows),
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
