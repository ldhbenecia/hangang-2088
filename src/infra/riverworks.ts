import {
  EMBANK_SLOPE,
  HALF_X,
  RIVER,
  islandAt,
  onBridge,
  parkWidthAt,
  riverFrame,
  riverWidthAt,
  waterSignedDistance,
  type Layout,
} from '../city/layout';
import type { InfraColors } from './colors';
import { add, scale, type MeshData, type RGB, type V3 } from './mesh';
import type { InfraParts } from './parts';

export type RiverworkKind = 'pier' | 'deck' | 'stage' | 'pool';

export interface RiverSite {
  kind: RiverworkKind;
  x: number;
  side: -1 | 1; // 1이면 남쪽 둔치
  edge: V3; // 물가(둔치 경사 끝) 월드 좌표, y는 수면
  along: V3;
  out: V3; // 물 쪽 수평 단위 벡터
}

const STEP = 230; // m, 후보 간격
const ORDER: readonly RiverworkKind[] = ['pier', 'deck', 'stage', 'pier', 'deck', 'pool'];
const BRIDGE_CLEAR = 80; // m, 다리 데크 가장자리에서 떨어질 거리
const LANDMARK_CLEAR = 220; // m, 세빛섬(banpo-floating) 둘레

export function riverSites(L: Layout): RiverSite[] {
  const avoid = L.landmarks.filter((l) => l.id === 'banpo-floating');
  const out: RiverSite[] = [];
  let k = 0;
  for (let x = -HALF_X + 200; x <= HALF_X - 200; x += STEP, k++) {
    const side: -1 | 1 = k % 2 === 0 ? -1 : 1;
    const f = riverFrame(x);
    const inner = riverWidthAt(x) / 2 - parkWidthAt(x) - EMBANK_SLOPE;
    const ex = f.p.x + f.south.x * side * inner;
    const ez = f.p.z + f.south.z * side * inner;
    const o: V3 = [-f.south.x * side, 0, -f.south.z * side];
    const al: V3 = [f.along.x, 0, f.along.z];
    const probe = (d: number, a: number): { x: number; z: number } => ({
      x: ex + o[0] * d + al[0] * a,
      z: ez + o[2] * d + al[2] * a,
    });
    const reach = 70;
    let ok = true;
    for (const d of [0, reach / 2, reach]) {
      for (const a of [-30, 0, 30]) {
        const p = probe(d, a);
        if (onBridge(L.bridges, p, BRIDGE_CLEAR) || islandAt(p.x, p.z)) ok = false;
        if (d > 0 && waterSignedDistance(p.x, p.z) > -2) ok = false;
      }
    }
    if (avoid.some((l) => Math.hypot(l.x - ex, l.z - ez) < LANDMARK_CLEAR)) ok = false;
    if (!ok) continue;
    out.push({
      kind: ORDER[out.length % ORDER.length] ?? 'pier',
      x,
      side,
      edge: [ex, RIVER.waterY, ez],
      along: al,
      out: o,
    });
  }
  return out;
}

class Frame2 {
  constructor(readonly s: RiverSite) {}
  p(a: number, d: number, y: number): V3 {
    const { edge, along, out } = this.s;
    return add(add([edge[0], y, edge[2]], scale(along, a)), scale(out, d));
  }
  // 강 방향(a) × 물 쪽(d) 직육면체, y0..y1
  slab(
    m: MeshData,
    a: number,
    d: number,
    la: number,
    ld: number,
    y0: number,
    y1: number,
    c: RGB,
  ): void {
    m.beam(
      this.p(a - la / 2, d, (y0 + y1) / 2),
      this.p(a + la / 2, d, (y0 + y1) / 2),
      ld,
      y1 - y0,
      c,
      this.s.out,
    );
  }
  post(m: MeshData, a: number, d: number, y0: number, y1: number, w: number, c: RGB): void {
    m.beam(this.p(a, d, y0), this.p(a, d, y1), w, w, c, this.s.along);
  }
  line(
    m: MeshData,
    a0: number,
    d0: number,
    a1: number,
    d1: number,
    y: number,
    w: number,
    h: number,
    c: RGB,
  ): void {
    m.beam(this.p(a0, d0, y), this.p(a1, d1, y), h, w, c, [0, 1, 0]); // side가 위라 beam의 w가 높이다
  }
  ring(
    m: MeshData,
    a: number,
    d: number,
    r: number,
    y: number,
    n: number,
    w: number,
    h: number,
    c: RGB,
  ): void {
    for (let i = 0; i < n; i++) {
      const t0 = (i / n) * Math.PI * 2;
      const t1 = ((i + 1) / n) * Math.PI * 2;
      this.line(
        m,
        a + Math.cos(t0) * r,
        d + Math.sin(t0) * r,
        a + Math.cos(t1) * r,
        d + Math.sin(t1) * r,
        y,
        w,
        h,
        c,
      );
    }
  }
  disc(m: MeshData, a: number, d: number, r: number, y: number, n: number, c: RGB): void {
    const center = m.vertex(this.p(a, d, y), [0, 1, 0], c);
    const first = m.vertexCount;
    for (let i = 0; i < n; i++) {
      const t = (i / n) * Math.PI * 2;
      m.vertex(this.p(a + Math.cos(t) * r, d + Math.sin(t) * r, y), [0, 1, 0], c);
    }
    const c0 = this.p(a, d, y);
    const v1 = this.p(a + r, d, y);
    const t1 = (Math.PI * 2) / n;
    const v2 = this.p(a + Math.cos(t1) * r, d + Math.sin(t1) * r, y);
    const flip = (v1[2] - c0[2]) * (v2[0] - c0[0]) - (v1[0] - c0[0]) * (v2[2] - c0[2]) < 0; // 법선 y < 0
    for (let i = 0; i < n; i++) {
      const b = first + i;
      const e = first + ((i + 1) % n);
      if (flip) m.tri(center, e, b);
      else m.tri(center, b, e);
    }
  }
}

const WATER = RIVER.waterY;
const PARK = RIVER.parkY;

function walkway(
  F: Frame2,
  P: InfraParts,
  c: InfraColors,
  a: number,
  d0: number,
  d1: number,
  w: number,
): void {
  F.slab(P.concrete, a, (d0 + d1) / 2, w, d1 - d0, WATER - 0.4, WATER + 0.5, c.deckWood);
  for (const sa of [-1, 1]) {
    F.line(P.steel, a + (sa * w) / 2, d0, a + (sa * w) / 2, d1, WATER + 1.5, 0.06, 0.06, c.steel);
    F.line(
      P.glow,
      a + (sa * w) / 2,
      d0,
      a + (sa * w) / 2,
      d1,
      WATER + 0.55,
      0.05,
      0.05,
      c.riverRail,
    );
  }
}

function pier(F: Frame2, P: InfraParts, c: InfraColors): void {
  const top = WATER + 0.6;
  F.slab(P.concrete, 0, 9, 26, 6, WATER - 0.6, top, c.pontoon);
  P.steel.beam(F.p(0, -3, PARK + 0.2), F.p(0, 6, top + 0.05), 2.2, 0.25, c.steel, F.s.along);
  for (const sd of [6.1, 11.9]) F.line(P.steel, -13, sd, 13, sd, top + 1.05, 0.06, 0.06, c.steel);
  F.line(P.glow, -13, 11.95, 13, 11.95, top + 0.1, 0.08, 0.08, c.riverRail);
  for (const a of [-5, 5])
    for (const d of [7.2, 10.8]) F.post(P.steel, a, d, top, top + 2.9, 0.12, c.steel);
  F.slab(P.steel, 0, 9, 12, 4.2, top + 2.9, top + 3.1, c.canopyDark);
  F.line(P.glow, -6, 11.1, 6, 11.1, top + 3.0, 0.1, 0.12, c.pierLine);
  F.post(P.steel, 8.5, 7, top, top + 3.4, 0.1, c.steel);
  F.slab(P.glow, 8.5, 7, 1.1, 0.15, top + 3.4, top + 4.2, c.pierSign);
  const hull = (a: number): void => {
    F.slab(P.steel, a, 14.6, 10, 2.8, WATER - 0.5, WATER + 0.9, c.hull);
    F.slab(P.steel, a - 0.8, 14.6, 4.6, 2.2, WATER + 0.9, WATER + 2.1, c.cabin);
    F.line(P.glow, a - 3.1, 14.6, a + 1.5, 14.6, WATER + 1.6, 2.25, 0.25, c.cabinGlass);
    F.line(P.glow, a - 5, 16.05, a + 5, 16.05, WATER + 0.7, 0.06, 0.08, c.hullLine);
  };
  hull(-6);
}

function deck(F: Frame2, P: InfraParts, c: InfraColors): void {
  const y = PARK + 0.6;
  F.slab(P.concrete, 0, 3.5, 22, 19, y - 0.5, y, c.deckWood);
  for (const a of [-9, 9])
    for (const d of [4, 12]) F.post(P.concrete, a, d, WATER - 2, y - 0.5, 0.7, c.concrete);
  const rail = (a0: number, d0: number, a1: number, d1: number): void => {
    F.line(P.steel, a0, d0, a1, d1, y + 1.1, 0.08, 0.08, c.steel);
    F.line(P.glow, a0, d0, a1, d1, y + 1.16, 0.06, 0.04, c.riverRail);
  };
  rail(-11, 13, 11, 13);
  rail(-11, -6, -11, 13);
  rail(11, -6, 11, 13);
  for (const a of [-6, 0, 6]) F.slab(P.concrete, a, 8, 2.2, 0.5, y, y + 0.45, c.concrete);
  for (const a of [-10.5, 10.5]) {
    F.post(P.steel, a, 12.5, y, y + 4, 0.12, c.steel);
    F.slab(P.glow, a, 12.5, 0.5, 0.5, y + 4, y + 4.25, c.pierLine);
  }
}

function stage(F: Frame2, P: InfraParts, c: InfraColors): void {
  const y = WATER + 0.7;
  const d = 40;
  walkway(F, P, c, 0, -1, d - 15, 3);
  F.disc(P.concrete, 0, d, 16, y, 16, c.pontoon);
  F.ring(P.concrete, 0, d, 16, y - 0.6, 16, 0.6, 1.2, c.pontoon);
  F.ring(P.glow, 0, d, 16.2, y - 0.05, 24, 0.12, 0.1, c.stageRing);
  F.slab(P.concrete, 0, d + 6, 14, 7, y, y + 1.1, c.stageFloor);
  for (let i = 0; i <= 6; i++) {
    const t = Math.PI * (i / 6);
    const a = Math.cos(t) * 8;
    const dd = d + 6 + Math.sin(t) * 3.5;
    P.steel.beam(
      F.p(a, dd, y + 1.1),
      F.p(a * 0.8, dd + 1.5, y + 8 - Math.abs(a) * 0.5),
      0.25,
      0.25,
      c.steel,
    );
  }
  F.line(P.glow, -7, d + 3, 7, d + 3, y + 1.15, 0.1, 0.08, c.stageLine);
  F.ring(P.glow, 0, d + 8, 6, y + 7.6, 12, 0.12, 0.12, c.stageLine);
}

function pool(F: Frame2, P: InfraParts, c: InfraColors): void {
  const y = WATER + 0.8;
  const d = 34;
  walkway(F, P, c, -8, -1, d - 10, 3);
  F.slab(P.concrete, 0, d, 40, 20, WATER - 0.6, y, c.pontoon);
  F.slab(P.glow, 0, d + 1, 30, 11, y - 0.05, y + 0.02, c.poolWater);
  for (let i = 1; i < 5; i++) {
    const dd = d + 1 - 5.5 + i * 2.2;
    F.line(P.glow, -15, dd, 15, dd, y + 0.04, 0.08, 0.02, c.poolLane);
  }
  for (const sd of [-10.05, 10.05])
    F.line(P.glow, -20, d + sd, 20, d + sd, y + 0.05, 0.1, 0.1, c.riverRail);
  for (const a of [-16, 16]) F.slab(P.steel, a, d - 7.5, 5, 2.6, y, y + 2.6, c.cabin);
}

export function buildRiverworks(L: Layout, parts: InfraParts, c: InfraColors): RiverSite[] {
  const sites = riverSites(L);
  for (const s of sites) {
    const F = new Frame2(s);
    if (s.kind === 'pier') pier(F, parts, c);
    else if (s.kind === 'deck') deck(F, parts, c);
    else if (s.kind === 'stage') stage(F, parts, c);
    else pool(F, parts, c);
  }
  return sites;
}
