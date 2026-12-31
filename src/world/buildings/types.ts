export type BuildingUse =
  | 'office'
  | 'shop'
  | 'apartment'
  | 'house'
  | 'hotel'
  | 'civic'
  | 'religious'
  | 'heritage'
  | 'warehouse'
  | 'station'
  | 'parking'
  | 'shed'
  | 'canopy' // 벽 없는 지붕
  | 'mast' // 격자 철탑
  | 'unknown';

// 블록이 2088년에 무엇이 됐는가(src/world/future가 고른다)
export type BuildingRole =
  | 'old' // 60년 묵고 덧댄 옛 건물
  | 'keep' // 덧댐 없이 보존
  | 'deck' // old와 같고, 위로 덱이 지난다(maxTop)
  | 'gone'; // 타워나 아크가 대신 선다. 그리지 않는다

export interface BuildingInput {
  id: number; // OSM id. 시드로도 쓴다
  rings: ArrayLike<number>[]; // [x, z, x, z…] 타일 원점 기준 m. 첫 고리가 바깥, 나머지는 구멍
  height: number;
  minHeight?: number; // 공중에 뜬 building:part
  levels?: number;
  use: BuildingUse;
  name?: string;
  roof?: 'flat' | 'gabled' | 'hipped';
  roofHeight?: number; // m, height 안에 든 지붕 몫
  material?: string; // building:material
  colour?: string; // building:colour
  baseY: number; // 윤곽 안 가장 낮은 지면
  role?: BuildingRole; // 없으면 old
  maxTop?: number; // m, 절대 높이. 위를 지나는 덱에 옥상 증축이 닿지 않게 한다
}

export interface RoadInput {
  pts: ArrayLike<number>; // [x, z, …] 타일 원점 기준 m. 이웃 타일의 것도 가장자리 20 m까지
  halfWidth: number;
  rank: number; // 0 골목·보행로, 1 동네 길, 2 간선, 3 대로
}

export interface TileBuildingsInput {
  buildings: readonly BuildingInput[];
  roads: readonly RoadInput[];
  groundAt?: (x: number, z: number) => number; // 없으면 건물마다 baseY가 평평한 땅이다
}

export type BuildLevel = 'near' | 'mid' | 'far'; // far는 윤곽 벽, 증축 덩어리, 평평한 지붕만. signWalls도 비어 있다

// 타일의 한 조각만 만든다. 건물은 윤곽 상자의 가운데가 든 조각에 하나씩 속한다
export interface TilePart {
  x0: number; // 타일 원점 기준 m
  z0: number;
  x1: number;
  z1: number;
}

export interface WallRect {
  u0: number; // m, 벽 가운데에서
  u1: number;
  y0: number; // m, 벽 아래에서
  y1: number;
}

// 간판이 붙을 길 쪽 벽(src/world의 간판이 읽는다). 두 LOD에서 같다
export interface SignWall {
  x: number; // 벽 아래 가운데, 타일 원점 기준 m
  y: number;
  z: number;
  nx: number;
  nz: number;
  w: number;
  h: number;
  floorH: number;
  groundH: number;
  seed: number;
  mood: 'alley' | 'avenue' | 'quiet';
  building: number; // ids의 순번
  name?: string;
  blocked: WallRect[]; // 내어 단 방, 발코니, 외골격 기둥
  shops: WallRect[]; // 가게 유리 위의 간판 띠
  roof?: boolean; // 옥상 입간판 자리. y는 옥상 바닥
}

export const PROP_STRIDE = 8;

// 속성 배치는 src/buildings/facadeGlsl.ts와 같다
export interface TileBuildingsMesh {
  position: Float32Array; // 타일 원점 기준
  normal: Int8Array; // 정규화, 3개씩
  color: Uint8Array; // sRGB, 정규화, 3개씩
  aFace: Float32Array;
  aWin: Uint16Array; // half float
  aInfo: Uint16Array; // half float
  aWall: Uint8Array; // 정규화하지 않은 4개: 땅에서 잰 높이(0.25 m), 길 쪽 벽 1, 벽 질감 층(255 없음), 0
  index: Uint16Array | Uint32Array;
  bounds: { min: [number, number, number]; max: [number, number, number] };
  signWalls: SignWall[];
  props: Float32Array; // 벽 설비(props.ts). 종류, x, y, z, 벽 바깥 nx, nz, 크기, 밝기가 되풀이된다. near에만 있다
  ids: Float64Array;
  starts: Uint32Array; // 건물 i의 삼각형은 index[starts[i]]부터 index[starts[i + 1]]까지. 길이는 ids보다 하나 길다
}

export const meshBuffers = (m: TileBuildingsMesh): ArrayBuffer[] =>
  [
    m.position,
    m.normal,
    m.color,
    m.aFace,
    m.aWin,
    m.aInfo,
    m.aWall,
    m.index,
    m.ids,
    m.starts,
    m.props,
  ].map((a) => a.buffer as ArrayBuffer);
