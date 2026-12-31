// 좌표(i16)는 모두 타일의 북서 모서리에서 잰 UNIT(1/32 m) 단위다. y는 해발이다.
// 이름(u16)은 strings의 번호이고 0은 없음이다.
// 'offsets' 열은 길이가 count + 1이다: i번째의 자식은 [a[i], a[i + 1])이다.
export type ColumnType = 'u8' | 'i8' | 'u16' | 'i16' | 'u32' | 'offsets';

export const TABLES = {
  nodes: { x: 'i16', z: 'i16', y: 'i16', degree: 'u8', flags: 'u8' },
  roads: {
    way: 'u32',
    kind: 'u8',
    flags: 'u8',
    layer: 'i8',
    lanes: 'u8',
    width: 'u8', // 1/4 m. 연석 사이의 차도 폭
    speed: 'u8', // km/h, 0은 모름
    sidewalk: 'u8',
    name: 'u16',
    nameEn: 'u16',
    from: 'u16', // nodes의 번호
    to: 'u16',
    vertices: 'offsets',
  },
  roadVertices: { x: 'i16', z: 'i16', y: 'i16' },
  buildings: {
    id: 'u32',
    kind: 'u8',
    flags: 'u8',
    height: 'u16', // 0.1 m, base에서 잰다
    minHeight: 'u16', // 0.1 m, 떠 있는 part의 바닥
    levels: 'u8',
    heightSource: 'u8',
    base: 'i16', // 윤곽 아래 땅의 가장 낮은 높이
    material: 'u8',
    roofShape: 'u8',
    roofHeight: 'u8', // 0.1 m, height 안에 든 지붕 몫. 0은 모름
    colour: 'u16', // RGB565, 0은 없음
    name: 'u16',
    nameEn: 'u16',
    address: 'u16',
    rings: 'offsets', // 첫 고리가 바깥 윤곽, 나머지는 구멍
  },
  buildingRings: { vertices: 'offsets' },
  buildingVertices: { x: 'i16', z: 'i16' },
  areas: {
    id: 'u32',
    kind: 'u8',
    surface: 'i16', // 물의 수면 높이. 물이 아니면 0
    name: 'u16',
    rings: 'offsets',
  },
  areaRings: { vertices: 'offsets' },
  areaVertices: { x: 'i16', z: 'i16' },
  lines: { id: 'u32', kind: 'u8', flags: 'u8', layer: 'i8', name: 'u16', vertices: 'offsets' },
  lineVertices: { x: 'i16', z: 'i16', y: 'i16' },
  points: {
    seed: 'u32',
    kind: 'u8',
    x: 'i16',
    z: 'i16',
    y: 'i16',
    level: 'i8', // 가게가 있는 층. 0이 1층
    building: 'u16', // buildings의 번호 + 1, 0은 건물 밖
    name: 'u16',
    nameEn: 'u16',
    ref: 'u16',
  },
} as const satisfies Record<string, Record<string, ColumnType>>;

interface ColumnArrays {
  u8: Uint8Array;
  i8: Int8Array;
  u16: Uint16Array;
  i16: Int16Array;
  u32: Uint32Array;
  offsets: Uint32Array;
}

export type TableName = keyof typeof TABLES;
export type TileTable<T extends TableName> = { count: number } & {
  [K in keyof (typeof TABLES)[T]]: ColumnArrays[(typeof TABLES)[T][K] & ColumnType];
};

export type WorldTile = { [T in TableName]: TileTable<T> } & {
  tx: number;
  tz: number;
  ground: Int16Array; // GROUND_SAMPLES², 북쪽 줄부터, 줄 안에서는 서쪽부터
  strings: string[];
};

export interface WorldIndex {
  version: number;
  origin: { lat: number; lon: number };
  tileSize: number;
  unit: number;
  groundSamples: number;
  attribution: string[];
  source: string; // 자료를 받은 날짜
  wide?: { bytes: number; hash: string }; // 하늘에서 볼 거친 자료(WIDE_FILE)
  bundles?: WorldIndexBundle[]; // 있으면 tiles/ 대신 bundles/를 받는다(bundle.ts)
  tiles: WorldIndexTile[];
}

export interface WorldIndexBundle {
  bx: number; // 타일 번호를 BUNDLE_TILES로 나눈 몫(내림)
  bz: number;
  bytes: number;
  hash: string; // 파일 이름에 든다
}

export interface WorldIndexTile {
  tx: number;
  tz: number;
  bytes: number;
  hash: string; // 파일 주소에 ?v=로 붙인다
  bounds: [minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number]; // 타일 원점에서 잰 m. 경계 밖으로 나온 건물까지
}

export const FORMAT_VERSION = 0;
export const WIDE_FILE = 'wide.bin';

export function tilePath(tile: { tx: number; tz: number }): string {
  return `tiles/${tile.tx}_${tile.tz}.bin`;
}
