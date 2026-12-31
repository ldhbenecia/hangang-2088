import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { readPbf } from '../scripts/world/pbf';

const varint = (value: number): number[] => {
  const out: number[] = [];
  let n = value;
  while (n >= 128) {
    out.push((n % 128) + 128);
    n = Math.floor(n / 128);
  }
  return [...out, n];
};
const zigzag = (n: number) => varint(n >= 0 ? n * 2 : -n * 2 - 1);
const bytes = (field: number, body: number[]) => [
  ...varint(field * 8 + 2),
  ...varint(body.length),
  ...body,
];
const number = (field: number, value: number) => [...varint(field * 8), ...varint(value)];
const deltas = (values: number[]) => values.flatMap((v, i) => zigzag(v - (values[i - 1] ?? 0)));
const utf8 = (text: string) => [...new TextEncoder().encode(text)];

const strings = [
  '',
  'highway',
  'service',
  'type',
  'multipolygon',
  'natural',
  'water',
  'outer',
  'shop',
  '빵집',
];
const block = (group: number[]) => {
  const table = strings.flatMap((s) => bytes(1, utf8(s)));
  return [...bytes(1, table), ...bytes(2, group)];
};
const blob = (type: string, body: number[]) => {
  const data = [...number(2, body.length), ...bytes(3, [...deflateSync(Uint8Array.from(body))])];
  const head = [...bytes(1, utf8(type)), ...number(3, data.length)];
  return [0, 0, 0, head.length, ...head, ...data];
};

const BIG = 12_000_000_001; // 32비트를 넘는 노드 번호
const nodes = [
  { id: 1, lat: 37.5, lon: 127 },
  { id: 2, lat: 37.6, lon: 127.1 },
  { id: 3, lat: 38.5, lon: 127 },
  { id: BIG, lat: 38.6, lon: 126 },
];
const degrees = (value: number) => Math.round(value * 1e7);
const dense = bytes(2, [
  ...bytes(1, deltas(nodes.map((n) => n.id))),
  ...bytes(8, deltas(nodes.map((n) => degrees(n.lat)))),
  ...bytes(9, deltas(nodes.map((n) => degrees(n.lon)))),
  ...bytes(10, [8, 9, 0, 0, 0, 0]),
]);
const way = (id: number, refs: number[], keys: number[], values: number[]) =>
  bytes(3, [...number(1, id), ...bytes(2, keys), ...bytes(3, values), ...bytes(8, deltas(refs))]);
const relation = bytes(4, [
  ...number(1, 50),
  ...bytes(2, [3, 5]),
  ...bytes(3, [4, 6]),
  ...bytes(8, [7, 7]),
  ...bytes(9, deltas([20, 21])),
  ...bytes(10, [1, 1]),
]);
const file = [
  ...blob('OSMHeader', []),
  ...blob('OSMData', block(dense)),
  ...blob('OSMData', block([
    ...way(10, [2, 3], [1], [2]),
    ...way(11, [3, BIG], [1], [2]),
    ...way(20, [1, 2], [], []),
    ...way(21, [3, BIG], [], []),
  ])),
  ...blob('OSMData', block(relation)),
]; // prettier-ignore

describe('PBF extract', () => {
  const dir = mkdtempSync(join(tmpdir(), 'world-pbf-'));
  afterAll(() => rmSync(dir, { recursive: true }));

  it('keeps what touches the box and completes ways and relations beyond it', () => {
    const path = join(dir, 'tiny.osm.pbf');
    writeFileSync(path, Uint8Array.from(file));
    const box = { south: 37, north: 38, west: 126.5, east: 127.5 };
    const wanted = (tags: Record<string, string>) =>
      ['highway', 'natural', 'shop'].some((key) => key in tags);
    const data = readPbf(path, box, wanted);
    expect([...data.ways.keys()].sort((a, b) => a - b)).toEqual([10, 20, 21]);
    expect(data.ways.get(10)).toEqual({ nodes: [2, 3], tags: { highway: 'service' } });
    expect(data.ways.get(21)?.nodes).toEqual([3, BIG]);
    expect(data.relations.get(50)?.members[1]).toEqual({ type: 'way', ref: 21, role: 'outer' });
    expect(data.nodes.get(1)?.tags).toEqual({ shop: '빵집' });
    expect(data.nodes.get(BIG)?.lat).toBeCloseTo(38.6, 6);
    expect(data.nodes.get(BIG)?.lon).toBeCloseTo(126, 6);
  });
});
