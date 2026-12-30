import { pipe, readColumn, writeColumn } from './codec';

// 하늘에서 서울 전체를 볼 때 쓰는 거친 자료. 좌표는 기준점에서 잰 m의 정수다.
export const WIDE_CELL = 64; // m
const MAGIC = 0x30574748; // 'HGW0'

export interface WideWorld {
  x0: number; // 첫 칸의 북서 모서리, m
  z0: number;
  cols: number;
  rows: number;
  // 칸마다 하나씩, 북쪽 줄부터
  ground: Int16Array; // 0.1 m, 칸 가운데의 땅 높이
  built: Uint8Array; // 건폐율 0..255
  height: Uint8Array; // 넓이로 가중한 평균 건물 높이, m
  peak: Uint8Array; // 가장 높은 건물, 2 m 단위. 510 m에서 멈춘다
  land: Uint8Array; // AreaKind. 0은 모름
  // 큰길(고속도로부터 secondary까지)의 중심선과 물의 윤곽. offsets는 길이가 개수 + 1이다
  roadKind: Uint8Array;
  roadStart: Uint32Array;
  roadX: Int16Array;
  roadZ: Int16Array;
  waterRing: Uint32Array; // 다각형마다 첫 고리의 번호. 첫 고리가 바깥이다
  waterStart: Uint32Array; // 고리마다 첫 정점의 번호
  waterX: Int16Array;
  waterZ: Int16Array;
}

const COLUMNS = [
  ['ground', Int16Array],
  ['built', Uint8Array],
  ['height', Uint8Array],
  ['peak', Uint8Array],
  ['land', Uint8Array],
  ['roadKind', Uint8Array],
  ['roadStart', Uint32Array],
  ['roadX', Int16Array],
  ['roadZ', Int16Array],
  ['waterRing', Uint32Array],
  ['waterStart', Uint32Array],
  ['waterX', Int16Array],
  ['waterZ', Int16Array],
] as const;
const HEADER_BYTES = 20 + COLUMNS.length * 4;

export function packWide(wide: WideWorld): Uint8Array {
  const size = COLUMNS.reduce((sum, [key]) => sum + wide[key].byteLength, HEADER_BYTES);
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  view.setUint32(0, MAGIC, true);
  [wide.x0, wide.z0, wide.cols, wide.rows].forEach((n, i) => view.setInt32(4 + i * 4, n, true));
  let at = HEADER_BYTES;
  COLUMNS.forEach(([key], i) => {
    view.setUint32(20 + i * 4, wide[key].length, true);
    at = writeColumn(out, at, wide[key], wide[key].BYTES_PER_ELEMENT);
  });
  return out;
}

export function unpackWide(bytes: Uint8Array): WideWorld {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < HEADER_BYTES || view.getUint32(0, true) !== MAGIC) {
    throw new Error('wide world: unknown file');
  }
  let at = HEADER_BYTES;
  const columns = COLUMNS.map(([key, type], i) => {
    const length = view.getUint32(20 + i * 4, true);
    if (at + length * type.BYTES_PER_ELEMENT > bytes.length)
      throw new Error('wide world: truncated');
    const column = new type(length);
    at = readColumn(bytes, at, column, type.BYTES_PER_ELEMENT);
    return [key, column];
  });
  const [x0 = 0, z0 = 0, cols = 0, rows = 0] = [0, 1, 2, 3].map((i) =>
    view.getInt32(4 + i * 4, true),
  );
  const named = Object.fromEntries(columns) as Omit<WideWorld, 'x0' | 'z0' | 'cols' | 'rows'>;
  return { x0, z0, cols, rows, ...named };
}

export async function decodeWide(file: Uint8Array<ArrayBuffer>): Promise<WideWorld> {
  return unpackWide(await pipe(file, new DecompressionStream('deflate-raw')));
}
