import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';
import { dirname, join } from 'node:path';

export const RAW_DIR = 'data-raw';
export interface Bounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

const OVERPASS = 'https://overpass-api.de/api/interpreter';
const DEM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
export const DEM_ZOOM = 14;
const HEADERS = { 'User-Agent': 'tile-builder/0.1' }; // 사용자나 저장소를 알 수 있는 값을 넣지 않는다
const PAUSE_MS = 5000;

setDefaultAutoSelectFamilyAttemptTimeout(5000); // 기본 250 ms로는 유럽 서버에 붙지 못한다

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function download(url: string, file: string, body?: string): Promise<boolean> {
  if (existsSync(file)) return false;
  for (let attempt = 1; ; attempt++) {
    const init =
      body === undefined ? {} : { method: 'POST', body: new URLSearchParams({ data: body }) };
    const response = await fetch(url, { headers: HEADERS, ...init });
    if (response.ok) {
      const bytes = Buffer.from(await response.arrayBuffer());
      if (body !== undefined && bytes.includes('"remark": "runtime error')) {
        throw new Error(`${file}: Overpass가 도중에 멈췄다`);
      }
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(`${file}.part`, bytes);
      renameSync(`${file}.part`, file);
      return true;
    }
    if (attempt === 4 || ![429, 502, 503, 504].includes(response.status)) {
      throw new Error(`${url}: HTTP ${response.status} ${(await response.text()).slice(0, 600)}`);
    }
    await pause(PAUSE_MS * 4 * attempt);
  }
}

const FEATURES = [
  'highway', 'building', 'building:part', 'landuse', 'leisure', 'natural', 'waterway', 'water',
  'railway', 'amenity', 'shop', 'tourism', 'historic', 'office', 'craft', 'healthcare', 'barrier',
  'man_made', 'place', 'public_transport', 'area:highway',
]; // prettier-ignore

function pilotQuery(b: Bounds): string {
  const box = `(${b.south},${b.west},${b.north},${b.east})`;
  const parts = FEATURES.map((key) => `nwr["${key}"]${box};`).join('');
  return `[out:json][timeout:180];(${parts})->.all;(.all;.all >;);out body qt;`;
}

const DISTRICTS =
  '[out:json][timeout:180];area["name"="서울특별시"]["admin_level"="4"]->.s;' +
  'rel(area.s)["boundary"="administrative"]["admin_level"~"^(6|8)$"];out geom;';

export async function fetchPilotOsm(b: Bounds, split: number): Promise<string[]> {
  const files: string[] = [];
  const latStep = (b.north - b.south) / split;
  const lonStep = (b.east - b.west) / split;
  for (let i = 0; i < split * split; i++) {
    const row = Math.floor(i / split);
    const column = i % split;
    const cell = {
      south: b.south + row * latStep,
      north: b.south + (row + 1) * latStep,
      west: b.west + column * lonStep,
      east: b.west + (column + 1) * lonStep,
    };
    const file = join(RAW_DIR, 'osm', `pilot-${split}-${row}-${column}.json`);
    if (await download(OVERPASS, file, pilotQuery(cell))) await pause(PAUSE_MS);
    files.push(file);
  }
  return files;
}

export async function fetchDistricts(): Promise<string> {
  const file = join(RAW_DIR, 'osm', 'districts.json');
  if (await download(OVERPASS, file, DISTRICTS)) await pause(PAUSE_MS);
  return file;
}

export function demPixel(lat: number, lon: number): { x: number; y: number } {
  const size = 256 * 2 ** DEM_ZOOM;
  const phi = (lat * Math.PI) / 180;
  return {
    x: ((lon + 180) / 360) * size,
    y: ((1 - Math.asinh(Math.tan(phi)) / Math.PI) / 2) * size,
  };
}

export const demFile = (x: number, y: number) =>
  join(RAW_DIR, 'dem', String(DEM_ZOOM), String(x), `${y}.png`);

export async function fetchDem(b: Bounds): Promise<void> {
  const low = demPixel(b.north, b.west);
  const high = demPixel(b.south, b.east);
  for (let x = Math.floor(low.x / 256); x <= Math.floor(high.x / 256); x++) {
    const column: Promise<boolean>[] = [];
    for (let y = Math.floor(low.y / 256); y <= Math.floor(high.y / 256); y++) {
      column.push(download(`${DEM}/${DEM_ZOOM}/${x}/${y}.png`, demFile(x, y)));
    }
    await Promise.all(column);
  }
}

const RIVER =
  '[out:json][timeout:180];' +
  'nwr["natural"="water"]["name"="한강"](37.40,126.74,37.72,127.21);out geom;';

export async function fetchRiver(): Promise<string> {
  const file = join(RAW_DIR, 'osm', 'han-river.json');
  if (await download(OVERPASS, file, RIVER)) await pause(PAUSE_MS);
  return file;
}
