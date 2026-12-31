import type { SubwayLine, SubwayStation, WorldSubway } from '../../src/world/format/subway';
import type { Point2 } from './clip';
import type { OsmData, Tags } from './osm';
import { simplifyLine } from './polygon';
import { cleanName } from './tags';

const TRACK_TOLERANCE = 4; // m
const PLATFORMS = 250; // m
const SAME_STATION = 450; // m. 신촌처럼 이름만 같은 역을 나눈다
const DETOUR = 2.5; // 선로가 직선거리의 이 배수보다 길면 자료가 끊긴 것으로 본다
const SKIPPED = 4; // 이미 이만한 역 안에서 이어진 두 역은 역을 건너뛴 편성이다
const LINES: [RegExp, string][] = [
  [/([가-힣]+) 도시철도 (\d)호선/, '$1 $2호선'], // 다른 도시의 같은 번호
  [/(\d)호선/, '$1호선'],
  [/골드라인/, '김포골드라인'],
  [/공항철도/, '공항철도'],
  [/광역급행철도 ([A-Z])선/, 'GTX-$1'],
  [/(?:수도권 전철 )?([가-힣·]+(?:선|라인))/, '$1'],
];

export const isSubway = (tags: Tags): boolean =>
  tags.type === 'route' &&
  (['subway', 'light_rail', 'monorail'].includes(tags.route ?? '') ||
    (tags.route === 'train' && lineName(tags) !== undefined && tags.colour !== undefined));

export function lineName(tags: Tags): string | undefined {
  const [title = ''] = (tags.name ?? '').split(':');
  for (const [pattern, name] of LINES) {
    const found = pattern.exec(title);
    if (found) return name.replace('$1', found[1] ?? '').replace('$2', found[2] ?? '');
  }
  return undefined;
}

export const stationName = (tags: Tags): string => {
  const name = cleanName(tags.name, tags['name:ko'])
    .replace(/\s*\(.*\)$/, '')
    .trim();
  return name === '서울역' || name === '서울' ? '서울역' : name.replace(/역$/, '');
};

interface Trip {
  loop: boolean;
  stops: number[]; // 노드 번호
  ways: number[];
}

// 한 노선의 편성에서 역 사이의 구간을 한 번씩만 남긴다. 긴 편성부터 본다
export function pickSections<T extends { stops: string[]; loop: boolean }>(
  trips: readonly T[],
): { trip: T; from: number; to: number; loop: boolean }[] {
  const links = new Map<string, Set<string>>();
  const link = (a: string, b: string) => {
    for (const [p, q] of [[a, b], [b, a]] as const) links.set(p, (links.get(p) ?? new Set()).add(q)); // prettier-ignore
  };
  const reached = (a: string, b: string): boolean => {
    let ring = new Set([a]);
    const seen = new Set([a]);
    for (let hop = 0; hop < SKIPPED; hop++) {
      const next = new Set<string>();
      for (const p of ring) {
        for (const q of links.get(p) ?? []) {
          if (q === b) return true;
          if (!seen.has(q)) next.add(q);
          seen.add(q);
        }
      }
      ring = next;
    }
    return false;
  };
  const out: { trip: T; from: number; to: number; loop: boolean }[] = [];
  for (const trip of [...trips].sort((a, b) => b.stops.length - a.stops.length)) {
    const fresh = trip.stops.slice(1).map((b, i) => !reached(trip.stops[i] ?? '', b));
    if (trip.loop && fresh.every(Boolean)) {
      out.push({ trip, from: 0, to: trip.stops.length - 1, loop: true });
    } else {
      for (let from = 0; from < fresh.length; from++) {
        if (!fresh[from]) continue;
        let to = from + 1;
        while (fresh[to]) to++;
        out.push({ trip, from, to, loop: false });
        from = to;
      }
    }
    trip.stops.slice(1).forEach((b, i) => link(trip.stops[i] ?? '', b));
  }
  return out;
}

// 편성의 선로 위에서 두 역을 잇는 가장 짧은 길
export function trackBetween(
  a: number,
  b: number,
  edges: ReadonlyMap<number, readonly number[]>,
  at: (node: number) => Point2,
): number[] {
  const far = (p: number, q: number) => Math.hypot(at(p)[0] - at(q)[0], at(p)[1] - at(q)[1]);
  const limit = Math.max(far(a, b) * DETOUR, 600);
  const cost = new Map([[a, 0]]);
  const from = new Map<number, number>();
  const open = new Set([a]);
  while (open.size) {
    let here = a;
    let best = Infinity;
    for (const node of open) {
      const c = (cost.get(node) ?? 0) + far(node, b);
      if (c < best) [here, best] = [node, c];
    }
    if (here === b) {
      const path = [b];
      for (let p = from.get(b); p !== undefined; p = from.get(p)) path.push(p);
      return path.reverse();
    }
    open.delete(here);
    if (best > limit) break;
    for (const next of edges.get(here) ?? []) {
      const c = (cost.get(here) ?? 0) + far(here, next);
      if (c >= (cost.get(next) ?? Infinity)) continue;
      cost.set(next, c);
      from.set(next, here);
      open.add(next);
    }
  }
  return [a, b];
}

export function bakeSubway(
  osm: OsmData,
  project: (lat: number, lon: number) => { x: number; z: number },
  inside: (p: Point2) => boolean,
): WorldSubway {
  const at = (node: number): Point2 => {
    const n = osm.nodes.get(node);
    const { x, z } = project(n?.lat ?? 0, n?.lon ?? 0);
    return [x, z];
  };
  const nameAt = (node: number): string => stationName(osm.nodes.get(node)?.tags ?? {});
  const named = [...osm.nodes.keys()].filter((node) => nameAt(node));
  // 이름이 없거나 앞 역과 같은 정차점은 가까운 다른 승강장의 이름을 빌린다
  const borrow = (node: number, previous: string): string => {
    let best = '';
    let least = PLATFORMS;
    for (const other of named) {
      const d = Math.hypot(at(node)[0] - at(other)[0], at(node)[1] - at(other)[1]);
      if (d < least && nameAt(other) !== previous) [best, least] = [nameAt(other), d];
    }
    return best;
  };
  const borrowed = new Map<number, string>();
  const nameOf = (node: number): string => borrowed.get(node) ?? nameAt(node);
  const trips = new Map<string, { colour: string; trips: (Trip & { names: string[] })[] }>();
  for (const [, { tags, members }] of [...osm.relations].sort((a, b) => a[0] - b[0])) {
    const line = lineName(tags);
    if (!line || /급행:|특급|직통|급행$/.test(tags.name ?? '')) continue;
    const ways = members.filter((m) => m.type === 'way' && !m.role.includes('platform'));
    const all = members
      .filter((m) => m.type === 'node' && m.role.startsWith('stop') && osm.nodes.has(m.ref))
      .map((m) => m.ref);
    let run: number[] = [];
    const flush = () => {
      const stops: number[] = [];
      for (const node of run) {
        const previous = nameOf(stops.at(-1) ?? 0);
        if (!nameOf(node) || nameOf(node) === previous) {
          const name = borrow(node, previous);
          if (!name) continue;
          borrowed.set(node, name);
        }
        stops.push(node);
      }
      const names = stops.map(nameOf);
      const loop = names.length > 3 && names[0] === names.at(-1);
      if (stops.length > 1) {
        const entry = trips.get(line) ?? { colour: tags.colour ?? '#808080', trips: [] };
        trips.set(line, entry);
        entry.trips.push({ loop, stops, names, ways: ways.map((w) => w.ref) });
      }
      run = [];
    };
    for (const stop of all) {
      if (inside(at(stop))) run.push(stop);
      else flush();
    }
    flush();
  }

  const stations: SubwayStation[] = [];
  const spots: Point2[][] = []; // 역마다 노선별 정차점
  const numberOf = (node: number): number => {
    const [name, [x, z]] = [nameOf(node), at(node)];
    let number = stations.findIndex((station, i) => {
      const [first = [0, 0]] = spots[i] ?? [];
      return station.name === name && Math.hypot(first[0] - x, first[1] - z) < SAME_STATION;
    });
    if (number < 0) {
      number = stations.push({ name, x: 0, z: 0 }) - 1;
      spots.push([]);
    }
    spots[number]?.push([x, z]);
    return number;
  };
  const lines: SubwayLine[] = [];
  for (const [name, { colour, trips: all }] of [...trips].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const routes = pickSections(
      all.map((trip) => ({ ...trip, nodes: trip.stops, stops: trip.names })),
    );
    lines.push({
      name,
      colour,
      routes: routes.map(({ trip, from, to, loop }) => {
        const edges = new Map<number, number[]>();
        for (const way of trip.ways) {
          const { nodes = [] } = osm.ways.get(way) ?? {};
          nodes.slice(1).forEach((b, i) => {
            const a = nodes[i] ?? b;
            edges.set(a, [...(edges.get(a) ?? []), b]);
            edges.set(b, [...(edges.get(b) ?? []), a]);
          });
        }
        const nodes = trip.nodes.slice(from, to + 1);
        const path: number[] = [];
        const stops: [number, number][] = [];
        nodes.forEach((node, i) => {
          const previous = nodes[i - 1];
          const piece =
            previous === undefined
              ? [at(node)]
              : simplifyLine(
                  trackBetween(previous, node, edges, at).map(at),
                  TRACK_TOLERANCE,
                ).slice(1);
          for (const [x, z] of piece) path.push(Math.round(x), Math.round(z));
          if (!loop || i < nodes.length - 1) stops.push([numberOf(node), path.length / 2 - 1]);
        });
        return { loop, stops, path };
      }),
    });
  }
  stations.forEach((station, i) => {
    const all = spots[i] ?? [];
    station.x = Math.round(all.reduce((sum, [x]) => sum + x, 0) / all.length);
    station.z = Math.round(all.reduce((sum, [, z]) => sum + z, 0) / all.length);
  });
  return { stations, lines };
}
