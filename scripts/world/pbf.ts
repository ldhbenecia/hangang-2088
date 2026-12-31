// OSM PBF를 직접 읽는다. https://wiki.openstreetmap.org/wiki/PBF_Format
import { createHash } from 'node:crypto';
import {
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { deserialize, serialize } from 'node:v8';
import { inflateSync } from 'node:zlib';
import type { Bounds } from './fetch';
import type { OsmData, OsmMember, OsmRelation, OsmWay, Tags } from './osm';

class Reader {
  at = 0;

  constructor(readonly bytes: Uint8Array) {}

  get more(): boolean {
    return this.at < this.bytes.length;
  }

  // 64비트 값도 2^53 안이라 number로 읽는다. OSM의 id와 좌표는 모두 그 안이다.
  varint(): number {
    let value = 0;
    let scale = 1;
    for (;;) {
      const byte = this.bytes[this.at++];
      if (byte === undefined) throw new Error('pbf: truncated');
      value += (byte & 0x7f) * scale;
      if (byte < 0x80) return value;
      scale *= 128;
    }
  }

  zigzag(): number {
    const n = this.varint();
    return n % 2 === 0 ? n / 2 : -(n + 1) / 2;
  }

  block(): Uint8Array {
    const length = this.varint();
    const start = this.at;
    this.at += length;
    if (this.at > this.bytes.length) throw new Error('pbf: truncated');
    return this.bytes.subarray(start, this.at);
  }

  skip(wire: number): void {
    if (wire === 0) this.varint();
    else if (wire === 1) this.at += 8;
    else if (wire === 2) this.block();
    else if (wire === 5) this.at += 4;
    else throw new Error(`pbf: wire type ${wire}`);
  }
}

function fields(bytes: Uint8Array, visit: (field: number, r: Reader) => boolean): void {
  const r = new Reader(bytes);
  while (r.more) {
    const key = r.varint();
    if (!visit(key >> 3, r)) r.skip(key & 7);
  }
}

function packed(bytes: Uint8Array, signed: boolean): number[] {
  const r = new Reader(bytes);
  const out: number[] = [];
  while (r.more) out.push(signed ? r.zigzag() : r.varint());
  return out;
}

interface Handlers {
  node?: (id: number, lat: number, lon: number, tags: Tags | undefined) => void;
  way?: (id: number, nodes: number[], tags: () => Tags) => void;
  relation?: (id: number, members: () => OsmMember[], tags: () => Tags) => void;
}

const MEMBER_TYPES = ['node', 'way', 'relation'] as const;

function readBlock(bytes: Uint8Array, on: Handlers): void {
  const strings: string[] = [];
  const groups: Uint8Array[] = [];
  let granularity = 100;
  let latOffset = 0;
  let lonOffset = 0;
  const text = new TextDecoder();
  const raw: Uint8Array[] = [];
  fields(bytes, (field, r) => {
    if (field === 1) {
      fields(r.block(), (f, s) => (f === 1 ? raw.push(s.block()) > 0 : false));
    } else if (field === 2) groups.push(r.block());
    else if (field === 17) granularity = r.varint();
    else if (field === 19) latOffset = r.varint();
    else if (field === 20) lonOffset = r.varint();
    else return false;
    return true;
  });
  const str = (i: number): string => (strings[i] ??= text.decode(raw[i]));
  const tagsOf = (keys: Uint8Array | undefined, values: Uint8Array | undefined): Tags => {
    const tags: Tags = {};
    if (!keys || !values) return tags;
    const v = packed(values, false);
    packed(keys, false).forEach((k, i) => (tags[str(k)] = str(v[i] ?? 0)));
    return tags;
  };
  const degrees = (value: number, offset: number) => (offset + granularity * value) * 1e-9;

  const dense = (block: Uint8Array, node: NonNullable<Handlers['node']>) => {
    const part: Partial<Record<number, Uint8Array>> = {};
    fields(block, (field, r) => {
      if (![1, 8, 9, 10].includes(field)) return false;
      part[field] = r.block();
      return true;
    });
    const empty = new Uint8Array();
    const ids = new Reader(part[1] ?? empty);
    const lats = new Reader(part[8] ?? empty);
    const lons = new Reader(part[9] ?? empty);
    const tagged = new Reader(part[10] ?? empty);
    let [id, lat, lon] = [0, 0, 0];
    while (ids.more) {
      id += ids.zigzag();
      lat += lats.zigzag();
      lon += lons.zigzag();
      let tags: Tags | undefined;
      while (tagged.more) {
        const key = tagged.varint();
        if (key === 0) break;
        (tags ??= {})[str(key)] = str(tagged.varint());
      }
      node(id, degrees(lat, latOffset), degrees(lon, lonOffset), tags);
    }
  };
  const element = (block: Uint8Array) => {
    let id = 0;
    const part: Partial<Record<number, Uint8Array>> = {};
    fields(block, (field, r) => {
      if (field === 1) id = r.varint();
      else if ([2, 3, 8, 9, 10].includes(field)) part[field] = r.block();
      else return false;
      return true;
    });
    return { id, part };
  };
  const running = (deltas: number[]) => {
    let sum = 0;
    return deltas.map((d) => (sum += d));
  };

  for (const group of groups) {
    fields(group, (field, r) => {
      if (field === 1 && on.node) throw new Error('pbf: 묶이지 않은 노드는 읽지 않는다');
      if (field === 2 && on.node) dense(r.block(), on.node);
      else if (field === 3 && on.way) {
        const { id, part } = element(r.block());
        const nodes = running(packed(part[8] ?? new Uint8Array(), true));
        on.way(id, nodes, () => tagsOf(part[2], part[3]));
      } else if (field === 4 && on.relation) {
        const { id, part } = element(r.block());
        const members = (): OsmMember[] => {
          const roles = packed(part[8] ?? new Uint8Array(), false);
          const types = packed(part[10] ?? new Uint8Array(), false);
          return running(packed(part[9] ?? new Uint8Array(), true)).map((ref, i) => ({
            type: MEMBER_TYPES[types[i] ?? 0] ?? 'node',
            ref,
            role: str(roles[i] ?? 0),
          }));
        };
        on.relation(id, members, () => tagsOf(part[2], part[3]));
      } else return false;
      return true;
    });
  }
}

function* blobs(file: string): Generator<Uint8Array> {
  const fd = openSync(file, 'r');
  try {
    let at = 0;
    const read = (length: number): Uint8Array => {
      const buffer = Buffer.alloc(length);
      const got = readSync(fd, buffer, 0, length, at);
      at += got;
      return buffer.subarray(0, got);
    };
    for (;;) {
      const head = read(4);
      if (head.length < 4) return;
      let type = '';
      let size = 0;
      fields(read(new DataView(head.buffer, head.byteOffset).getUint32(0)), (field, r) => {
        if (field === 1) type = new TextDecoder().decode(r.block());
        else if (field === 3) size = r.varint();
        else return false;
        return true;
      });
      const body = read(size);
      if (body.length < size) throw new Error('pbf: truncated');
      if (type !== 'OSMData') continue;
      let data: Uint8Array | undefined;
      fields(body, (field, r) => {
        if (field === 1) data = r.block();
        else if (field === 3) data = inflateSync(r.block());
        else return false;
        return true;
      });
      if (!data) throw new Error('pbf: zlib이 아닌 압축');
      yield data;
    }
  } finally {
    closeSync(fd);
  }
}

// 파일은 노드, 길, 관계 순서이고 id로 정렬돼 있다.
class NodeTable {
  private ids = new Float64Array(1 << 20);
  private coords = new Float64Array(1 << 21);
  private count = 0;

  push(id: number, lat: number, lon: number): void {
    if (this.count === this.ids.length) {
      const ids = new Float64Array(this.count * 2);
      const coords = new Float64Array(this.count * 4);
      ids.set(this.ids);
      coords.set(this.coords);
      [this.ids, this.coords] = [ids, coords];
    }
    this.ids[this.count] = id;
    this.coords[this.count * 2] = lat;
    this.coords[this.count * 2 + 1] = lon;
    this.count++;
  }

  find(id: number): number {
    let low = 0;
    let high = this.count - 1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      const value = this.ids[mid] ?? 0;
      if (value === id) return mid;
      if (value < id) low = mid + 1;
      else high = mid - 1;
    }
    return -1;
  }

  place(id: number): { lat: number; lon: number } | undefined {
    const i = this.find(id);
    return i < 0 ? undefined : { lat: this.coords[i * 2] ?? 0, lon: this.coords[i * 2 + 1] ?? 0 };
  }
}

export function readPbf(file: string, box: Bounds, wanted: (tags: Tags) => boolean): OsmData {
  const data: OsmData = { nodes: new Map(), ways: new Map(), relations: new Map() };
  const inside = new NodeTable();
  const relations = new Map<number, OsmRelation>();
  for (const block of blobs(file)) {
    readBlock(block, {
      node: (id, lat, lon, tags) => {
        if (lat < box.south || lat > box.north || lon < box.west || lon > box.east) return;
        inside.push(id, lat, lon);
        if (tags && wanted(tags)) data.nodes.set(id, { lat, lon, tags });
      },
      way: (id, nodes, tags) => {
        if (!nodes.some((node) => inside.find(node) >= 0)) return;
        data.ways.set(id, { nodes, tags: tags() }); // 관계의 조각은 태그가 없을 수 있다
      },
      relation: (id, members, tags) => {
        const all = tags();
        if (all.type !== 'multipolygon' || !wanted(all)) return;
        const list = members();
        if (list.some((m) => m.type === 'way' && data.ways.has(m.ref))) {
          relations.set(id, { members: list, tags: all });
        }
      },
    });
  }
  const parts = new Set<number>();
  for (const [id, relation] of relations) {
    data.relations.set(id, relation);
    for (const m of relation.members) if (m.type === 'way') parts.add(m.ref);
  }
  for (const [id, way] of data.ways) if (!parts.has(id) && !wanted(way.tags)) data.ways.delete(id);

  // 상자 밖으로 이어지는 길과 관계의 나머지 조각
  const missingWays = new Set([...parts].filter((id) => !data.ways.has(id)));
  if (missingWays.size) {
    for (const block of blobs(file)) {
      readBlock(block, {
        way: (id, nodes, tags) => {
          if (missingWays.has(id)) data.ways.set(id, { nodes, tags: tags() } satisfies OsmWay);
        },
      });
    }
  }
  const missingNodes = new Set<number>();
  for (const { nodes } of data.ways.values()) {
    for (const id of nodes) {
      if (data.nodes.has(id)) continue;
      const place = inside.place(id);
      if (place) data.nodes.set(id, place);
      else missingNodes.add(id);
    }
  }
  if (missingNodes.size) {
    for (const block of blobs(file)) {
      readBlock(block, {
        node: (id, lat, lon) => {
          if (missingNodes.has(id)) data.nodes.set(id, { lat, lon });
        },
      });
    }
  }
  return data;
}

// 태그로 고른 관계와 그 구성원의 자리. 관계, 길, 노드의 순서로 찾아야 해서 세 번 읽는다
export function readRoutes(file: string, wanted: (tags: Tags) => boolean): OsmData {
  const data: OsmData = { nodes: new Map(), ways: new Map(), relations: new Map() };
  const ways = new Set<number>();
  const nodes = new Set<number>();
  for (const block of blobs(file)) {
    readBlock(block, {
      relation: (id, members, tags) => {
        const all = tags();
        if (!wanted(all)) return;
        const list = members();
        data.relations.set(id, { members: list, tags: all });
        for (const m of list) {
          if (m.type === 'way') ways.add(m.ref);
          else if (m.type === 'node') nodes.add(m.ref);
        }
      },
    });
  }
  for (const block of blobs(file)) {
    readBlock(block, {
      way: (id, list, tags) => {
        if (!ways.has(id)) return;
        data.ways.set(id, { nodes: list, tags: tags() });
        for (const node of list) nodes.add(node);
      },
    });
  }
  for (const block of blobs(file)) {
    readBlock(block, {
      node: (id, lat, lon, tags) => {
        if (nodes.has(id)) data.nodes.set(id, tags ? { lat, lon, tags } : { lat, lon });
      },
    });
  }
  return data;
}

// 같은 영역을 다시 구울 때 30초쯤 걸리는 읽기를 건너뛴다. 이 폴더의 코드나 영역이 바뀌면 열쇠가 바뀐다.
export function readPbfCached(file: string, box: Bounds, wanted: (tags: Tags) => boolean): OsmData {
  const key = createHash('sha256').update(JSON.stringify(box));
  for (const source of ['pbf.ts', 'tags.ts']) {
    key.update(readFileSync(new URL(source, import.meta.url)));
  }
  const cache = `${file}.${key.digest('hex').slice(0, 12)}.cache`;
  if (existsSync(cache)) return deserialize(readFileSync(cache)) as OsmData;
  const data = readPbf(file, box, wanted);
  writeFileSync(`${cache}.part`, serialize(data));
  renameSync(`${cache}.part`, cache);
  return data;
}
