import { GROUND_SAMPLES } from './projection';
import { FORMAT_VERSION, TABLES } from './tile';
import type { ColumnType, TableName, WorldTile } from './tile';

const MAGIC = 0x30544748; // 'HGT0'
const HEADER_BYTES = 16;
const GROUND_COUNT = GROUND_SAMPLES * GROUND_SAMPLES;
const TABLE_NAMES = Object.keys(TABLES) as TableName[];

export type Column = Uint8Array | Int8Array | Uint16Array | Int16Array | Uint32Array;
type AnyTable = { count: number } & Record<string, Column | number>;

const COLUMN_BYTES: Record<ColumnType, number> = {
  u8: 1,
  i8: 1,
  u16: 2,
  i16: 2,
  u32: 4,
  offsets: 4,
};

function makeColumn(type: ColumnType, length: number): Column {
  switch (type) {
    case 'u8':
      return new Uint8Array(length);
    case 'i8':
      return new Int8Array(length);
    case 'u16':
      return new Uint16Array(length);
    case 'i16':
      return new Int16Array(length);
    case 'u32':
    case 'offsets':
      return new Uint32Array(length);
  }
}

const columnLength = (type: ColumnType, count: number): number =>
  type === 'offsets' ? count + 1 : count;

// 앞 값과의 차를 바이트 자리별로 모아 적는다: deflate가 훨씬 잘 줄인다.
export function writeColumn(out: Uint8Array, at: number, column: Column, bytes: number): number {
  const n = column.length;
  let prev = 0;
  for (let i = 0; i < n; i++) {
    const value = column[i] ?? 0;
    const delta = bytes === 1 ? value : value - prev;
    prev = value;
    for (let b = 0; b < bytes; b++) out[at + b * n + i] = (delta >> (b * 8)) & 0xff;
  }
  return at + n * bytes;
}

export function readColumn(src: Uint8Array, at: number, column: Column, bytes: number): number {
  const n = column.length;
  if (at + n * bytes > src.length) throw new Error('world tile: truncated');
  let prev = 0;
  for (let i = 0; i < n; i++) {
    let value = 0;
    for (let b = 0; b < bytes; b++) value |= (src[at + b * n + i] ?? 0) << (b * 8);
    if (bytes > 1) value = (value + prev) | 0;
    column[i] = value;
    prev = value;
  }
  return at + n * bytes;
}

export function packTile(tile: WorldTile): Uint8Array {
  const strings = new TextEncoder().encode(tile.strings.join('\0'));
  let size = HEADER_BYTES + TABLE_NAMES.length * 4 + GROUND_COUNT * 2 + strings.length;
  for (const name of TABLE_NAMES) {
    for (const type of Object.values<ColumnType>(TABLES[name])) {
      size += columnLength(type, tile[name].count) * COLUMN_BYTES[type];
    }
  }
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  view.setUint32(0, MAGIC, true);
  view.setUint16(4, FORMAT_VERSION, true);
  view.setInt16(6, tile.tx, true);
  view.setInt16(8, tile.tz, true);
  view.setUint32(12, strings.length, true);
  let at = HEADER_BYTES;
  for (const name of TABLE_NAMES) {
    view.setUint32(at, tile[name].count, true);
    at += 4;
  }
  if (tile.ground.length !== GROUND_COUNT) throw new Error('world tile: bad ground grid');
  at = writeColumn(out, at, tile.ground, 2);
  for (const name of TABLE_NAMES) {
    const table = tile[name] as unknown as AnyTable;
    for (const [key, type] of Object.entries<ColumnType>(TABLES[name])) {
      const column = table[key] as Column;
      if (column.length !== columnLength(type, table.count)) {
        throw new Error(`world tile: ${name}.${key} has ${column.length} rows`);
      }
      at = writeColumn(out, at, column, COLUMN_BYTES[type]);
    }
  }
  out.set(strings, at);
  return out;
}

export function unpackTile(bytes: Uint8Array): WorldTile {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < HEADER_BYTES || view.getUint32(0, true) !== MAGIC) {
    throw new Error('world tile: not a tile');
  }
  const version = view.getUint16(4, true);
  if (version !== FORMAT_VERSION) throw new Error(`world tile: version ${version}`);
  const stringBytes = view.getUint32(12, true);
  let at = HEADER_BYTES + TABLE_NAMES.length * 4;
  const ground = new Int16Array(GROUND_COUNT);
  at = readColumn(bytes, at, ground, 2);
  const tables: Record<string, AnyTable> = {};
  TABLE_NAMES.forEach((name, index) => {
    const count = view.getUint32(HEADER_BYTES + index * 4, true);
    const table: AnyTable = { count };
    for (const [key, type] of Object.entries<ColumnType>(TABLES[name])) {
      if (count * COLUMN_BYTES[type] > bytes.length) throw new Error('world tile: truncated');
      const column = makeColumn(type, columnLength(type, count));
      at = readColumn(bytes, at, column, COLUMN_BYTES[type]);
      table[key] = column;
    }
    tables[name] = table;
  });
  if (at + stringBytes !== bytes.length) throw new Error('world tile: truncated');
  const strings = new TextDecoder().decode(bytes.subarray(at)).split('\0');
  const header = { tx: view.getInt16(6, true), tz: view.getInt16(8, true), ground, strings };
  return { ...header, ...tables } as unknown as WorldTile;
}

export async function pipe(
  bytes: Uint8Array<ArrayBuffer>,
  stream: CompressionStream | DecompressionStream,
): Promise<Uint8Array<ArrayBuffer>> {
  const piped = new Blob([bytes]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(piped).arrayBuffer());
}

export async function decodeTile(file: Uint8Array<ArrayBuffer>): Promise<WorldTile> {
  return unpackTile(await pipe(file, new DecompressionStream('deflate-raw')));
}
