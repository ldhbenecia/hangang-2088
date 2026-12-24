// Layout v3 bridge kinds (SEOUL.md 3.3), tunnel portals, sparse highway rings and the geometry
// guards against NaN in shaders (unit normals, no zero-scale instances).
import { describe, expect, it } from 'vitest';
import { CITY, LAYOUT, RIVER, islandAt, terrainHeight, type Bridge } from '../src/city/layout';
import { archSpans } from '../src/infra/bridgeArches';
import {
  bridgeFrame,
  bridgePoint,
  bridgeShape,
  buildBridge,
  fountainNozzles,
  islandRange,
  lowerDeckAt,
  pierStations,
  railTracks,
  spanList,
  type BridgeFrame,
  stationPlan,
} from '../src/infra/bridges';
import { trussPlanes } from '../src/infra/bridgeTrusses';
import { buildInfra } from '../src/infra/build';
import { infraColors } from '../src/infra/colors';
import { deckRings, hwPath, sparseRings, visiblePoints } from '../src/infra/highwayPath';
import { GUIDE_TOP, STATION_LEN } from '../src/infra/maglev';
import type { MeshData } from '../src/infra/mesh';
import { createParts, type InfraParts } from '../src/infra/parts';
import { DECK_THICKNESS } from '../src/infra/profile';

const C = infraColors();
const paths = LAYOUT.highways.map((hw) => hwPath(hw));
const bridge = (id: string): Bridge => LAYOUT.bridges.find((b) => b.id === id)!;

function build(b: Bridge): InfraParts {
  const parts = createParts();
  buildBridge(b, parts, C, LAYOUT.roads, paths);
  return parts;
}

/** Vertices of `m` as (s along the bridge, y). */
function sly(m: MeshData, f: BridgeFrame): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (let i = 0; i < m.positions.length; i += 3) {
    const x = m.positions[i]! - f.mid[0];
    const z = m.positions[i + 2]! - f.mid[2];
    out.push([x * f.u[0] + z * f.u[2], x * f.v[0] + z * f.v[2], m.positions[i + 1]!]);
  }
  return out;
}

function sy(m: MeshData, f: BridgeFrame): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < m.positions.length; i += 3) {
    const x = m.positions[i]! - f.mid[0];
    const z = m.positions[i + 2]! - f.mid[2];
    out.push([x * f.u[0] + z * f.u[2], m.positions[i + 1]!]);
  }
  return out;
}

describe('infra kinds: layout v3 bridges', () => {
  it('every layout bridge builds with its own kind', () => {
    for (const b of LAYOUT.bridges) expect(bridgeShape(b), b.id).toBe(b.kind);
  });

  it('한강대교 and 한강철교 stop on 노들섬: piers on its edges, no structure over it', () => {
    for (const id of ['br-hangang', 'br-hangang-rail']) {
      const b = bridge(id);
      const f = bridgeFrame(b);
      const isl = islandRange(b, f);
      expect(isl, id).toBeDefined();
      const stations = pierStations(b, f);
      expect(stations).toHaveLength(b.spans - 1);
      expect(stations).toContain(isl!.s0);
      expect(stations).toContain(isl!.s1);
      // The island lies under some part of the deck width at both piers and in between.
      for (const s of [isl!.s0, isl!.s1, (isl!.s0 + isl!.s1) / 2]) {
        const ids = [-b.width / 2, 0, b.width / 2].map((l) => {
          const p = bridgePoint(f, s, l, 0);
          return islandAt(p[0], p[2])?.id;
        });
        expect(ids, `${id} at ${s}`).toContain('nodeul');
      }
      // Only 한강철교's maglev station stands there: roof, its columns on the platforms, lift
      // cores outside the deck. Anything else over the island (a truss) fails.
      const st = stationPlan(b, f)?.plan;
      const stationPart = (s: number, l: number, y: number): boolean => {
        if (st === undefined || Math.abs(s - st.s) > STATION_LEN / 2 + 3 + 1e-6) return false;
        if (st.canopy && y >= b.deckY + st.canopy.y - 0.5) return true;
        if (st.platforms.some((p) => Math.abs(l - p.l) <= 0.2)) return true;
        return st.cores.some((c) => Math.abs(l - c) <= 1.8) || Math.abs(l) > b.width / 2;
      };
      const over = sly(build(b).steel, f).filter(
        ([s, l, y]) =>
          s > isl!.s0 + 1 && s < isl!.s1 - 1 && y > b.deckY + 2 && !stationPart(s, l, y),
      );
      expect(over, id).toHaveLength(0);
    }
  });

  it('marsh and park islands pass under the structure', () => {
    for (const id of ['br-seogang', 'br-yanghwa']) {
      const b = bridge(id);
      expect(islandRange(b, bridgeFrame(b)), id).toBeUndefined();
    }
  });

  it('서강대교 has one landmark arch over the middle span; 양화대교 arches every span', () => {
    const seogang = bridge('br-seogang');
    const f = bridgeFrame(seogang);
    const spans = spanList(seogang, f);
    const arched = archSpans(spans, seogang.structureH);
    expect(arched).toHaveLength(1);
    expect(arched[0]).toBe(spans[1]);
    const steel = sy(build(seogang).steel, f);
    const top = Math.max(...steel.map(([, y]) => y));
    expect(top).toBeGreaterThan(seogang.deckY + seogang.structureH);
    expect(top).toBeLessThan(seogang.deckY + seogang.structureH + 2);
    for (const [s, y] of steel) {
      if (y > seogang.deckY + 3) {
        expect(s).toBeGreaterThan(arched[0]!.s0 - 1);
        expect(s).toBeLessThan(arched[0]!.s1 + 1);
      }
    }
    const yanghwa = bridge('br-yanghwa');
    const ys = spanList(yanghwa, bridgeFrame(yanghwa));
    expect(archSpans(ys, yanghwa.structureH)).toHaveLength(ys.length);
  });

  it('성산대교 deck arches stay between the water and the deck underside', () => {
    const b = bridge('br-seongsan');
    const f = bridgeFrame(b);
    const steel = sy(build(b).steel, f);
    expect(steel.length).toBeGreaterThan(0);
    for (const [, y] of steel) {
      expect(y).toBeGreaterThan(RIVER.waterY);
      expect(y).toBeLessThan(b.deckY - DECK_THICKNESS);
    }
  });

  it('올림픽대교 stands a pylon with a ring on every river pier', () => {
    const b = bridge('br-olympic');
    const f = bridgeFrame(b);
    const parts = build(b);
    const piers = parts.columns.filter((c) => c.y0 === -8);
    expect(piers).toHaveLength(b.spans - 1);
    const ringY = b.deckY + b.structureH + 1;
    const ring = sy(parts.glow, f).filter(([, y]) => Math.abs(y - ringY) < 0.5);
    for (const c of piers) {
      const s = (c.x - f.mid[0]) * f.u[0] + (c.z - f.mid[2]) * f.u[2];
      expect(ring.some(([q]) => Math.abs(q - s) < 5)).toBe(true);
    }
    // The mast rises above the ring.
    const top = Math.max(...sy(parts.concrete, f).map(([, y]) => y));
    expect(top).toBeGreaterThan(b.deckY + b.structureH);
  });

  it('한강철교 has a truss plane between every pair of tracks', () => {
    const b = bridge('br-hangang-rail');
    expect(trussPlanes(b)).toHaveLength(b.lanes + 1);
    expect(trussPlanes(bridge('br-seongsu'))).toHaveLength(2);
  });

  it('잠수교 rises mid-span and keeps headroom under 반포대교', () => {
    const b = bridge('br-banpo');
    const f = bridgeFrame(b);
    const low = b.lowerDeckY!;
    expect(lowerDeckAt(b, f, low, f.spanHalf)).toBe(low);
    const mid = lowerDeckAt(b, f, low, 0);
    expect(mid).toBeGreaterThan(low + 3);
    expect(b.deckY - DECK_THICKNESS - (mid + 1.2)).toBeGreaterThanOrEqual(5 - 1e-9);
    // 청담대교's subway deck is high above the water: flat.
    const cd = bridge('br-cheongdam');
    expect(lowerDeckAt(cd, bridgeFrame(cd), cd.lowerDeckY!, 0)).toBe(cd.lowerDeckY);
  });
});

describe('infra: geometry neon matches (InfraApi)', () => {
  it('rail tracks: 한강철교 4, 동호대교 2 in the middle, 청담대교 2 on the lower deck', () => {
    const count = Object.fromEntries(LAYOUT.bridges.map((b) => [b.id, railTracks(b).length]));
    expect(count['br-hangang-rail']).toBe(4);
    expect(count['br-dongho']).toBe(2);
    expect(count['br-cheongdam']).toBe(2);
    for (const b of LAYOUT.bridges) if (!b.rail) expect(count[b.id], b.id).toBe(0);
    const cd = bridge('br-cheongdam');
    for (const t of railTracks(cd)) {
      for (const p of t) expect(p[1]).toBeCloseTo(cd.lowerDeckY! + GUIDE_TOP, 9);
    }
    // 동호대교's tracks sit inside its center bed, on the deck and its ramps.
    const dh = bridge('br-dongho');
    const f = bridgeFrame(dh);
    for (const t of railTracks(dh)) {
      const l = (t[0]![0] - f.mid[0]) * f.v[0] + (t[0]![2] - f.mid[2]) * f.v[2];
      expect(Math.abs(l)).toBeLessThan(4);
      expect(Math.max(...t.map((p) => p[1]))).toBeCloseTo(dh.deckY + GUIDE_TOP, 9);
      expect(Math.min(...t.map((p) => p[1]))).toBeLessThan(1 + GUIDE_TOP);
    }
  });

  it('fountain nozzles run along both upper deck edges of 반포대교, facing out', () => {
    const b = bridge('br-banpo');
    const f = bridgeFrame(b);
    const lines = fountainNozzles(b);
    expect(lines).toHaveLength(2);
    for (const q of lines) {
      expect(q.a[1]).toBeCloseTo(b.deckY - 0.3, 9);
      const l = (q.a[0] - f.mid[0]) * f.v[0] + (q.a[2] - f.mid[2]) * f.v[2];
      expect(Math.abs(l)).toBeCloseTo(b.width / 2 + 0.05, 6);
      expect(Math.sign(q.outward[0] * f.v[0] + q.outward[2] * f.v[2])).toBe(Math.sign(l));
    }
    for (const o of LAYOUT.bridges)
      if (o.motif !== 'fountain') expect(fountainNozzles(o)).toEqual([]);
  });
});

describe('infra: tunnel portals and sparse rings', () => {
  const parts = buildInfra(LAYOUT, C);

  it('내부순환로는 산비탈에 묻힌 터널 입구로 끝나고 등이 켜진다', () => {
    const lamps = parts.points.filter((p) => p.color === C.tunnelLamp);
    for (const id of ['hw-naebu-w', 'hw-naebu-e']) {
      const path = paths.find((p) => p.hw.id === id)!;
      const [d0, d1] = path.drawn;
      const w = id === 'hw-naebu-w';
      const mouth = path.pts[w ? d1 : d0]!;
      const end = path.pts[w ? path.pts.length - 1 : 0]!;
      const run = Math.hypot(end[0] - mouth[0], end[2] - mouth[2]);
      const dir = [(end[0] - mouth[0]) / run, (end[2] - mouth[2]) / run] as const;
      const near = lamps.filter((p) => Math.hypot(p.p[0] - mouth[0], p.p[2] - mouth[2]) < 14);
      expect(near.length, id).toBeGreaterThan(3);
      expect(run, id).toBeGreaterThan(30);
      // 입구 블록의 뒤쪽 모서리까지 땅 밑이라 평지에 선 상자로 보이지 않는다
      for (const l of [-15, 0, 15]) {
        const x = mouth[0] + dir[0] * 30 - dir[1] * l;
        const z = mouth[2] + dir[1] * 30 + dir[0] * l;
        expect(terrainHeight(x, z), `${id} ${l}`).toBeGreaterThan(mouth[1] + 9);
      }
      expect(terrainHeight(mouth[0], mouth[2]), id).toBeLessThan(mouth[1]);
    }
  });

  it('sparse rings keep the ends and every flag change, and drop most rings on 강변북로', () => {
    const path = paths.find((p) => p.hw.id === 'hw-river-north')!;
    const rings = deckRings(path, paths);
    const sparse = sparseRings(rings);
    expect(sparse[0]).toBe(rings[0]);
    expect(sparse[sparse.length - 1]).toBe(rings[rings.length - 1]);
    expect(sparse.length).toBeLessThan(rings.length * 0.6);
    // Dashes ride the true curve 0.02 m up: the sparse chords must not sag above it by that much.
    for (let j = 0; j < sparse.length - 1; j++) {
      const a = sparse[j]!.p;
      const b = sparse[j + 1]!.p;
      const i0 = rings.indexOf(sparse[j]!);
      const i1 = rings.indexOf(sparse[j + 1]!);
      for (let i = i0 + 1; i < i1; i++) {
        const p = rings[i]!.p;
        const u =
          Math.hypot(p[0] - a[0], p[2] - a[2]) / (Math.hypot(b[0] - a[0], b[2] - a[2]) || 1);
        expect(Math.abs(a[1] + (b[1] - a[1]) * u - p[1])).toBeLessThan(0.015);
      }
    }
    const kept = new Set(sparse);
    for (let i = 1; i < rings.length; i++) {
      const a = rings[i - 1]!;
      const b = rings[i]!;
      if (a.barrierL !== b.barrierL || a.barrierR !== b.barrierR || a.hidden !== b.hidden) {
        expect(kept.has(a) && kept.has(b)).toBe(true);
      }
    }
  });
});

describe('infra: traffic curves stop where the decks stop', () => {
  const inMap = (p: readonly number[], pad: number): boolean =>
    Math.abs(p[0]!) <= CITY.halfX + pad && Math.abs(p[2]!) <= CITY.halfZ + pad;

  it('each highway has one drawn stretch; its curve covers it and nothing beyond', () => {
    for (const path of paths) {
      const vis = visiblePoints(path);
      const inside = path.pts.filter(
        (p) =>
          inMap(p, 10) && (path.hw.kind !== 'elevated' || terrainHeight(p[0], p[2]) <= p[1] - 1),
      );
      expect(path.hw.closed, path.hw.id).toBe(false);
      // One run: every sample inside the map is on the curve (no second stretch dropped).
      const onCurve = vis.filter((p) => path.pts.includes(p));
      expect(onCurve.length, path.hw.id).toBe(inside.length);
      // Only a tunnel portal extension may poke past the pad, by PORTAL_TRAFFIC.
      for (const p of vis) expect(inMap(p, 10 + 6 + 1e-6), path.hw.id).toBe(true);
    }
  });

  it('a closed highway lies wholly inside the map (its drawn range is every sample)', () => {
    // drawn = longest in-map run equals the old per-ring test only with one run per open road
    // (above) and no closed road leaving the map.
    for (const path of paths.filter((p) => p.hw.closed)) {
      for (const p of path.pts) expect(inMap(p, 10), path.hw.id).toBe(true);
    }
  });

  it('every placed bridge column lies inside the landA–landB box pushPiers prefilters with', () => {
    const parts = buildInfra(LAYOUT, C);
    for (const b of LAYOUT.bridges) {
      const pad = b.width;
      const minX = Math.min(b.landA.x, b.landB.x) - pad;
      const maxX = Math.max(b.landA.x, b.landB.x) + pad;
      const minZ = Math.min(b.landA.z, b.landB.z) - pad;
      const maxZ = Math.max(b.landA.z, b.landB.z) + pad;
      for (const c of parts.columns.filter((q) => q.owner === b.id)) {
        expect(c.x >= minX && c.x <= maxX && c.z >= minZ && c.z <= maxZ, b.id).toBe(true);
      }
    }
  });

  it('내부순환로 traffic ends inside its tunnel portal block', () => {
    for (const id of ['hw-naebu-w', 'hw-naebu-e']) {
      const path = paths.find((p) => p.hw.id === id)!;
      const vis = visiblePoints(path);
      const w = id === 'hw-naebu-w';
      const last = vis[w ? vis.length - 1 : 0]!;
      const mouth = path.pts[path.drawn[w ? 1 : 0]]!;
      expect(Math.hypot(last[0] - mouth[0], last[2] - mouth[2]), id).toBeCloseTo(6, 6);
    }
  });
});

describe('infra: no NaN sources for the shaders', () => {
  const parts = buildInfra(LAYOUT, C);
  const meshes = (p: InfraParts): MeshData[] => [
    p.concrete,
    p.steel,
    p.markings,
    p.glow,
    p.wash,
    ...p.bridgeDetail.flatMap((d) => [d.steel, d.glow, d.markings]),
  ];

  it('every vertex normal is unit length (normalize(0) is NaN on the GPU)', () => {
    for (const m of meshes(parts)) {
      for (let i = 0; i < m.normals.length; i += 3) {
        const l = Math.hypot(m.normals[i]!, m.normals[i + 1]!, m.normals[i + 2]!);
        expect(Math.abs(l - 1)).toBeLessThan(1e-6);
      }
    }
  });

  it('no instance has a zero scale (its normal matrix would divide by zero)', () => {
    for (const c of parts.columns) {
      expect(c.y1 - c.y0, c.owner).toBeGreaterThan(0.1);
      expect(Math.min(c.w, c.d), c.owner).toBeGreaterThan(0.1);
    }
    for (const b of parts.beams) for (const v of b.size) expect(v).toBeGreaterThan(0.01);
    for (const p of parts.points) for (const v of p.size) expect(v).toBeGreaterThan(0.01);
  });
});
