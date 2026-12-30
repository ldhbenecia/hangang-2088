import { readFileSync } from 'node:fs';
import type { FlatRing, WorldDong, WorldPlace, WorldPlaces } from '../../src/world/format/places';
import { project } from '../../src/world/format/projection';
import { ringArea } from './clip';
import type { Point2 } from './clip';
import type { Tags } from './osm';
import { assembleRings, contains, simplifyLine } from './polygon';
import { cleanName } from './tags';

interface LatLon {
  lat: number;
  lon: number;
}
interface GeomElement {
  type: string;
  id: number;
  tags?: Tags;
  geometry?: LatLon[];
  members?: {
    type: string;
    role: string;
    geometry?: (LatLon | null)[];
    lat?: number;
    lon?: number;
  }[];
}

const DISTRICT_TOLERANCE = 25; // m
const DONG_TOLERANCE = 15;
const RIVER_TOLERANCE = 15;
const SMALLEST_ISLAND = 5000; // m²

const read = (file: string) =>
  (JSON.parse(readFileSync(file, 'utf8')) as { elements: GeomElement[] }).elements;

function ringsOf(element: GeomElement, inner: boolean): Point2[][] {
  const ids = new Map<string, number>();
  const points: Point2[] = [];
  const idOf = ({ lat, lon }: LatLon): number => {
    const key = `${lat},${lon}`;
    let id = ids.get(key);
    if (id === undefined) {
      ids.set(key, (id = points.length));
      const { x, z } = project(lat, lon);
      points.push([x, z]);
    }
    return id;
  };
  const lines = element.geometry
    ? inner
      ? []
      : [element.geometry]
    : (element.members ?? [])
        .filter((m) => m.type === 'way' && (m.role === 'inner') === inner)
        .map((m) => (m.geometry ?? []).filter((p): p is LatLon => p !== null));
  return assembleRings(lines.map((line) => line.map(idOf))).rings.map((ring) =>
    ring.map((id) => points[id] ?? [0, 0]),
  );
}

// 고리는 첫 점과 거기서 가장 먼 점에서 둘로 나눠 줄인다.
function simplify(ring: Point2[], tolerance: number): Point2[] {
  const [a = [0, 0]] = ring;
  const distance = (p: Point2) => Math.hypot(p[0] - a[0], p[1] - a[1]);
  const far = ring.reduce((best, p, i) => (distance(p) > distance(ring[best] ?? a) ? i : best), 0);
  return [
    ...simplifyLine(ring.slice(0, far + 1), tolerance).slice(0, -1),
    ...simplifyLine([...ring.slice(far), a], tolerance).slice(0, -1),
  ];
}

const flat = (ring: Point2[]): FlatRing => ring.flatMap(([x, z]) => [Math.round(x), Math.round(z)]);

// 이름표 자리: 경계에서 가장 먼 안쪽 점에 가깝게, 격자에서 고른다.
function labelPoint(ring: Point2[]): Point2 {
  const xs = ring.map((p) => p[0]);
  const zs = ring.map((p) => p[1]);
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  let best: Point2 = ring[0] ?? [0, 0];
  let bestScore = -1;
  for (let i = 1; i < 16; i++) {
    for (let j = 1; j < 16; j++) {
      const x = x0 + ((x1 - x0) * i) / 16;
      const z = z0 + ((z1 - z0) * j) / 16;
      if (!contains(ring, x, z)) continue;
      const score = Math.min(...ring.map((p) => Math.hypot(p[0] - x, p[1] - z)));
      if (score > bestScore) [best, bestScore] = [[x, z], score];
    }
  }
  return best;
}

export function bakePlaces(districtsFile: string, riverFile: string): WorldPlaces {
  const toPlace = (element: GeomElement, tolerance: number) => {
    const rings = ringsOf(element, false).sort(
      (a, b) => Math.abs(ringArea(b)) - Math.abs(ringArea(a)),
    );
    const [main] = rings;
    if (!main) return undefined;
    const [x, z] = labelPoint(simplify(main, tolerance));
    const tags = element.tags ?? {};
    const place: WorldPlace = {
      name: cleanName(tags.name, tags['name:ko']),
      nameEn: cleanName(tags['name:en']),
      x: Math.round(x),
      z: Math.round(z),
      border: rings.map((ring) => flat(simplify(ring, tolerance))),
    };
    return { place, main };
  };
  const byName = (a: WorldPlace, b: WorldPlace) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : a.x - b.x;
  const elements = read(districtsFile);
  const level = (n: string, tolerance: number) =>
    elements
      .filter((e) => e.tags?.admin_level === n)
      .map((e) => toPlace(e, tolerance))
      .filter((p) => p !== undefined);
  const districts = level('6', DISTRICT_TOLERANCE);
  const dongs = level('8', DONG_TOLERANCE).flatMap(({ place }): WorldDong[] => {
    const host = districts.find(({ main }) => contains(main, place.x, place.z));
    return host ? [{ ...place, district: host.place.name }] : [];
  });
  const river = read(riverFile).flatMap((element) => {
    const holes = ringsOf(element, true).filter(
      (ring) => Math.abs(ringArea(ring)) > SMALLEST_ISLAND,
    );
    return ringsOf(element, false).map((outer) => [
      flat(simplify(outer, RIVER_TOLERANCE)),
      ...holes
        .filter(([p]) => p && contains(outer, p[0], p[1]))
        .map((hole) => flat(simplify(hole, RIVER_TOLERANCE))),
    ]);
  });
  return {
    districts: districts.map((d) => d.place).sort(byName),
    dongs: dongs.sort(byName),
    river,
  };
}
