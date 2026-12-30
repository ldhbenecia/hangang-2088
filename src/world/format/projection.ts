export const ORIGIN = { lat: 37.5663, lon: 126.9779 } as const; // 서울시청
export const TILE_SIZE = 512; // m
export const UNIT = 1 / 32; // m. 타일 좌표 1칸
export const GROUND_SAMPLES = 33; // 타일 한 변의 높이 표본. 이웃 타일과 가장자리 표본을 나눠 갖는다
export const GROUND_STEP = TILE_SIZE / (GROUND_SAMPLES - 1);

const RAD = Math.PI / 180;
const WGS84_A = 6378137;
const WGS84_E2 = 0.00669437999014;
const w = Math.sqrt(1 - WGS84_E2 * Math.sin(ORIGIN.lat * RAD) ** 2);

export const METERS_PER_LON = (WGS84_A / w) * Math.cos(ORIGIN.lat * RAD) * RAD;
export const METERS_PER_LAT = ((WGS84_A * (1 - WGS84_E2)) / w ** 3) * RAD;

export function project(lat: number, lon: number): { x: number; z: number } {
  return { x: (lon - ORIGIN.lon) * METERS_PER_LON, z: (ORIGIN.lat - lat) * METERS_PER_LAT };
}

export function unproject(x: number, z: number): { lat: number; lon: number } {
  return { lat: ORIGIN.lat - z / METERS_PER_LAT, lon: ORIGIN.lon + x / METERS_PER_LON };
}

export function tileOf(x: number, z: number): { tx: number; tz: number } {
  return { tx: Math.floor(x / TILE_SIZE), tz: Math.floor(z / TILE_SIZE) };
}
