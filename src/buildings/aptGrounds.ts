import { ZONES, zoneAt, zoneBank } from '../city/districts';
import { SIDEWALK } from '../city/constants';
import { isForest, terrainHeight } from '../city/mountains';
import { pointInPolygon, pointSegmentDistance, toLocal } from '../city/math';
import { RIVER, riverSignedDistance } from '../city/river';
import { GridHash, segmentBounds } from '../city/spatial';
import type { Block, Layout, Vec2 } from '../city/types';
import type { GeoBuilder, Style } from './builder';
import { APT, PLAZA, ROAD } from './colors';
import { mixHex, scaleHex, seeded01 } from './params';
import { bench, flat, lamp, plant, playground, site, type Layer, type Site } from './plazas';
import { SIDEWALK_H } from './roads';
import { glow, plain, toWorldP } from './shapes';
import { drain, type Steps } from './slices';
import type { AptYard } from './aptYards';

// 아파트 구역의 동 둘레 빈 땅(맨흙)을 칸으로 덮는다: 잔디, 보행로 격자, 나무, 놀이터, 화단, 단지 입구(문주·경비실·진입로)
interface Spot {
  x: number;
  z: number;
  hi: boolean; // 동 보도 슬래브 위
}

interface AptGate {
  x: number; // 도로 가장자리 점
  z: number;
  rotY: number; // 로컬 +z가 단지 안쪽
  drive: number; // m, 진입로 길이
  guard: 1 | -1; // 경비실이 진입로 어느 쪽에
}

export interface AptGround {
  zoneId: string;
  x: number; // 칸 격자 원점(구역 격자 기준)
  z: number;
  rotY: number;
  rects: {
    u0: number; // 로컬 m
    v0: number;
    u1: number;
    v1: number;
    path: boolean;
    hi: boolean;
    near: boolean; // 가까운 층(길 띠)
  }[];
  edges: { pts: Vec2[]; near: boolean }[]; // 로컬 m, 땅 경계를 따라 비스듬히 자른 잔디 조각(볼록)
  trees: Spot[]; // 로컬 m
  beds: { u: number; v: number; along: boolean; hi: boolean }[];
  plays: Spot[];
  gates: AptGate[];
  seed: number;
}

const C = 2; // m, 칸 크기
const REACH = 30; // m, 동 보도 슬래브에서 이만큼까지 덮는다
const BANK_REACH = 90; // 강변 띠 단지는 띠 전체가 단지 땅이다
const ROAD_GAP = 1.1; // m, 칸 중심과 도로 가장자리 사이(칸 반대각선 1.41 아래라 모서리가 살짝 걸치지만 도로가 더 높다)
const PAD_GAP = 0.6;
const TUCK = 0.3; // m, 잘린 가장자리를 더 높은 도로와 슬래브 밑으로 넣는 폭
const MAX_RECT = 12; // 칸, 경사에서도 지형을 따라가게 합친 사각형 한 변 상한
const DY = 0.04 - SIDEWALK_H; // 맨땅 바로 위. 마당(aptYards)은 0.10부터라 길까지 덮는다
const HI_DY = 0.07; // 보도 슬래브 윗면 위. 깊이 한 눈금이 400 m에서 약 2 cm라 이보다 붙이면 슬래브가 얼룩으로 비친다
const PATH_LIFT = 0.03; // 잔디 위
const GATE_GAP = 110; // m, 같은 구역 입구 사이 최소 거리
const PLAY_GAP = 80;

const NONE = 0;
const LAWN = 1;
const PATH = 2;
const LAWN_HI = 3; // 동 보도 슬래브 윗면
const PATH_HI = 4;
const EDGE_PATH = 5; // 먼 잔디 묶음 위의 길 칸
const EDGE_PATH_HI = 6;
const PAD_EDGE = 1.5; // m, 슬래브 가장자리 연석 띠는 남긴다
const WALK = 6; // m, 동 둘레 보도

type Pad = { b: Block; hw: number; hd: number };

function padOf(b: Block): Pad {
  const walk = b.open ? 0 : (SIDEWALK[b.district] ?? 0);
  return { b, hw: b.w / 2 + walk, hd: b.d / 2 + walk };
}

function inYard(y: AptYard, x: number, z: number, m: number): boolean {
  const l = toLocal(x - y.x, z - y.z, y.rotY);
  return Math.abs(l.x) < y.w / 2 + m && Math.abs(l.z) < y.d / 2 + m;
}

// 같은 값 칸을 사각형으로 합친다(한 변 MAX_RECT 칸 이하)
function greedy(
  mask: Uint8Array,
  nu: number,
  nv: number,
  vals: readonly number[],
): { i0: number; k0: number; i1: number; k1: number }[] {
  const used = new Uint8Array(mask.length);
  const out: { i0: number; k0: number; i1: number; k1: number }[] = [];
  const ok = (i: number, k: number): boolean =>
    vals.includes(mask[k * nu + i] as number) && !used[k * nu + i];
  for (let k = 0; k < nv; k++)
    for (let i = 0; i < nu; i++) {
      if (!ok(i, k)) continue;
      let i1 = i + 1;
      while (i1 < nu && i1 - i < MAX_RECT && ok(i1, k)) i1++;
      let k1 = k + 1;
      grow: while (k1 < nv && k1 - k < MAX_RECT) {
        for (let q = i; q < i1; q++) if (!ok(q, k1)) break grow;
        k1++;
      }
      for (let kk = k; kk < k1; kk++) for (let q = i; q < i1; q++) used[kk * nu + q] = 1;
      out.push({ i0: i, k0: k, i1, k1 });
    }
  return out;
}

const hash = (i: number, k: number, s: number): number => {
  let h = (i * 374761393 + k * 668265263 + s * 2246822519) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

function shuffle(a: number[], salt: number, zs: number): void {
  const key = new Map(a.map((c) => [c, hash(c, salt, zs)]));
  a.sort((p, q) => (key.get(p) as number) - (key.get(q) as number));
}

export const planAptGrounds = (L: Layout, yards: readonly AptYard[]): AptGround[] =>
  drain(aptGroundSteps(L, yards));

export function* aptGroundSteps(L: Layout, yards: readonly AptYard[]): Steps<AptGround[]> {
  const pads = L.blocks.map(padOf);
  const yardHash = new GridHash();
  yards.forEach((y, i) => {
    const r = Math.hypot(y.w, y.d) / 2;
    yardHash.insert(i, { minX: y.x - r, maxX: y.x + r, minZ: y.z - r, maxZ: y.z + r });
  });
  const roadHash = new GridHash();
  L.roads.forEach((r, i) => roadHash.insert(i, segmentBounds(r.a, r.b, r.width / 2)));
  const padHash = new GridHash();
  pads.forEach((p, i) => {
    const r = Math.hypot(p.hw, p.hd);
    padHash.insert(i, { minX: p.b.x - r, maxX: p.b.x + r, minZ: p.b.z - r, maxZ: p.b.z + r });
  });
  const lakes = L.lakes.map((k) => {
    const xs = k.poly.map((p) => p.x);
    const zs = k.poly.map((p) => p.z);
    const m = k.shoreW + 4;
    return {
      poly: k.poly,
      shore: k.shoreW,
      box: {
        minX: Math.min(...xs) - m,
        maxX: Math.max(...xs) + m,
        minZ: Math.min(...zs) - m,
        maxZ: Math.max(...zs) + m,
      },
    };
  });
  const out: AptGround[] = [];
  for (const zone of ZONES) {
    if (zone.kind !== 'apartment') continue;
    const homes = pads.filter(
      (p) => p.b.zoneId === zone.id && !p.b.open && p.b.buildingIds.length > 0,
    ); // 동과 단지 상가
    if (
      !homes.some((p) =>
        p.b.buildingIds.some((id) => L.buildings[id]?.archetype === 'apartmentSlab'),
      )
    )
      continue;
    const rotY = zone.gridAngle;
    const reach = zoneBank(zone.id) ? BANK_REACH : REACH;
    const ox = zone.origin.x;
    const oz = zone.origin.z;
    let u0 = Infinity;
    let u1 = -Infinity;
    let v0 = Infinity;
    let v1 = -Infinity;
    for (const p of homes) {
      const r = Math.hypot(p.hw, p.hd) + reach;
      const l = toLocal(p.b.x - ox, p.b.z - oz, rotY);
      u0 = Math.min(u0, l.x - r);
      u1 = Math.max(u1, l.x + r);
      v0 = Math.min(v0, l.z - r);
      v1 = Math.max(v1, l.z + r);
    }
    u0 = Math.floor(u0 / C) * C;
    v0 = Math.floor(v0 / C) * C;
    const nu = Math.ceil((u1 - u0) / C);
    const nv = Math.ceil((v1 - v0) / C);
    const seed = seeded01(zone.id.length * 131 + zone.origin.x * 7 + zone.origin.z * 3);
    const zs = Math.floor(seed * 1e6);
    const cs = Math.cos(rotY);
    const sn = Math.sin(rotY);
    const WX = new Float64Array(nu * nv);
    const WZ = new Float64Array(nu * nv);
    for (let k = 0; k < nv; k++) {
      yield;
      for (let i = 0; i < nu; i++) {
        const u = u0 + (i + 0.5) * C;
        const v = v0 + (k + 0.5) * C;
        WX[k * nu + i] = ox + cs * u + sn * v;
        WZ[k * nu + i] = oz - sn * u + cs * v;
      }
    }
    // 세계 좌표 원 (x, z, r)이 덮는 칸 범위를 돈다
    const each = (x: number, z: number, r: number, fn: (c: number) => void): void => {
      const lu = cs * (x - ox) - sn * (z - oz);
      const lv = sn * (x - ox) + cs * (z - oz);
      const i0 = Math.max(0, Math.floor((lu - r - u0) / C));
      const i1 = Math.min(nu - 1, Math.floor((lu + r - u0) / C));
      const k0 = Math.max(0, Math.floor((lv - r - v0) / C));
      const k1 = Math.min(nv - 1, Math.floor((lv + r - v0) / C));
      for (let k = k0; k <= k1; k++) for (let i = i0; i <= i1; i++) fn(k * nu + i);
    };
    // 패드 로컬 좌표의 |x|, |z|에서 반폭을 뺀 값(밖이면 양수)
    const padGap = (p: Pad, c: number): [number, number] => {
      const dx = (WX[c] as number) - p.b.x;
      const dz = (WZ[c] as number) - p.b.z;
      const pc = Math.cos(p.b.rotY);
      const ps = Math.sin(p.b.rotY);
      return [Math.abs(pc * dx - ps * dz) - p.hw, Math.abs(ps * dx + pc * dz) - p.hd];
    };
    const near = new Uint8Array(nu * nv);
    if (reach === BANK_REACH)
      near.fill(1); // 띠 밖은 구역 판정이 걸러낸다
    else
      for (const p of homes) {
        yield;
        each(p.b.x, p.b.z, Math.hypot(p.hw, p.hd) + reach, (c) => {
          if (near[c]) return;
          const [gx, gz] = padGap(p, c);
          if (Math.hypot(Math.max(0, gx), Math.max(0, gz)) <= reach) near[c] = 1;
        });
      }
    const cx = ox + (cs * (u0 + u1)) / 2 + (sn * (v0 + v1)) / 2;
    const cz = oz - (sn * (u0 + u1)) / 2 + (cs * (v0 + v1)) / 2;
    const R = Math.hypot(u1 - u0, v1 - v0) / 2;
    const hi = new Uint8Array(nu * nv); // 동 보도 슬래브 위(동 둘레 보도 밖)
    const homeSet = new Set(homes);
    for (const p of pads) {
      const r = Math.hypot(p.hw, p.hd) + PAD_GAP;
      if (Math.hypot(p.b.x - cx, p.b.z - cz) > R + r) continue;
      yield;
      const own = homeSet.has(p)
        ? p.b.buildingIds.flatMap((id) => {
            const b = L.buildings[id];
            return b ? [b] : [];
          })
        : [];
      each(p.b.x, p.b.z, r, (c) => {
        const [gx, gz] = padGap(p, c);
        if (gx >= PAD_GAP || gz >= PAD_GAP) return;
        near[c] = 0;
        if (own.length === 0 || gx > -PAD_EDGE || gz > -PAD_EDGE) {
          hi[c] = 2;
          return;
        }
        if (hi[c] === 2) return;
        const x = WX[c] as number;
        const z = WZ[c] as number;
        for (const b of own) {
          const bc = Math.cos(b.rotY);
          const bs = Math.sin(b.rotY);
          const lx = Math.abs(bc * (x - b.x) - bs * (z - b.z)) - b.w / 2;
          const lz = Math.abs(bs * (x - b.x) + bc * (z - b.z)) - b.d / 2;
          if (lx < WALK && lz < WALK) {
            hi[c] = 2;
            return;
          }
        }
        hi[c] = 1;
      });
    }
    const roadAt = new Float32Array(nu * nv).fill(Infinity); // 도로 가장자리까지 m
    const roadOf = new Int32Array(nu * nv).fill(-1);
    for (const [id, r] of L.roads.entries()) {
      const mx = (r.a.x + r.b.x) / 2;
      const mz = (r.a.z + r.b.z) / 2;
      const rr = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z) / 2 + r.width / 2 + 4;
      if (Math.hypot(mx - cx, mz - cz) > R + rr) continue;
      yield;
      const ex = r.b.x - r.a.x;
      const ez = r.b.z - r.a.z;
      const ll = ex * ex + ez * ez || 1;
      each(mx, mz, rr, (c) => {
        if (!near[c]) return;
        const px = (WX[c] as number) - r.a.x;
        const pz = (WZ[c] as number) - r.a.z;
        const t = Math.max(0, Math.min(1, (px * ex + pz * ez) / ll));
        const d = Math.hypot(px - ex * t, pz - ez * t) - r.width / 2;
        if (d < (roadAt[c] as number)) {
          roadAt[c] = d;
          roadOf[c] = id;
        }
      });
    }
    const mask = new Uint8Array(nu * nv);
    const band = RIVER.bandWidth + 1;
    const qn = (nu + 1) >> 1;
    const land = new Uint8Array(qn * ((nv + 1) >> 1)); // 0 아직, 1 단지 땅, 2 아님
    for (let k = 0; k < nv; k++) {
      yield;
      let safe = 0; // 강 거리는 칸마다 C 이상 바뀌지 않으므로 멀리 있으면 몇 칸 건너뛴다
      for (let i = 0; i < nu; i++, safe--) {
        const c = k * nu + i;
        if (hi[c] === 1) {
          mask[c] = LAWN_HI;
          continue;
        }
        if (!near[c] || (roadAt[c] as number) < ROAD_GAP) continue;
        const w = { x: WX[c] as number, z: WZ[c] as number };
        const q = (k >> 1) * qn + (i >> 1); // 구역과 숲 판정은 2×2 칸 묶음 중심에서 한 번
        if (land[q] === 0) {
          const qi = Math.min(nu - 1, i | 1);
          const qk = Math.min(nv - 1, k | 1);
          const qc = qk * nu + qi;
          const mx = ((WX[qc] as number) + (WX[(k & ~1) * nu + (i & ~1)] as number)) / 2;
          const mz = ((WZ[qc] as number) + (WZ[(k & ~1) * nu + (i & ~1)] as number)) / 2;
          land[q] = zoneAt(mx, mz).id === zone.id && !isForest(mx, mz) ? 1 : 2;
        }
        if (land[q] !== 1) continue;
        if (safe <= 0) {
          const d = riverSignedDistance(w.x, w.z);
          if (d <= band) continue;
          safe = Math.floor((d - band) / C);
        }
        if (
          lakes.some(
            (k2) =>
              w.x > k2.box.minX &&
              w.x < k2.box.maxX &&
              w.z > k2.box.minZ &&
              w.z < k2.box.maxZ &&
              pointInPolygon(w, k2.poly),
          )
        )
          continue;
        mask[c] = LAWN;
      }
    }
    yield;
    const lakeNear = (w: Vec2): boolean =>
      lakes.some((k2) => k2.poly.some((p) => Math.hypot(p.x - w.x, p.z - w.z) < k2.shore + 4));
    const pu = 9 + Math.floor(seed * 4); // 칸, 보행로 격자 간격
    const pv = 8 + Math.floor(seeded01(zs + 5) * 5);
    const ou = Math.floor(seeded01(zs + 7) * pu);
    const ov = Math.floor(seeded01(zs + 9) * pv);
    for (let k = 0; k < nv; k++)
      for (let i = 0; i < nu; i++)
        if (
          (mask[k * nu + i] === LAWN || mask[k * nu + i] === LAWN_HI) &&
          ((i + ou) % pu === 0 || (k + ov) % pv === 0)
        )
          mask[k * nu + i] = mask[k * nu + i] === LAWN ? PATH : PATH_HI;
    const local = (i: number, k: number): Vec2 => ({
      x: u0 + (i + 0.5) * C,
      z: v0 + (k + 0.5) * C,
    });
    const world = (i: number, k: number): Vec2 => {
      const l = local(i, k);
      return toWorldP(ox, oz, rotY, l.x, l.z);
    };
    const cellOf = (wx: number, wz: number): number => {
      const l = toLocal(wx - ox, wz - oz, rotY);
      const i = Math.floor((l.x - u0) / C);
      const k = Math.floor((l.z - v0) / C);
      const m = i < 0 || k < 0 || i >= nu || k >= nv ? NONE : (mask[k * nu + i] as number);
      return m === LAWN || m === PATH ? m : NONE; // 진입로와 경비실은 맨땅 높이 칸에만
    };
    const yardAt = (w: Vec2, m: number): boolean =>
      yardHash
        .query({ minX: w.x, maxX: w.x, minZ: w.z, maxZ: w.z })
        .some((id) => inYard(yards[id] as AptYard, w.x, w.z, m));

    yield;
    const gates: AptGate[] = [];
    const maxGates = Math.max(1, Math.round(homes.length / 7));
    const order: number[] = [];
    for (let c = 0; c < nu * nv; c++)
      if ((mask[c] === LAWN || mask[c] === PATH) && (roadAt[c] as number) < 3.2) order.push(c);
    shuffle(order, 1, zs);
    for (const c of order) {
      yield;
      if (gates.length >= maxGates) break;
      const r = L.roads[roadOf[c] as number];
      if (!r || r.kind === 'stair') continue;
      const w = world(c % nu, Math.floor(c / nu));
      if (gates.some((g) => Math.hypot(g.x - w.x, g.z - w.z) < GATE_GAP)) continue;
      const dx = r.b.x - r.a.x;
      const dz = r.b.z - r.a.z;
      const len = Math.hypot(dx, dz) || 1;
      const t = Math.max(0, Math.min(1, ((w.x - r.a.x) * dx + (w.z - r.a.z) * dz) / (len * len)));
      if (t < 0.08 || t > 0.92) continue; // 교차로 모퉁이는 피한다
      const fx = r.a.x + dx * t;
      const fz = r.a.z + dz * t;
      let nx = w.x - fx;
      let nz = w.z - fz;
      const nl = Math.hypot(nx, nz) || 1;
      nx /= nl;
      nz /= nl;
      const ex = fx + nx * (r.width / 2);
      const ez = fz + nz * (r.width / 2);
      let drive = 0;
      for (let s = 2; s <= 40; s += 1) {
        let clear = true;
        for (const side of [-3.5, 0, 3.5]) {
          const px = ex + nx * s - nz * side;
          const pz = ez + nz * s + nx * side;
          if (cellOf(px, pz) === NONE) clear = false;
        }
        if (!clear || yardAt({ x: ex + nx * s, z: ez + nz * s }, 0)) break;
        drive = s;
      }
      if (drive < 12) continue;
      let side = 0;
      for (const sd of [1, -1] as const) {
        let ok = true;
        for (const [a, b] of [
          [7, 4],
          [7, 9],
          [10, 4],
          [10, 9],
        ] as const) {
          const px = ex + nx * b - nz * sd * a;
          const pz = ez + nz * b + nx * sd * a;
          if (cellOf(px, pz) === NONE) ok = false;
        }
        if (ok) {
          side = sd;
          break;
        }
      }
      if (side === 0) continue;
      gates.push({
        x: ex,
        z: ez,
        rotY: Math.atan2(nx, nz),
        drive,
        guard: side as 1 | -1,
      });
    }
    const nearGate = (w: Vec2, m: number): boolean =>
      gates.some((g) => {
        const l = toLocal(w.x - g.x, w.z - g.z, g.rotY);
        return Math.abs(l.x) < 6 + m && l.z > -2 && l.z < g.drive + m;
      }) || gates.some((g) => Math.hypot(w.x - g.x, w.z - g.z) < 13 + m);

    const plays: Spot[] = [];
    const maxPlays = Math.max(1, Math.round(homes.length / 4));
    const cand: number[] = [];
    for (let k = 3; k < nv - 3; k += 2) {
      yield;
      for (let i = 3; i < nu - 3; i += 2) {
        const m0 = mask[k * nu + i];
        let ok = m0 === LAWN || m0 === LAWN_HI;
        for (let dk = -3; dk <= 3 && ok; dk++)
          for (let di = -3; di <= 3 && ok; di++)
            if (mask[(k + dk) * nu + i + di] !== m0) ok = false;
        if (ok) cand.push(k * nu + i);
      }
    }
    shuffle(cand, 2, zs);
    yield;
    for (const c of cand) {
      if (plays.length >= maxPlays) break;
      const i = c % nu;
      const k = Math.floor(c / nu);
      const w = world(i, k);
      if (yardAt(w, 6) || nearGate(w, 6) || lakeNear(w)) continue;
      const l = local(i, k);
      if (plays.some((p) => Math.hypot(p.x - l.x, p.z - l.z) < PLAY_GAP)) continue;
      plays.push({ ...l, hi: mask[c] === LAWN_HI });
    }

    const density = 0.2 + seeded01(zs + 11) * 0.2;
    const trees: Spot[] = [];
    const beds: AptGround['beds'] = [];
    for (let k = 1; k < nv - 1; k++) {
      yield;
      for (let i = 1; i < nu - 1; i++) {
        const m = mask[k * nu + i];
        if (m === NONE) continue;
        const l = local(i, k);
        if (plays.some((p) => Math.abs(p.x - l.x) < 7 && Math.abs(p.z - l.z) < 7)) continue;
        if ((m === LAWN || m === LAWN_HI) && i % 2 === 0 && k % 2 === 0) {
          if (hash(i, k, zs) > density) continue;
          let edge = false;
          for (const [di, dk] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ] as const)
            if (mask[(k + dk) * nu + i + di] !== m) edge = true;
          if (edge) continue;
          const w = world(i, k);
          if (yardAt(w, 1) || nearGate(w, 1)) continue;
          trees.push({
            x: l.x + (hash(i, k, zs + 1) - 0.5) * 1.2,
            z: l.z + (hash(k, i, zs + 1) - 0.5) * 1.2,
            hi: m === LAWN_HI,
          });
        } else if ((m === PATH || m === PATH_HI) && hash(i, k, zs + 3) < 0.05) {
          const along = (i + ou) % pu === 0; // 세로 길이면 화단을 길 옆에 세로로
          const side = hash(i, k, zs + 4) < 0.5 ? -1 : 1;
          const bu = along ? l.x + side * 2 : l.x;
          const bv = along ? l.z : l.z + side * 2;
          const bi = Math.floor((bu - u0) / C);
          const bk = Math.floor((bv - v0) / C);
          if (mask[bk * nu + bi] !== (m === PATH ? LAWN : LAWN_HI)) continue;
          const w = toWorldP(ox, oz, rotY, bu, bv);
          if (yardAt(w, 1) || nearGate(w, 1)) continue;
          beds.push({ u: bu, v: bv, along, hi: m === PATH_HI });
        }
      }
    }

    const cap = Math.max(160, homes.length * 12); // 근경 나무 삼각형 상한(넓은 강변 띠)
    const keep =
      trees.length > cap ? trees.filter((_, n) => hash(n, 5, zs) < cap / trees.length) : trees;
    const rects: AptGround['rects'] = [];
    const edges: AptGround['edges'] = [];
    // 칸으로 메운 땅의 실제 경계. 칸 중심 판정과 같은 조건을 점에서 다시 본다
    const dry = new Map<number, boolean>(); // 32 m 칸 전체가 강에서 먼가
    const farFromRiver = (u: number, v: number): boolean => {
      const iu = Math.floor(u / 32);
      const iv = Math.floor(v / 32);
      const key = iu * 4096 + iv;
      let far = dry.get(key);
      if (far === undefined) {
        const m = toWorldP(ox, oz, rotY, iu * 32 + 16, iv * 32 + 16);
        far = riverSignedDistance(m.x, m.z) > band + 23; // 칸 반대각선 22.6 m
        dry.set(key, far);
      }
      return far;
    };
    const inside = (u: number, v: number): boolean => {
      const w = toWorldP(ox, oz, rotY, u, v);
      const at = { minX: w.x, maxX: w.x, minZ: w.z, maxZ: w.z };
      for (const id of roadHash.query(at)) {
        const r = L.roads[id];
        if (r && pointSegmentDistance(w, r.a, r.b) < r.width / 2 - TUCK) return false;
      }
      const gap = (p: Pad): [number, number] => {
        const l = toLocal(w.x - p.b.x, w.z - p.b.z, p.b.rotY);
        return [Math.abs(l.x) - p.hw, Math.abs(l.z) - p.hd];
      };
      for (const id of padHash.query(at)) {
        const [gx, gz] = gap(pads[id] as Pad);
        if (gx < -TUCK && gz < -TUCK) return false;
      }
      if (
        reach !== BANK_REACH &&
        !padHash
          .query({
            minX: w.x - reach,
            maxX: w.x + reach,
            minZ: w.z - reach,
            maxZ: w.z + reach,
          })
          .some((id) => {
            const p = pads[id] as Pad;
            if (!homeSet.has(p)) return false;
            const [gx, gz] = gap(p);
            return Math.hypot(Math.max(0, gx), Math.max(0, gz)) <= reach;
          })
      )
        return false;
      return (
        (farFromRiver(u, v) || riverSignedDistance(w.x, w.z) > band) &&
        zoneAt(w.x, w.z).id === zone.id &&
        !isForest(w.x, w.z) &&
        !lakes.some((k) => pointInPolygon(w, k.poly))
      );
    };
    const isLow = (i: number, k: number): boolean => {
      if (i < 0 || k < 0 || i >= nu || k >= nv) return false;
      const m = mask[k * nu + i];
      return m === LAWN || m === PATH;
    };
    const lows = (i: number, k: number, n: number, m: number): number => {
      let sum = 0;
      for (let kk = k - m; kk < k + n + m; kk++)
        for (let ii = i - m; ii < i + n + m; ii++) if (isLow(ii, kk)) sum++;
      return sum;
    };
    const knots = new Uint8Array((nu + 9) * (nv + 9)); // 칸 꼭짓점: 0 아직, 1 안, 2 밖
    const knot = (i: number, k: number): boolean => {
      const c = k * (nu + 9) + i;
      if (knots[c] === 0) {
        const all = isLow(i, k) && isLow(i - 1, k) && isLow(i, k - 1) && isLow(i - 1, k - 1);
        const quads = i % 2 === 1 || k % 2 === 1; // 2×2 묶음 안쪽이면 구역 판정이 한 점뿐이다
        knots[c] =
          (all && !quads) || (lows(i, k, 0, 2) > 0 && inside(u0 + i * C, v0 + k * C)) ? 1 : 2; // 잔디 칸에서 4 m 넘게 떨어지면 볼 것 없이 밖
      }
      return knots[c] === 1;
    };
    // 한 변 n칸 사각형에서 안쪽만 남긴 볼록 조각
    const clip = (i: number, k: number, n: number): Vec2[] => {
      const ring = [
        [i, k],
        [i, k + n],
        [i + n, k + n],
        [i + n, k],
      ] as const;
      const pts: Vec2[] = [];
      ring.forEach(([ai, ak], q) => {
        const [bi, bk] = ring[(q + 1) % 4] as readonly [number, number];
        const A = { x: u0 + ai * C, z: v0 + ak * C };
        const B = { x: u0 + bi * C, z: v0 + bk * C };
        const inA = knot(ai, ak);
        if (inA) pts.push(A);
        if (inA === knot(bi, bk)) return;
        let t0 = 0;
        let t1 = 1;
        for (let step = 0; step < 4 + n / 2; step++) {
          const t = (t0 + t1) / 2;
          if (inside(A.x + (B.x - A.x) * t, A.z + (B.z - A.z) * t) === inA) t0 = t;
          else t1 = t;
        }
        const t = (t0 + t1) / 2;
        pts.push({ x: A.x + (B.x - A.x) * t, z: A.z + (B.z - A.z) * t });
      });
      return pts;
    };
    // 먼 층 잔디는 4 m 묶음으로 합친다. 경계는 16 m에서 시작해 곧은 선 하나로 안 되는 곳만 4 m까지 쪼개 자른다
    const cu = nu >> 1;
    const cv = nv >> 1;
    const coarse = new Uint8Array(cu * cv);
    const rest = mask.slice();
    yield;
    for (let k = 0; k < nv; k++)
      for (let i = 0; i < nu; i++) {
        const c = k * nu + i;
        if (mask[c] === LAWN) rest[c] = NONE;
        else if (mask[c] === PATH) rest[c] = EDGE_PATH;
        if (i % 2 || k % 2 || i + 1 >= nu || k + 1 >= nv) continue;
        const cells = [c, c + 1, c + nu, c + nu + 1];
        if (!cells.every((q) => mask[q] === LAWN_HI || mask[q] === PATH_HI)) continue;
        coarse[(k >> 1) * cu + (i >> 1)] = LAWN_HI;
        for (const q of cells) rest[q] = mask[q] === PATH_HI ? EDGE_PATH_HI : NONE;
      }
    const slack = 0.7; // m, 조각 변에 이만큼 가까운 격자점은 어긋나도 된다
    const fits = (pts: Vec2[], i: number, k: number, n: number): boolean => {
      for (let kk = k; kk <= k + n; kk += 2)
        for (let ii = i; ii <= i + n; ii += 2) {
          const p = { x: u0 + ii * C, z: v0 + kk * C };
          let depth = pts.length > 2 ? Infinity : -Infinity; // 볼록 조각 안이면 양수
          pts.forEach((a, q) => {
            const e = pts[(q + 1) % pts.length] as Vec2;
            const len = Math.hypot(e.x - a.x, e.z - a.z);
            if (len > 1e-6)
              depth = Math.min(
                depth,
                ((e.z - a.z) * (p.x - a.x) - (e.x - a.x) * (p.z - a.z)) / len,
              );
          });
          if (knot(ii, kk) ? depth < -slack : depth > slack) return false;
        }
      return true;
    };
    const carve = (i: number, k: number, n: number): void => {
      if (lows(i, k, n, 1) === 0) return;
      const pts = clip(i, k, n);
      if (n > 2 && !fits(pts, i, k, n)) {
        const h = n / 2;
        for (const dk of [0, h]) for (const di of [0, h]) carve(i + di, k + dk, h);
        return;
      }
      const corners = [0, n].every((a) => knot(i + a, k) && knot(i + a, k + n));
      if (corners)
        for (let kk = k >> 1; kk < Math.min(cv, (k + n) >> 1); kk++)
          for (let ii = i >> 1; ii < Math.min(cu, (i + n) >> 1); ii++) coarse[kk * cu + ii] = LAWN;
      else if (pts.length > 2) edges.push({ pts, near: false });
      else
        for (let kk = k; kk < k + n; kk++)
          for (let ii = i; ii < i + n; ii++) {
            const fine = isLow(ii, kk) ? clip(ii, kk, 1) : [];
            if (fine.length > 2) edges.push({ pts: fine, near: true }); // 묶음보다 좁은 틈
          }
    };
    for (let k = 0; k < nv; k += 8)
      for (let i = 0; i < nu; i += 8) {
        carve(i, k, 8);
        yield;
      }
    const push = (
      r: { i0: number; k0: number; i1: number; k1: number },
      size: number,
      path: boolean,
      hi: boolean,
      near: boolean,
    ): void => {
      rects.push({
        u0: u0 + r.i0 * size,
        v0: v0 + r.k0 * size,
        u1: u0 + r.i1 * size,
        v1: v0 + r.k1 * size,
        path,
        hi,
        near,
      });
    };
    yield;
    for (const hi of [false, true])
      for (const r of greedy(coarse, cu, cv, [hi ? LAWN_HI : LAWN]))
        push(r, 2 * C, false, hi, false);
    for (const [vals, path, hi] of [
      [[LAWN_HI, PATH_HI], false, true],
      [[PATH, EDGE_PATH], true, false],
      [[PATH_HI, EDGE_PATH_HI], true, true],
    ] as const) {
      yield;
      for (const r of greedy(rest, nu, nv, vals)) push(r, C, path, hi, true);
    }
    out.push({
      zoneId: zone.id,
      x: ox,
      z: oz,
      rotY,
      rects,
      edges,
      trees: keep,
      beds,
      plays,
      gates,
      seed,
    });
  }
  return out;
}

function groundStyles(G: AptGround): { lawn: Style; path: Style; bed: number } {
  const lawn = scaleHex(APT.lawn, 0.9 + seeded01(Math.floor(G.seed * 1e6) + 21) * 0.2);
  const path = APT.paths[Math.floor(G.seed * APT.paths.length)] ?? APT.paths[0];
  const bed =
    APT.flowers[Math.floor(seeded01(Math.floor(G.seed * 1e6) + 23) * APT.flowers.length)] ??
    APT.flowers[0];
  return { lawn: plain(lawn, 0.95), path: plain(path, 0.85), bed };
}

// 그리는 단위: 한 칸 메시에 들어갈 조각(위치로 칸을 고른다)
export interface GroundPiece {
  x: number;
  z: number;
  draw: (g: GeoBuilder, mode: Layer) => void;
}

function frame(G: AptGround, g: GeoBuilder, mode: Layer, seed: number): Site {
  const b: Block = {
    id: 0,
    zoneId: G.zoneId,
    district: 'apartment',
    x: G.x,
    z: G.z,
    w: 0,
    d: 0,
    rotY: G.rotY,
    buildingIds: [],
  };
  return site(g, b, seed, mode);
}

function gateSite(g: GeoBuilder, G: AptGround, gate: AptGate, mode: Layer): Site {
  const b: Block = {
    id: 0,
    zoneId: G.zoneId,
    district: 'apartment',
    x: gate.x,
    z: gate.z,
    w: 0,
    d: 0,
    rotY: gate.rotY,
    buildingIds: [],
  };
  return site(g, b, G.seed + gate.drive, mode);
}

// 문주(기둥 둘과 위 보), 경비실, 차단기, 진입로. 로컬 +z가 단지 안쪽, z 0이 도로 가장자리
function gate(g: GeoBuilder, G: AptGround, A: AptGate, mode: Layer): void {
  const S = gateSite(g, G, A, mode);
  const dy = 0.1 - SIDEWALK_H;
  S.layer = 'far';
  flat(S, 0, A.drive / 2, 7, A.drive, plain(ROAD.asphalt, 0.9), dy);
  S.layer = 'near';
  const stone = plain(APT.gateStone, 0.6);
  const sd = A.guard;
  for (const u of [-4.6, 4.6]) S.box(u, 5, 1.3, 6.2, 1.3, stone, dy);
  S.box(0, 5, 10.6, 0.9, 1.6, stone, dy + 6.2);
  S.box(0, 5 - 0.82, 8.2, 0.22, 0.04, glow(APT.gateGlow, 1.6), dy + 6.55); // 보 앞면 빛 띠
  S.box(0, 9, 7, 0.1, 0.9, plain(ROAD.markYellow, 0.6), dy); // 과속 방지턱
  for (let i = 0; i < 4; i++)
    S.box(
      sd * (2.6 - i * 0.75 - 0.375),
      7.5,
      0.75,
      0.1,
      0.1,
      plain(i % 2 ? APT.barRed : APT.barWhite, 0.5),
      dy + 1,
    ); // 차단기
  S.box(sd * 3.3, 7.5, 0.3, 1.1, 0.3, plain(APT.guardWall, 0.6), dy);
  const gx = sd * 8.2;
  const gz = 6.5;
  S.box(gx, gz, 3.4, 2.7, 3.4, plain(APT.guardWall, 0.7), dy);
  S.box(gx - sd * 1.72, gz, 0.04, 1.0, 2.6, plain(PLAZA.glass, 0.15), dy + 1.1); // 진입로 쪽 창
  S.box(gx, gz - 1.72, 2.6, 1.0, 0.04, plain(PLAZA.glass, 0.15), dy + 1.1);
  S.box(gx, gz, 4.4, 0.22, 4.4, plain(APT.gateStone, 0.6), dy + 2.7);
  S.box(gx - sd * 2.2, gz, 0.06, 0.06, 3.6, glow(APT.gateGlow, 1.2), dy + 2.66);
  lamp(S, -sd * 6, 2);
}

export function groundPieces(G: AptGround): GroundPiece[] {
  const { lawn, path, bed } = groundStyles(G);
  const out: GroundPiece[] = [];
  const lift = (hi: boolean): number => (hi ? HI_DY : DY);
  const at = (u: number, v: number): Vec2 => toWorldP(G.x, G.z, G.rotY, u, v);
  for (const r of G.rects) {
    const p = at((r.u0 + r.u1) / 2, (r.v0 + r.v1) / 2);
    out.push({
      x: p.x,
      z: p.z,
      draw: (g, mode) => {
        if (mode !== (r.near ? 'near' : 'far')) return;
        const S = frame(G, g, mode, G.seed);
        S.layer = mode;
        flat(
          S,
          (r.u0 + r.u1) / 2,
          (r.v0 + r.v1) / 2,
          r.u1 - r.u0,
          r.v1 - r.v0,
          r.path ? path : lawn,
          lift(r.hi) + (r.path ? PATH_LIFT : 0),
        );
      },
    });
  }
  for (const e of G.edges) {
    const pts = e.pts.map((q) => {
      const p = at(q.x, q.z);
      return { x: p.x, y: terrainHeight(p.x, p.z) + SIDEWALK_H + DY, z: p.z };
    });
    const p0 = pts[0];
    if (!p0) continue;
    out.push({
      x: p0.x,
      z: p0.z,
      draw: (g, mode) => {
        if (mode === (e.near ? 'near' : 'far')) g.fan(pts, lawn);
      },
    });
  }
  G.trees.forEach((t, n) => {
    const p = at(t.x, t.z);
    out.push({
      x: p.x,
      z: p.z,
      draw: (g, mode) => {
        if (mode !== 'near') return;
        const S = frame(G, g, mode, G.seed + n * 0.001);
        plant(S, t.x, t.z, lift(t.hi), false);
      },
    });
  });
  for (const b of G.beds) {
    const p = at(b.u, b.v);
    out.push({
      x: p.x,
      z: p.z,
      draw: (g, mode) => {
        if (mode !== 'near') return;
        const S = frame(G, g, mode, G.seed);
        S.layer = 'near';
        const dy = lift(b.hi);
        const w = b.along ? 1.4 : 4;
        const d = b.along ? 4 : 1.4;
        S.box(b.u, b.v, w, 0.4, d, plain(APT.bedCurb, 0.8), dy);
        S.box(b.u, b.v, w - 0.3, 0.12, d - 0.3, plain(bed, 0.9), dy + 0.4);
        S.box(b.u, b.v, w - 0.5, 0.2, d - 0.5, plain(mixHex(bed, APT.lawn, 0.6), 0.9), dy + 0.4);
      },
    });
  }
  for (const pl of G.plays) {
    const p = at(pl.x, pl.z);
    out.push({
      x: p.x,
      z: p.z,
      draw: (g, mode) => {
        if (mode !== 'near') return;
        const S = frame(G, g, mode, G.seed + pl.x * 1e-4);
        playground(S, pl.x, pl.z);
        bench(S, pl.x + 6.2, pl.z, false);
        bench(S, pl.x - 6.2, pl.z, false);
        lamp(S, pl.x + 5.8, pl.z + 5.8);
      },
    });
  }
  for (const A of G.gates)
    out.push({
      x: A.x,
      z: A.z,
      draw: (g, mode) => gate(g, G, A, mode),
    });
  return out;
}
