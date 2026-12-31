import { groundAt } from '../format/ground';
import {
  BuildingFlag,
  BuildingKind,
  BuildingMaterial,
  RoadFlag,
  RoadKind,
  RoofShape,
} from '../format/kinds';
import { TILE_SIZE, UNIT } from '../format/projection';
import type { WorldTile } from '../format/tile';
import { landmarksIn, ringsOf } from '../landmarks/seats';
import { PALACE_WINGS, STRAY_PARTS } from '../landmarks/table';
import { inShape, orientedBox, toShape, type Box, type Shape } from './outline';
import type {
  BuildingInput,
  BuildingRole,
  BuildingUse,
  RoadInput,
  TileBuildingsInput,
} from './types';

const byNumber = <T>(pairs: readonly (readonly [number, T])[]): ReadonlyMap<number, T> =>
  new Map(pairs);

const USE = byNumber<BuildingUse>([
  [BuildingKind.house, 'house'],
  [BuildingKind.apartments, 'apartment'],
  [BuildingKind.office, 'office'],
  [BuildingKind.commercial, 'shop'],
  [BuildingKind.retail, 'shop'],
  [BuildingKind.hotel, 'hotel'],
  [BuildingKind.school, 'civic'],
  [BuildingKind.hospital, 'civic'],
  [BuildingKind.government, 'civic'],
  [BuildingKind.religious, 'religious'],
  [BuildingKind.traditional, 'heritage'],
  [BuildingKind.culture, 'civic'],
  [BuildingKind.station, 'station'],
  [BuildingKind.industrial, 'warehouse'],
  [BuildingKind.parking, 'parking'],
  [BuildingKind.sports, 'civic'],
  [BuildingKind.shed, 'shed'],
  [BuildingKind.canopy, 'canopy'],
]);

const MATERIAL = byNumber<string>(Object.entries(BuildingMaterial).map(([k, v]) => [v, k]));

const ROOF = byNumber<NonNullable<BuildingInput['roof']>>([
  [RoofShape.gabled, 'gabled'],
  [RoofShape.hipped, 'hipped'],
  [RoofShape.pyramidal, 'hipped'],
  [RoofShape.flat, 'flat'],
]);

const RANK = byNumber<number>([
  [RoadKind.trunk, 3],
  [RoadKind.primary, 3],
  [RoadKind.secondary, 3],
  [RoadKind.tertiary, 2],
  [RoadKind.busway, 2],
  [RoadKind.unclassified, 1],
  [RoadKind.residential, 1],
  [RoadKind.livingStreet, 1],
  [RoadKind.pedestrian, 1],
  [RoadKind.service, 0],
  [RoadKind.footway, 0],
  [RoadKind.path, 0],
  [RoadKind.steps, 0],
]);

const ROLES: readonly BuildingRole[] = ['old', 'gone', 'deck', 'keep']; // src/world/future의 roles 번호

const hexOf565 = (c: number): string => {
  const v =
    (Math.round((((c >> 11) & 31) * 255) / 31) << 16) |
    (Math.round((((c >> 5) & 63) * 255) / 63) << 8) |
    Math.round(((c & 31) * 255) / 31);
  return `#${v.toString(16).padStart(6, '0')}`;
};

const REACH = 20; // m, 이웃 타일의 길은 이만큼 가까운 것만 넘긴다. 안 그러면 건물마다 여덟 장의 길을 훑는다

// t의 길을 (dx, dz)만큼 옮겨 만드는 타일의 좌표로 바꾼다
export function roadsFromTile(t: WorldTile, dx = 0, dz = 0): RoadInput[] {
  const out: RoadInput[] = [];
  const { roads, roadVertices: v } = t;
  for (let i = 0; i < roads.count; i++) {
    const rank = RANK.get(roads.kind[i] as number);
    const flags = roads.flags[i] as number;
    if (rank === undefined || flags & (RoadFlag.bridge | RoadFlag.tunnel)) continue;
    const pts: number[] = [];
    let close = dx === 0 && dz === 0;
    for (let k = roads.vertices[i] as number; k < (roads.vertices[i + 1] as number); k++) {
      const x = (v.x[k] as number) * UNIT + dx;
      const z = (v.z[k] as number) * UNIT + dz;
      pts.push(x, z);
      close ||= Math.max(-x, x - TILE_SIZE, -z, z - TILE_SIZE) < REACH;
    }
    if (!close || pts.length < 4) continue;
    out.push({ pts, rank, halfWidth: Math.max(0.75, (roads.width[i] as number) / 8) });
  }
  return out;
}

const MASTS = new Set([238866254]); // 남산의 통신용 철탑. 타일에 철탑 종류가 생기면 종류로 읽는다
const PLAIN_USE = new Set<BuildingUse>([
  'shop',
  'house',
  'apartment',
  'office',
  'warehouse',
  'unknown',
]);
const NOT_HANOK = /중명전|독립문|양관|대온실|아파트|봉수대|박물관|미술관/;

// 유적으로 표시됐는데 종류가 비어 상점이나 주택으로 어림된 전각, 행각, 매표소. 높이도 어림값이라 단층으로 본다
function isHanok(b: BuildingInput, name: string | undefined, ring: readonly number[]): boolean {
  if (NOT_HANOK.test(name ?? '')) return false;
  if (PLAIN_USE.has(b.use)) return true;
  const shape = b.use === 'civic' ? toShape([ring]) : null;
  return shape !== null && shape.area < 200;
}

// 랜드마크 형태로 대신 그리는 윤곽 안에 가운데가 든 부분(지붕, 기단)
const covers = (s: Shape, ring: readonly number[]): boolean => {
  const o = toShape([ring]);
  if (!o) return false;
  const c = orientedBox(o.outer);
  return inShape(s, c.x, c.z);
};

// 행각은 윤곽과 그 부분(아랫벽, 윗벽, 지붕)이 같은 자리에 겹쳐 있고, 가운데가 마당이라 부분으로 표시되지 않는다.
// 부분은 빼고 윤곽을 부분의 꼭대기 높이로 짓는다
function layeredHalls(t: WorldTile): { tops: Map<number, number>; parts: Set<number> } {
  const b = t.buildings;
  const halls: [number, Box][] = [];
  const pieces: [number, Box][] = [];
  for (let i = 0; i < b.count; i++) {
    const flags = b.flags[i] as number;
    if (!(flags & BuildingFlag.heritage) || flags & BuildingFlag.hasParts) continue;
    const s = toShape(ringsOf(t, i));
    if (s) (flags & BuildingFlag.part ? pieces : halls).push([i, orientedBox(s.outer)]);
  }
  const tops = new Map<number, number>();
  const parts = new Set<number>();
  for (const [j, p] of pieces) {
    const hall = halls.find(
      ([, h]) =>
        Math.hypot(h.x - p.x, h.z - p.z) < 2.5 &&
        Math.abs(Math.max(h.w, h.d) - Math.max(p.w, p.d)) < 4 &&
        Math.abs(Math.min(h.w, h.d) - Math.min(p.w, p.d)) < 4,
    );
    if (!hall) continue;
    parts.add(j);
    tops.set(hall[0], Math.max(tops.get(hall[0]) ?? 0, (b.height[j] as number) / 10));
  }
  return { tops, parts };
}

export function inputFromTile(
  t: WorldTile,
  plan?: { roles: Uint8Array; maxTop: Float32Array },
  neighbours: readonly WorldTile[] = [],
): TileBuildingsInput {
  const b = t.buildings;
  const seats = landmarksIn(t);
  const layered = layeredHalls(t);
  const out: BuildingInput[] = [];
  for (let i = 0; i < b.count; i++) {
    const flags = b.flags[i] as number;
    if (flags & BuildingFlag.hasParts || STRAY_PARTS.has(b.id[i] as number)) continue;
    if (layered.parts.has(i)) continue;
    const rings = ringsOf(t, i);
    const outer = rings[0];
    if (!outer) continue;
    const top = (b.height[i] as number) / 10;
    if (
      seats.some(
        (l) => l.id === b.id[i] || (top > (l.landmark.podium ?? 0) && covers(l.shape, outer)),
      )
    )
      continue;
    const input: BuildingInput = {
      id: b.id[i] as number,
      rings,
      height: Math.max(2.4, layered.tops.get(i) ?? top),
      minHeight: (b.minHeight[i] as number) / 10,
      levels: b.levels[i],
      use: MASTS.has(b.id[i] as number) ? 'mast' : (USE.get(b.kind[i] as number) ?? 'unknown'),
      roofHeight: (b.roofHeight[i] as number) / 10,
      baseY: (b.base[i] as number) * UNIT,
      role: plan
        ? (ROLES[plan.roles[i] as number] ?? 'old')
        : flags & BuildingFlag.heritage
          ? 'keep'
          : 'old',
    };
    const name = t.strings[b.name[i] as number];
    const material = MATERIAL.get(b.material[i] as number);
    const roof = ROOF.get(b.roofShape[i] as number);
    const colour = b.colour[i] as number;
    if (name) input.name = name;
    if (flags & BuildingFlag.heritage && input.role === 'keep' && isHanok(input, name, outer)) {
      input.use = 'heritage';
      input.height = Math.min(input.height, 7);
      input.levels = 1;
    }
    if (PALACE_WINGS.has(input.id)) {
      input.use = 'heritage';
      input.role = 'keep';
      input.height = 5.5;
      input.levels = 1;
    }
    if (material && material !== 'unknown') input.material = material;
    if (roof) input.roof = roof;
    if (colour) input.colour = hexOf565(colour);
    if (plan) input.maxTop = plan.maxTop[i];
    out.push(input);
  }
  return {
    buildings: out,
    roads: [t, ...neighbours].flatMap((n) =>
      roadsFromTile(n, (n.tx - t.tx) * TILE_SIZE, (n.tz - t.tz) * TILE_SIZE),
    ),
    groundAt: (x, z) => groundAt(t.ground, x, z),
  };
}
