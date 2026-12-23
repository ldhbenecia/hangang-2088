import * as THREE from 'three';
import { MATERIAL, NEON } from '../core/palette';
import { buildingContaining } from '../city/layout';
import type { BuildingSpec, Layout, Tier } from '../city/types';
import { GeoBuilder } from './builder';
import { formSpec } from './futureForm';
import { emitKit, emitKitNear, planKits } from './facadeKit';
import { emitPlazaFar, emitPlazaNear, planPlazas } from './plazas';
import { aptYardSteps, emitYardFar, emitYardNear } from './aptYards';
import { aptGroundSteps, groundPieces, type GroundPiece } from './aptGrounds';
import { addLateDetail } from './lateDetail';
import {
  emitLink,
  emitPost,
  emitYardNear as emitWorksNear,
  emitYardWorks,
  planZoneWorks,
} from './zoneWorks';
import { planTrails } from '../terrain/trailPlan';
import { emitPavilion, emitPylon, emitPylonNear, emitTrail, emitWires } from './trails';
import { emitPodium, emitRoof, planPodiums, planRoofs } from './megaworks';
import { FACADE, fitCells, scaleHex, seeded01 } from './params';
import type { Steps } from './slices';
export { nextFrame, runSliced } from './slices';
import { band, glow, plain, rectOutline, style, walls } from './shapes';

// 2088 공중 구조물(ART_DIRECTION 4.6): 이웃 고층을 잇는 통로, 넓은 공중 데크, 꼭대기를 잇는 문 모양 메가 블록.
// 첫 프레임 뒤에 동적 import로 불러와 초기 묶음을 늘리지 않는다
export type SpanKind = 'walk' | 'deck' | 'gate';

export interface Span {
  kind: SpanKind;
  a: number;
  b: number;
  ax: number; // 양 끝, 면 안으로 0.5 m 묻힘
  az: number;
  bx: number;
  bz: number;
  y0: number;
  y1: number;
  width: number;
}

export const SPAN_MIN_H = 120; // m, 두 동 모두
export const WALK_Y = [100, 300] as const; // m, 지면 위
export const SPAN_GAP = [10, 70] as const; // m, 면 사이
export const MAX_SPANS = 64;
const MAX_PER_BUILDING = 4;
const MAX_SKEW = Math.cos((22 * Math.PI) / 180);
const GATE_MIN_H = 150;
const WALK = { h: 5.5, w: 7 };
const DECK = { h: 2.6, maxW: 24, gap: 48 };

interface Face {
  t: Tier;
  r: number;
  width: number;
}

const tierAt = (s: BuildingSpec, y0: number, y1: number): Tier | undefined =>
  s.tiers.find((t) => y0 >= t.y0 + 0.5 && y1 <= t.y1 - 0.5);

function face(s: BuildingSpec, t: Tier, ux: number, uz: number): Face | null {
  if (t.shape === 'cylinder') return null;
  const c = Math.cos(s.rotY);
  const sn = Math.sin(s.rotY);
  const lx = Math.abs(c * ux - sn * uz);
  const lz = Math.abs(sn * ux + c * uz);
  if (Math.max(lx, lz) < MAX_SKEW) return null;
  const alongX = lx >= lz;
  return {
    t,
    r: alongX ? t.w / 2 / lx : t.d / 2 / lz,
    width: (alongX ? t.d : t.w) - 2 * t.chamfer,
  };
}

function spanAt(
  L: Layout,
  A: BuildingSpec,
  B: BuildingSpec,
  kind: SpanKind,
  y0: number,
  h: number,
  w: number,
): Span | null {
  const y1 = y0 + h;
  const ta = tierAt(A, y0, y1);
  const tb = tierAt(B, y0, y1);
  const a0 = A.tiers[0];
  const b0 = B.tiers[0];
  if (!ta || !tb || !a0 || !b0) return null;
  if (ta.w * ta.d < a0.w * a0.d * 0.3 || tb.w * tb.d < b0.w * b0.d * 0.3) return null; // 하늘 정원 코어
  const dx = tb.x - ta.x;
  const dz = tb.z - ta.z;
  const len = Math.hypot(dx, dz);
  if (len < 1) return null;
  const ux = dx / len;
  const uz = dz / len;
  const fa = face(A, ta, ux, uz);
  const fb = face(B, tb, -ux, -uz);
  if (!fa || !fb) return null;
  const width = kind === 'walk' ? w : Math.min(w, fa.width * 0.85, fb.width * 0.85);
  if (width < (kind === 'gate' ? 14 : kind === 'deck' ? 10 : WALK.w)) return null;
  const gap = len - fa.r - fb.r;
  if (gap < SPAN_GAP[0] || gap > (kind === 'deck' ? DECK.gap : SPAN_GAP[1])) return null;
  for (let s = 1.5; s < gap - 1; s += 3) {
    for (const side of [-0.45, 0, 0.45]) {
      const x = ta.x + ux * (fa.r + s) - uz * side * width;
      const z = ta.z + uz * (fa.r + s) + ux * side * width;
      for (const yy of [y0 + 0.2, y1 - 0.2]) {
        const hit = buildingContaining(L, x, yy, z);
        if (hit !== null && hit !== A.id && hit !== B.id) return null;
      }
    }
  }
  return {
    kind,
    a: A.id,
    b: B.id,
    ax: ta.x + ux * (fa.r - 0.5),
    az: ta.z + uz * (fa.r - 0.5),
    bx: tb.x - ux * (fb.r - 0.5),
    bz: tb.z - uz * (fb.r - 0.5),
    y0,
    y1,
    width,
  };
}

function crosses(p: Span, q: Span): boolean {
  if (p.y1 + 2 < q.y0 || q.y1 + 2 < p.y0) return false;
  const d = (ax: number, az: number, bx: number, bz: number, cx: number, cz: number): number =>
    (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
  const pad = (p.width + q.width) / 2;
  const mx = (p.ax + p.bx) / 2 - (q.ax + q.bx) / 2;
  const mz = (p.az + p.bz) / 2 - (q.az + q.bz) / 2;
  if (Math.hypot(mx, mz) < pad) return true;
  return (
    d(p.ax, p.az, p.bx, p.bz, q.ax, q.az) * d(p.ax, p.az, p.bx, p.bz, q.bx, q.bz) < 0 &&
    d(q.ax, q.az, q.bx, q.bz, p.ax, p.az) * d(q.ax, q.az, q.bx, q.bz, p.bx, p.bz) < 0
  );
}

export function planSkyworks(L: Layout): Span[] {
  const tall = L.buildings
    .filter((b) => b.h >= SPAN_MIN_H && !b.tags.landmark && !b.twin)
    .map(formSpec);
  const pairs: { A: BuildingSpec; B: BuildingSpec; low: number }[] = [];
  for (let i = 0; i < tall.length; i++) {
    const A = tall[i] as BuildingSpec;
    for (let j = i + 1; j < tall.length; j++) {
      const B = tall[j] as BuildingSpec;
      const reach = (SPAN_GAP[1] + (Math.max(A.w, A.d) + Math.max(B.w, B.d)) / 2) * 1.1;
      if (Math.hypot(B.x - A.x, B.z - A.z) > reach) continue;
      pairs.push({ A, B, low: Math.min(A.baseY + A.h, B.baseY + B.h) });
    }
  }
  pairs.sort((p, q) => q.low - p.low || p.A.id - q.A.id || p.B.id - q.B.id);
  const used = new Map<number, number>();
  const gates = new Map<string, number>();
  const decks = new Map<string, number>();
  const out: Span[] = [];
  const add = (s: Span | null): boolean => {
    if (!s || out.length >= MAX_SPANS || out.some((o) => crosses(o, s))) return false;
    out.push(s);
    for (const id of [s.a, s.b]) used.set(id, (used.get(id) ?? 0) + 1);
    return true;
  };
  const room = (A: BuildingSpec, B: BuildingSpec): boolean =>
    (used.get(A.id) ?? 0) < MAX_PER_BUILDING && (used.get(B.id) ?? 0) < MAX_PER_BUILDING;

  for (const { A, B, low } of pairs) {
    if (!room(A, B)) continue;
    const base = Math.max(A.baseY, B.baseY);
    const windowY = A.baseY + A.groundFloorH;
    const snap = (y: number): number => windowY + Math.floor((y - windowY) / A.floorH) * A.floorH;
    const zone = A.zoneId;
    const r = (n: number): number => seeded01(A.id * 7919 + B.id * 104729 + n);
    const try3 = (kind: SpanKind, want: number, h: number, w: number, lo: number, hi: number) => {
      for (let k = 0; k < 6; k++) {
        const y = snap(want + (k % 2 === 0 ? 1 : -1) * Math.ceil(k / 2) * 2 * A.floorH);
        if (y >= lo && y + h <= hi && add(spanAt(L, A, B, kind, y, h, w))) return true;
      }
      return false;
    };

    if ((gates.get(zone) ?? 0) < 1 && Math.min(A.h, B.h) >= GATE_MIN_H) {
      const h = A.floorH * (4 + Math.floor(r(1) * 4));
      if (try3('gate', low - 4 - h, h, 40, base + 60, low - 3)) {
        gates.set(zone, (gates.get(zone) ?? 0) + 1);
      }
    }
    const lo = base + WALK_Y[0];
    const hi = Math.min(low - 15, base + WALK_Y[1]);
    if (hi - lo < 10) continue;
    if (
      (decks.get(zone) ?? 0) < 2 &&
      try3('deck', lo + (hi - lo) * (0.3 + 0.3 * r(2)), DECK.h, DECK.maxW, lo, hi)
    ) {
      decks.set(zone, (decks.get(zone) ?? 0) + 1);
    }
    try3('walk', lo + (hi - lo) * (0.1 + 0.2 * r(3)), WALK.h, WALK.w, lo, hi);
    if (room(A, B)) try3('walk', lo + (hi - lo) * (0.65 + 0.25 * r(4)), WALK.h, WALK.w, lo, hi);
  }
  return out;
}

const neonOf = (s: Span): number => {
  const p = seeded01(s.a * 17 + s.b * 31);
  return p < 0.5 ? NEON.neonCyan.hex : p < 0.8 ? NEON.neonAmber.hex : NEON.neonMagenta.hex;
};

export function emitSpan(g: GeoBuilder, s: Span, floorH = 4): void {
  const dx = s.bx - s.ax;
  const dz = s.bz - s.az;
  const len = Math.hypot(dx, dz);
  const o = rectOutline((s.ax + s.bx) / 2, (s.az + s.bz) / 2, len, s.width, Math.atan2(-dz, dx));
  const dark = plain(MATERIAL.facadeDark, 0.5);
  const under = plain(MATERIAL.concrete, 0.85); // 아랫면은 지면 반사광을 받아 형태가 읽히게 콘크리트로
  const hex = neonOf(s);
  const seed = seeded01(s.a * 131 + s.b);
  const fit = fitCells(len, 1.5);
  if (s.kind === 'deck') {
    walls(g, o, s.y0, s.y1, () => dark);
    g.cap(o.pts, s.y1, plain(scaleHex(MATERIAL.facadeDark, 1.2), 0.85));
    g.cap(o.pts, s.y0, under, true);
    band(g, o, s.y0 - 0.02, 0.35, 0.12, glow(hex, 1.4));
    band(g, o, s.y1 + 1.05, 0.12, -0.25, glow(NEON.neonWhite.hex, 1.1)); // 난간 윗선
    return;
  }
  const gate = s.kind === 'gate';
  const glass = style(FACADE.curtain, MATERIAL.facadeDark, {
    cellW: fit.cellW,
    cellH: gate ? floorH : s.y1 - s.y0,
    winW: fit.cellW - 0.15,
    winH: gate ? Math.min(2.6, floorH - 0.8) : 3.6,
    windowY: s.y0,
    seed,
    lit: gate ? 1.2 : 1.8,
  });
  walls(g, o, s.y0, s.y1, (i) => (i % 2 === 0 || gate ? glass : dark));
  g.cap(o.pts, s.y1, plain(scaleHex(MATERIAL.facadeDark, 0.9), 0.8));
  g.cap(o.pts, s.y0, under, true);
  band(g, o, s.y0 - 0.02, gate ? 0.6 : 0.3, 0.12, glow(hex, gate ? 1.6 : 1.3));
  if (gate) band(g, o, s.y1 - 0.6, 0.6, 0.12, glow(hex, 1.6));
}

// 구역마다 메시 하나(드로콜 = 구역 수), 원거리용 facade 재질을 같이 쓴다
// 구역마다 메시를 나누면 드로콜이 구역 수만큼 는다. 큰 칸으로 묶어 몇 개로 줄이고 칸 단위 컬링만 남긴다
export const SKYWORKS_CELL = 1600; // m

// 여러 프레임에 나눠 돈다(slices.ts). 중간에 닫으면 만든 메시를 치운다
export function* skyworksSteps(
  L: Layout,
  parent: THREE.Group,
  material: THREE.Material,
  near?: (x: number, z: number, part: (g: GeoBuilder) => void) => boolean, // 근경 청크 LOD0에 붙일 디테일
  attach?: () => void, // 근경 디테일을 붙이는 순간. 다른 늦은 디테일도 이때 붙이면 청크를 한 번만 다시 만든다
): Steps<{ spans: number; dispose(): void }> {
  const spans = planSkyworks(L);
  yield;
  const podiums = planPodiums(L);
  yield;
  const roofs = planRoofs(L, new Set(spans.flatMap((s) => (s.kind === 'gate' ? [s.a, s.b] : []))));
  const kits = planKits(L, new Set(podiums.flatMap((p) => p.members)));
  const byCell = new Map<string, { x: number; z: number; draw: ((g: GeoBuilder) => void)[] }>();
  const put = (x: number, z: number, draw: (g: GeoBuilder) => void): void => {
    const i = Math.floor(x / SKYWORKS_CELL);
    const k = Math.floor(z / SKYWORKS_CELL);
    const key = `${i},${k}`;
    const e = byCell.get(key) ?? {
      x: (i + 0.5) * SKYWORKS_CELL,
      z: (k + 0.5) * SKYWORKS_CELL,
      draw: [],
    };
    e.draw.push(draw);
    byCell.set(key, e);
  };
  for (const s of spans) {
    const b = L.buildings[s.a];
    put(s.ax, s.az, (g) => emitSpan(g, s, b?.floorH));
  }
  for (const p of podiums) put(p.x, p.z, (g) => emitPodium(g, p));
  for (const r of roofs) {
    const b = L.buildings[r.id];
    if (b) put(b.x, b.z, (g) => emitRoof(g, b, r));
  }
  for (const k of kits) {
    const b = L.buildings[k.id];
    if (b) put(b.x, b.z, (g) => emitKit(g, b, k));
  }
  yield;
  const works = planZoneWorks(L);
  for (const y of works.yards) put(y.x, y.z, (g) => emitYardWorks(g, y));
  for (const k of works.links) put(k.ax, k.az, (g) => emitLink(g, k));
  yield;
  const hills = planTrails(L);
  for (const t of hills.trails) {
    const c = t.points[t.points.length >> 1];
    if (c) put(c.x, c.z, (g) => emitTrail(g, t));
  }
  for (const p of hills.pavilions) put(p.x, p.z, (g) => emitPavilion(g, p));
  for (const p of hills.pylons) put(p.x, p.z, (g) => emitPylon(g, p));
  yield;
  const plazas = planPlazas(L);
  const yards = yield* aptYardSteps(L);
  const pieces: GroundPiece[] = [];
  for (const G of yield* aptGroundSteps(L, yards)) {
    pieces.push(...groundPieces(G));
    yield;
  }
  // 여기부터 근경을 붙이는 일은 한 조각으로 끝낸다
  attach?.();
  if (near) addLateDetail(L, near);
  for (const k of kits) {
    const b = L.buildings[k.id];
    if (b && k.kind === 'green') near?.(b.x, b.z, (g) => emitKitNear(g, b, k));
  }
  for (const y of works.yards) near?.(y.x, y.z, (g) => emitWorksNear(g, y));
  for (const p of works.posts) near?.(p.x, p.z, (g) => emitPost(g, p));
  hills.pylons.forEach((p, i) => {
    near?.(p.x, p.z, (g) => emitPylonNear(g, p));
    const q = hills.pylons[i + 1];
    if (q && q.mountain === p.mountain) near?.(p.x, p.z, (g) => emitWires(g, p, q));
  });
  for (const p of plazas) {
    const b = L.blocks[p.block];
    if (!b) continue;
    put(b.x, b.z, (g) => emitPlazaFar(g, b, p));
    if (!near?.(b.x, b.z, (g) => emitPlazaNear(g, b, p)))
      put(b.x, b.z, (g) => emitPlazaNear(g, b, p));
  }
  for (const y of yards) {
    put(y.x, y.z, (g) => emitYardFar(g, y));
    if (!near?.(y.x, y.z, (g) => emitYardNear(g, y))) put(y.x, y.z, (g) => emitYardNear(g, y));
  }
  for (const p of pieces) {
    put(p.x, p.z, (g) => p.draw(g, 'far'));
    if (!near?.(p.x, p.z, (g) => p.draw(g, 'near'))) put(p.x, p.z, (g) => p.draw(g, 'near'));
  }
  yield;
  const meshes: THREE.Mesh[] = [];
  const dispose = (): void => {
    for (const m of meshes) {
      m.removeFromParent();
      m.geometry.dispose();
    }
  };
  let done = false;
  try {
    for (const [cell, o] of byCell) {
      const g = new GeoBuilder(o.x, o.z);
      for (const draw of o.draw) {
        draw(g);
        yield;
      }
      const geo = g.build();
      if (!geo) continue;
      const mesh = new THREE.Mesh(geo, material);
      mesh.name = `skyworks ${cell}`;
      mesh.position.set(o.x, 0, o.z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.updateMatrix();
      mesh.matrixAutoUpdate = false;
      parent.add(mesh);
      meshes.push(mesh);
    }
    done = true;
  } finally {
    if (!done) dispose();
  }
  return {
    spans:
      spans.length + podiums.length + roofs.length + kits.length + plazas.length + yards.length,
    dispose,
  };
}
