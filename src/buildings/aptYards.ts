import { TERRAIN_COLORS } from '../core/palette';
import { zoneBank, zoneAt } from '../city/districts';
import { pointSegmentDistance, toLocal } from '../city/math';
import { riverSignedDistance } from '../city/river';
import { SIDEWALK } from '../city/constants';
import type { Block, BuildingSpec, Layout, Road } from '../city/types';
import type { GeoBuilder, Style } from './builder';
import { PLAZA, ROAD } from './colors';
import { seeded01 } from './params';
import { bench, flat, lamp, plant, playground, site, type Layer, type Site } from './plazas';
import { SIDEWALK_H } from './roads';
import { plain } from './shapes';
import { drain, type Steps } from './slices';

// 아파트 동마다 앞 마당에 주차장, 산책로, 잔디, 나무, 놀이터를 깐다. 강변 줄 단지는 땅 쪽, 격자 단지는 넓은 쪽.
// 나머지 빈 땅은 aptGrounds가 덮는다
export interface AptYard {
  slab: number;
  x: number; // 마당 사각형 중심
  z: number;
  rotY: number;
  w: number; // 동 길이 방향
  d: number; // 동에서 멀어지는 방향
  flip: 1 | -1; // 로컬 z에 곱하면 동에서 멀어지는 쪽
  park: number; // 주차장 깊이, 0이면 없음
  lot: number; // 주차장 길이(동 길이)
  play: boolean;
  seed: number;
}

const WALK = SIDEWALK.apartment ?? 6; // 동 둘레 보도 슬래브 폭
const ROW_GAP = 58; // singleLots ROW_PITCH - SLAB_DEPTH
const DEPTH = ROW_GAP - 2 * WALK;
const SIDE = 7.5; // m, 동 끝 너머로 늘리는 폭(동 사이 16 m 틈의 절반 아래)
const MIN_DEPTH = 12;
const PARK_DEPTH = 16; // 주차면 5 m + 통로 6 m + 주차면 5 m
const PARK_SINGLE = 11; // 주차면 5 m + 통로 6 m
const STEP = 2; // m, 깊이 탐색 간격
const SAMPLE = 4; // m, 길이 방향 표본 간격
const CELL = 64;

class Grid<T> {
  private map = new Map<string, T[]>();
  add(x: number, z: number, r: number, v: T): void {
    for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i++)
      for (let k = Math.floor((z - r) / CELL); k <= Math.floor((z + r) / CELL); k++) {
        const key = `${i},${k}`;
        const a = this.map.get(key);
        if (a) a.push(v);
        else this.map.set(key, [v]);
      }
  }
  at(x: number, z: number): readonly T[] {
    return this.map.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) ?? [];
  }
}

function yardFree(
  roads: Grid<Road>,
  blocks: Grid<Block>,
  zoneId: string,
  own: number,
  x: number,
  z: number,
): boolean {
  const p = { x, z };
  for (const r of roads.at(x, z))
    if (pointSegmentDistance(p, r.a, r.b) < r.width / 2 + 1) return false;
  for (const b of blocks.at(x, z)) {
    if (b.id === own) continue;
    const l = toLocal(x - b.x, z - b.z, b.rotY);
    if (Math.abs(l.x) < b.w / 2 + WALK - 0.5 && Math.abs(l.z) < b.d / 2 + WALK - 0.5) return false;
  }
  return zoneAt(x, z).id === zoneId; // 마당은 동의 땅 쪽에만 깔려 강변 띠에 닿지 않는다(테스트가 지킨다)
}

// 동 길이 방향 u마다 동에서 얼마나 멀리까지 비어 있는지 잰다
function reach(
  roads: Grid<Road>,
  blocks: Grid<Block>,
  b: BuildingSpec,
  flip: number,
  u: number,
  v0: number,
): number {
  const c = Math.cos(b.rotY);
  const s = Math.sin(b.rotY);
  for (let v = 0; v <= DEPTH; v += STEP) {
    const lz = flip * (v0 + v);
    if (!yardFree(roads, blocks, b.zoneId, b.blockId, b.x + c * u + s * lz, b.z - s * u + c * lz))
      return v - STEP;
  }
  return DEPTH;
}

export const planAptYards = (L: Layout): AptYard[] => drain(aptYardSteps(L));

export function* aptYardSteps(L: Layout): Steps<AptYard[]> {
  const roads = new Grid<Road>();
  for (const r of L.roads) {
    const r2 = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z) / 2 + r.width;
    roads.add((r.a.x + r.b.x) / 2, (r.a.z + r.b.z) / 2, r2, r);
  }
  const blocks = new Grid<Block>();
  for (const k of L.blocks) blocks.add(k.x, k.z, Math.hypot(k.w, k.d) / 2 + WALK + 1, k);
  const out: AptYard[] = [];
  let n = 0;
  for (const b of L.buildings) {
    if (b.archetype !== 'apartmentSlab' || b.district !== 'apartment') continue;
    yield;
    const s = Math.sin(b.rotY);
    const c = Math.cos(b.rotY);
    const hw = b.w / 2;
    const v0 = (L.blocks[b.blockId]?.d ?? b.d) / 2 + WALK;
    const fit = (flip: number): { ext: number; d: number } | null => {
      const cols: { u: number; r: number }[] = [];
      for (
        let u = -hw - SIDE;
        u <= hw + SIDE + 0.01;
        u += (2 * (hw + SIDE)) / Math.ceil((2 * (hw + SIDE)) / SAMPLE)
      )
        cols.push({ u, r: reach(roads, blocks, b, flip, u, v0) });
      for (const u of [hw, hw * 0.75])
        // 후보 마당의 끝 모서리도 잰다(표본 사이로 비스듬한 도로가 지나간다)
        for (const sg of [-1, 1])
          cols.push({ u: sg * u, r: reach(roads, blocks, b, flip, sg * u, v0) });
      let found: { ext: number; d: number } | null = null;
      for (const ext of [SIDE, 0, -hw * 0.25]) {
        const d = Math.min(...cols.filter((q) => Math.abs(q.u) <= hw + ext + 0.01).map((q) => q.r));
        if (d >= MIN_DEPTH && (!found || 2 * (hw + ext) * d > 2 * (hw + found.ext) * found.d))
          found = { ext, d };
      }
      return found;
    };
    const area = (f: { ext: number; d: number } | null): number => (f ? (hw + f.ext) * f.d : 0);
    let flip: 1 | -1;
    let found: { ext: number; d: number } | null;
    if (zoneBank(b.zoneId)) {
      flip =
        riverSignedDistance(b.x - s * 30, b.z - c * 30) >
        riverSignedDistance(b.x + s * 30, b.z + c * 30)
          ? -1
          : 1;
      found = fit(flip);
    } else {
      const a = fit(1);
      const z = fit(-1);
      flip = area(z) > area(a) ? -1 : 1; // 격자 단지는 동 앞뒤 중 넓은 쪽
      found = flip === 1 ? a : z;
    }
    if (!found) continue;
    const w = 2 * (hw + found.ext);
    const mid = v0 + found.d / 2;
    const seed = seeded01(b.id * 4271 + 3);
    const full = found.d >= PARK_DEPTH + 8;
    out.push({
      slab: b.id,
      x: b.x + s * flip * mid,
      z: b.z + c * flip * mid,
      rotY: b.rotY,
      w,
      d: found.d,
      flip,
      park: full
        ? seed < 0.2
          ? PARK_SINGLE
          : PARK_DEPTH
        : found.d >= PARK_SINGLE + 6
          ? PARK_SINGLE
          : 0,
      lot: Math.min(w, 2 * hw),
      play: n++ % 2 === 0 && found.d >= PARK_DEPTH + 8 + 12,
      seed,
    });
  }
  return out;
}

const TILE = 8; // m, 경사진 마당은 이 크기로 나눠 지형을 따른다

function ground(
  S: Site,
  Y: AptYard,
  u0: number,
  u1: number,
  v0: number,
  v1: number,
  st: Style,
  dy: number,
): void {
  const nu = Math.max(1, Math.ceil((u1 - u0) / TILE));
  const nv = Math.max(1, Math.ceil((v1 - v0) / TILE));
  for (let i = 0; i < nu; i++)
    for (let k = 0; k < nv; k++) {
      const a = u0 + ((u1 - u0) * i) / nu;
      const b = u0 + ((u1 - u0) * (i + 1)) / nu;
      const p = v0 + ((v1 - v0) * k) / nv;
      const q = v0 + ((v1 - v0) * (k + 1)) / nv;
      flat(S, (a + b) / 2, lz(Y, (p + q) / 2), b - a, q - p, st, dy);
    }
}

const lz = (Y: AptYard, v: number): number => Y.flip * (v - Y.d / 2); // v: 동 쪽 마당 끝에서 잰 거리

function emitYard(g: GeoBuilder, Y: AptYard, mode: Layer): void {
  const b: Block = {
    id: Y.slab,
    zoneId: '',
    district: 'apartment',
    x: Y.x,
    z: Y.z,
    w: Y.w,
    d: Y.d,
    rotY: Y.rotY,
    buildingIds: [],
  };
  const S = site(g, b, Y.seed, mode);
  const { rng } = S;
  const dy = 0.06 - SIDEWALK_H + (Y.slab % 2) * 0.02; // 보도 슬래브보다 낮게, 이웃 마당과 겹치는 가장자리에서 깜박이지 않게
  const hw = Y.w / 2;
  const lot = Y.lot / 2;
  const P = Y.park;
  S.layer = 'far';
  const lawn = plain(TERRAIN_COLORS.park, 0.95);
  const walk = plain(PLAZA.walk, 0.85);
  if (P > 0) {
    ground(S, Y, -lot, lot, 0, P, plain(ROAD.asphalt, 0.9), dy);
    if (hw > lot) {
      ground(S, Y, -hw, -lot, 0, P, lawn, dy);
      ground(S, Y, lot, hw, 0, P, lawn, dy);
    }
    ground(S, Y, -hw, hw, P, P + 2.5, walk, dy);
  }
  const g0 = P > 0 ? P + 2.5 : 0;
  ground(S, Y, -hw, hw, g0, Y.d, lawn, dy);

  S.layer = 'near';
  if (P > 0) {
    const line = plain(ROAD.markWhite, 0.7);
    const stall = 2.6;
    const n = Math.floor((2 * lot - 2) / stall);
    const start = -(n * stall) / 2;
    const rows: (readonly [number, number])[] =
      P > PARK_SINGLE
        ? [
            [0, 1],
            [P - 5, -1],
          ]
        : [[0, 1]];
    for (const [r0, face] of rows) {
      for (let i = 0; i <= n; i++)
        S.box(start + i * stall, lz(Y, r0 + 2.5), 0.12, 0.02, 5, line, dy + 0.01);
      for (let i = 0; i < n; i++) {
        if (rng.next() > 0.6) continue;
        const cx = start + (i + 0.5) * stall;
        const cz = lz(Y, r0 + 2.5 + face * 0.2);
        const col = PLAZA.cars[rng.int(0, PLAZA.cars.length - 1)] ?? PLAZA.cars[0];
        S.box(cx, cz, 1.8, 0.7, 4.3, plain(col, 0.4), dy + 0.25);
        S.box(cx, cz + Y.flip * face * 0.2, 1.6, 0.55, 2.3, plain(PLAZA.glass, 0.2), dy + 0.95);
      }
    }
    for (let u = -hw + 6; u <= hw - 6; u += 22) lamp(S, u, lz(Y, P + 0.4));
  }
  const green = Y.d - g0;
  const playU = Y.play ? (rng.next() < 0.5 ? -1 : 1) * Math.min(hw * 0.5, hw - 8) : Infinity;
  const playV = g0 + green / 2;
  for (const v of green > 14 ? [g0 + 4, Y.d - 3.5] : [g0 + green / 2]) {
    for (let u = -hw + 3 + rng.range(0, 3); u <= hw - 3; u += rng.range(7, 11)) {
      if (Math.abs(u - playU) < 8 && Math.abs(v - playV) < 9) continue;
      plant(S, u, lz(Y, v + rng.range(-0.8, 0.8)), dy, false);
    }
  }
  if (Y.play) {
    playground(S, playU, lz(Y, playV));
    bench(S, playU + (playU > 0 ? -6.5 : 6.5), lz(Y, playV), false);
  }
}

export const emitYardFar = (g: GeoBuilder, Y: AptYard): void => emitYard(g, Y, 'far');
export const emitYardNear = (g: GeoBuilder, Y: AptYard): void => emitYard(g, Y, 'near');
